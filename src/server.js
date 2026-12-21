/**
 * CCloud Telegram Bot - server.js
 * HTTP server for the payment website.
 */

import { createServer } from 'node:http';
import { equal, report, PublicError, open, now } from './config.js';
import { popular, reserve, finish, ensureUserCols, one, setting, localDay } from './db.js';
import { favCapacity } from './billing.js';
import * as catalog from './catalog.js';
import { shop, readBody, redeem, readSession, dropSession } from './shop.js';
import { enqueue } from './queue.js';

export function server(db, cfg, wake) {
  return createServer(
    { requestTimeout: 25000, headersTimeout: 12000, maxHeaderSize: 16000 },
    async (req, res) => {
      try {
        if (req.method === 'GET' && req.url === '/healthz') {
          await db.query('SELECT 1');
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          return res.end('{"ok":true}');
        }
        if (req.method === 'GET' && req.url.startsWith('/internal/popular')) {
          // Loopback only: the CCloud PWA on this server reads the bot's
          // most-downloaded list through here. Nginx never proxies this path.
          const ip = req.socket.remoteAddress || '';
          if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)) {
            res.writeHead(403);
            return res.end();
          }
          const page = Math.min(9999, Math.max(0, Number(new URL(req.url, 'http://x').searchParams.get('page')) || 0));
          const rows = await popular(db, cfg, 'all', 30, page, 24);
          const more = rows.length > 24;
          const top = rows.slice(0, 24);
          const films = [];
          if (top.length) {
            const bodies = await db.query(
              'SELECT film,body FROM catalog WHERE film IN (' + top.map(() => '?').join(',') + ')',
              top.map((r) => r.film_key),
            );
            const byKey = new Map(bodies.map((r) => [r.film, r.body]));
            for (const r of top) {
              try {
                const f = JSON.parse(open(cfg.key, 'film:' + r.film_key, byKey.get(r.film_key)));
                films.push({ ...f, total: Number(r.total) });
              } catch {
                /* skip unreadable catalog rows */
              }
            }
          }
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          return res.end(JSON.stringify({ films, more }));
        }
        if (req.url.startsWith('/internal/login') || req.url.startsWith('/internal/session')) {
          // Loopback only: the CCloud PWA logs users in with the bot code.
          const ip = req.socket.remoteAddress || '';
          if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)) {
            res.writeHead(403);
            return res.end();
          }
          const json = (code, body) => {
            res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify(body));
          };
          if (req.method === 'POST' && req.url === '/internal/login') {
            const data = JSON.parse((await readBody(req, 4096)).toString());
            try {
              return json(200, await redeem(db, cfg, String(data.code || '').trim(), 90));
            } catch {
              return json(401, { error: 'invalid' });
            }
          }
          if (req.method === 'GET' && req.url.startsWith('/internal/session')) {
            const sid = new URL(req.url, 'http://x').searchParams.get('sid') || '';
            const me = await readSession(db, cfg, sid);
            if (!me) return json(401, { error: 'invalid' });
            await ensureUserCols(db);
            const [person, daily, used, favs] = await Promise.all([
              one(db, 'SELECT id,until_at,fav_extra FROM users WHERE id=?', [me.uid]),
              setting(db, 'daily'),
              one(db, 'SELECT COUNT(*) n FROM downloads WHERE uid=? AND day_key=?', [
                me.uid,
                localDay(cfg.timezone),
              ]),
              one(db, 'SELECT COUNT(*) n FROM favorites WHERE uid=?', [me.uid]),
            ]);
            const capacity = favCapacity(cfg, person);
            return json(200, {
              ...me,
              dailyUsed: Number(used.n),
              dailyLimit: Number(daily),
              favCount: Number(favs.n),
              favCapacity: capacity === Infinity ? null : capacity,
            });
          }
          if (req.method === 'DELETE' && req.url.startsWith('/internal/session')) {
            const sid = new URL(req.url, 'http://x').searchParams.get('sid') || '';
            await dropSession(db, cfg, sid);
            return json(200, { ok: true });
          }
          res.writeHead(404);
          return res.end();
        }
        if (
          req.url.startsWith('/internal/record') ||
          req.url.startsWith('/internal/history') ||
          req.url.startsWith('/internal/favorites')
        ) {
          // Loopback only: the PWA shares playback history and the free daily
          // limit with the bot through here.
          const ip = req.socket.remoteAddress || '';
          if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)) {
            res.writeHead(403);
            return res.end();
          }
          const json = (code, body) => {
            res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify(body));
          };
          if (req.method === 'POST' && req.url === '/internal/record') {
            const data = JSON.parse((await readBody(req, 4096)).toString());
            const me = await readSession(db, cfg, String(data.sid || ''));
            if (!me) return json(401, { error: 'login' });
            const film = String(data.film || '');
            if (!/^[ms][1-9]\d{0,15}$/.test(film)) return json(400, { error: 'invalid' });
            const r = await reserve(db, cfg, me.uid, film);
            if (r.allowed) {
              await finish(db, me.uid, film, r, true);
              void new catalog.Catalog(db, cfg).refresh(film);
            }
            return json(200, {
              allowed: !!r.allowed,
              vip: !!r.vip,
              repeat: !!r.repeat,
              left: r.left ?? null,
              limit: r.limit ?? null,
            });
          }
          if (req.method === 'POST' && req.url === '/internal/history') {
            const data = JSON.parse((await readBody(req, 4096)).toString());
            const me = await readSession(db, cfg, String(data.sid || ''));
            if (!me) return json(401, { error: 'login' });
            if (data.clear) {
              await db.query('DELETE FROM received_titles WHERE uid=?', [me.uid]);
              await db.query('DELETE FROM downloads WHERE uid=?', [me.uid]);
              return json(200, { ok: true });
            }
            const film = String(data.film || '');
            if (!/^[ms][1-9]\d{0,15}$/.test(film)) return json(400, { error: 'invalid' });
            await db.query('DELETE FROM received_titles WHERE uid=? AND film=?', [me.uid, film]);
            await db.query('DELETE FROM downloads WHERE uid=? AND film=?', [me.uid, film]);
            return json(200, { ok: true });
          }
          if (req.method === 'GET' && req.url.startsWith('/internal/history')) {
            const sid = new URL(req.url, 'http://x').searchParams.get('sid') || '';
            const me = await readSession(db, cfg, sid);
            if (!me) return json(401, { error: 'login' });
            const rows = await db.query(
              'SELECT film,MAX(received) AS at FROM received_titles WHERE uid=? GROUP BY film ORDER BY at DESC LIMIT 50',
              [me.uid],
            );
            const films = [];
            if (rows.length) {
              const bodies = await db.query(
                'SELECT film,body FROM catalog WHERE film IN (' + rows.map(() => '?').join(',') + ')',
                rows.map((r) => r.film),
              );
              const byKey = new Map(bodies.map((r) => [r.film, r.body]));
              for (const r of rows) {
                try {
                  const f = JSON.parse(open(cfg.key, 'film:' + r.film, byKey.get(r.film)));
                  films.push({ ...f, key: r.film, at: Number(r.at) });
                } catch {
                  /* skip unreadable catalog rows */
                }
              }
            }
            return json(200, { films });
          }
          if (req.url.startsWith('/internal/favorites')) {
            const sid =
              req.method === 'GET'
                ? new URL(req.url, 'http://x').searchParams.get('sid') || ''
                : '';
            let payload = null;
            if (req.method === 'POST')
              payload = JSON.parse((await readBody(req, 4096)).toString());
            const me = await readSession(db, cfg, String(payload?.sid || sid));
            if (!me) return json(401, { error: 'login' });
            // Drop orphan favorites whose catalog row is gone; they are
            // invisible everywhere but would still fill the capacity.
            await db
              .query(
                'DELETE f FROM favorites f LEFT JOIN catalog c ON c.film=f.film WHERE f.uid=? AND c.film IS NULL',
                [me.uid],
              )
              .catch(() => {});
            if (req.method === 'POST') {
              if (payload.clear) {
                await db.query('DELETE FROM favorites WHERE uid=?', [me.uid]);
                return json(200, { ok: true });
              }
              const film = String(payload.film || '');
              if (!/^[ms][1-9]\d{0,15}$/.test(film)) return json(400, { error: 'invalid' });
              if (payload.add) {
                await ensureUserCols(db);
                const person = await one(
                  db,
                  'SELECT id,until_at,fav_extra FROM users WHERE id=?',
                  [me.uid],
                );
                const capacity = favCapacity(cfg, person);
                const have = await one(db, 'SELECT film FROM favorites WHERE uid=? AND film=?', [
                  me.uid,
                  film,
                ]);
                const count = (
                  await one(db, 'SELECT COUNT(*) n FROM favorites WHERE uid=?', [me.uid])
                ).n;
                if (!have && count >= capacity) {
                  return json(200, { ok: false, full: true, count, capacity });
                }
                const cat = new catalog.Catalog(db, cfg);
                const known = await one(db, 'SELECT film FROM catalog WHERE film=?', [film]);
                if (!known && payload.title)
                  await cat
                    .list('search', String(payload.title).slice(0, 90))
                    .catch(() => null);
                await db.query(
                  'INSERT IGNORE INTO favorites SELECT ?,film,? FROM catalog WHERE film=?',
                  [me.uid, now(), film],
                );
              } else {
                const alt = (film[0] === 'm' ? 's' : 'm') + film.slice(1);
                await db.query('DELETE FROM favorites WHERE uid=? AND film IN (?,?)', [
                  me.uid,
                  film,
                  alt,
                ]);
              }
              return json(200, { ok: true });
            }
            const rows = await db.query(
              'SELECT film,added FROM favorites WHERE uid=? ORDER BY added DESC LIMIT 300',
              [me.uid],
            );
            const films = [];
            if (rows.length) {
              const bodies = await db.query(
                'SELECT film,body FROM catalog WHERE film IN (' + rows.map(() => '?').join(',') + ')',
                rows.map((r) => r.film),
              );
              const byKey = new Map(bodies.map((r) => [r.film, r.body]));
              for (const r of rows) {
                try {
                  films.push({ ...JSON.parse(open(cfg.key, 'film:' + r.film, byKey.get(r.film))), key: r.film });
                } catch {
                  /* skip unreadable catalog rows */
                }
              }
            }
            return json(200, { films });
          }
          res.writeHead(404);
          return res.end();
        }
        if (req.url === '/telegram' && cfg.mode === 'webhook' && req.method === 'POST') {
          if (!equal(req.headers['x-telegram-bot-api-secret-token'], cfg.secret)) {
            res.writeHead(403);
            return res.end();
          }
          const data = JSON.parse((await readBody(req, 512000)).toString());
          if (await enqueue(db, cfg, data)) wake();
          res.writeHead(200);
          return res.end('ok');
        }
        if (
          cfg.shop &&
          ['/', '/order', '/receipt', '/cancel', '/logout', '/login'].includes(req.url)
        )
          return await shop(req, res, db, cfg);
        res.writeHead(404);
        res.end();
      } catch (e) {
        if (!(e instanceof PublicError)) report('http', e);
        if (!res.headersSent)
          res.writeHead(e instanceof PublicError || e instanceof SyntaxError ? 400 : 503);
        res.end();
      }
    },
  );
}
