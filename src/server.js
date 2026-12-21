/**
 * CCloud Telegram Bot - server.js
 * HTTP server for the payment website.
 */

import { createServer } from 'node:http';
import { equal, report, PublicError, open } from './config.js';
import { popular } from './db.js';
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
              return json(200, await redeem(db, cfg, String(data.code || '').trim(), 30));
            } catch {
              return json(401, { error: 'invalid' });
            }
          }
          if (req.method === 'GET' && req.url.startsWith('/internal/session')) {
            const sid = new URL(req.url, 'http://x').searchParams.get('sid') || '';
            const me = await readSession(db, cfg, sid);
            return me ? json(200, me) : json(401, { error: 'invalid' });
          }
          if (req.method === 'DELETE' && req.url.startsWith('/internal/session')) {
            const sid = new URL(req.url, 'http://x').searchParams.get('sid') || '';
            await dropSession(db, cfg, sid);
            return json(200, { ok: true });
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
