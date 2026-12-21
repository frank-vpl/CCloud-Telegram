/**
 * CCloud Telegram Bot - db.js
 * Database access, message queue, notices and migrations.
 */

import mariadb from 'mariadb';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { now, random, hash, ensure } from './config.js';

export const connect = (cfg) => mariadb.createPool(cfg.db);
export const one = async (q, sql, args = []) => (await q.query(sql, args))[0];
export const audit = async () => {}; // Events are no longer logged in the database
export const notice = (q, uid, body) =>
  q.query('INSERT INTO notices(uid,body,ready) VALUES(?,?,?)', [uid, body, now()]);
export async function alert(q, cfg, body) {
  for (const id of cfg.admins) await notice(q, id, body);
}
export async function tx(pool, fn) {
  for (let n = 0; ; n++) {
    const c = await pool.getConnection();
    try {
      await c.beginTransaction();
      const ret = await fn(c);
      await c.commit();
      return ret;
    } catch (e) {
      await c.rollback().catch(() => {});
      if (![1205, 1213].includes(e.errno) || n >= 2) throw e;
      await sleep(20 + Math.random() * 40);
    } finally {
      c.release();
    }
  }
}
export async function locked(pool, name, fn, wait = 0) {
  const c = await pool.getConnection();
  let active = false;
  try {
    active = Boolean((await one(c, 'SELECT GET_LOCK(?,?) AS ok', [name, wait])).ok);
    if (active) return await fn(c);
  } finally {
    if (active) await c.query('SELECT RELEASE_LOCK(?)', [name]).catch(() => c.destroy());
    c.release();
  }
}
export async function migrate(db, cfg) {
  const schema = await readFile(new URL('../sql/schema.sql', import.meta.url), 'utf8');
  const done = await locked(
    db,
    'cc-schema-' + cfg.db.database,
    async (c) => {
      for (const stmt of schema
        .replace(/^--.*$/gm, '')
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean))
        await c.query(stmt);
      await c.query(
        "INSERT IGNORE INTO settings(k,val) VALUES ('daily',?),('maintenance','0'),('poll_offset','0')",
        [String(cfg.daily)],
      );
      await c.query("INSERT IGNORE INTO settings(k,val) VALUES('key_check',?)", [
        hash(cfg.key, 'ccloud:v1'),
      ]);
      if (!(await setting(c, 'ranking_v1'))) {
        await c.beginTransaction();
        try {
          await c.query(
            'INSERT IGNORE INTO received_titles(uid,day_key,film,received) SELECT uid,day_key,film,created FROM downloads WHERE reserved IS NULL',
          );
          await c.query(
            'INSERT INTO title_daily(film,day_key,hits) SELECT film,day_key,COUNT(*) FROM received_titles GROUP BY film,day_key ON DUPLICATE KEY UPDATE hits=GREATEST(hits,VALUES(hits))',
          );
          await setValue(c, 'ranking_v1', '1');
          await c.commit();
        } catch (e) {
          await c.rollback();
          throw e;
        }
      }
      return true;
    },
    10,
  );
  if (!done) throw Error('قفل راه‌اندازی دیتابیس');
  await checkKey(db, cfg);
}
export async function checkKey(db, cfg) {
  if ((await setting(db, 'key_check')) !== hash(cfg.key, 'ccloud:v1')) throw Error('DATA_KEY');
}
export async function setting(q, k) {
  return (await one(q, 'SELECT val FROM settings WHERE k=?', [k]))?.val;
}
export const setValue = (q, k, v) =>
  q.query('INSERT INTO settings (k,val) VALUES(?,?) ON DUPLICATE KEY UPDATE val=VALUES(val)', [
    k,
    String(v),
  ]);
let userCols = null;
let referralTable;
export function ensureReferrals(q) {
  referralTable ??= (async () => {
    await q.query(
      'CREATE TABLE IF NOT EXISTS referrals (invitee BIGINT PRIMARY KEY, inviter BIGINT NOT NULL, created INT NOT NULL, rewarded INT NOT NULL DEFAULT 0, INDEX inviter_idx (inviter)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4',
    );
  })().catch(() => {
    referralTable = null;
  });
  return referralTable;
}
export function ensureUserCols(q) {
  userCols ??= (async () => {
    await q.query(
      'ALTER TABLE users ADD COLUMN IF NOT EXISTS username VARCHAR(64), ADD COLUMN IF NOT EXISTS name VARCHAR(128), ADD INDEX IF NOT EXISTS username_idx (username), ADD COLUMN IF NOT EXISTS fav_extra INT NOT NULL DEFAULT 0',
    );
    await q.query(
      "ALTER TABLE orders ADD COLUMN IF NOT EXISTS kind VARCHAR(8) NOT NULL DEFAULT 'sub'",
    );
    await q.query('ALTER TABLE orders MODIFY plan_id INT UNSIGNED NULL');
    await q.query('ALTER TABLE orders MODIFY card_id INT UNSIGNED NULL');
    await q.query(
      "ALTER TABLE orders ADD COLUMN IF NOT EXISTS pay VARCHAR(8) NOT NULL DEFAULT 'card', ADD COLUMN IF NOT EXISTS ton_nano BIGINT NULL",
    );
    await q.query('ALTER TABLE plans ADD COLUMN IF NOT EXISTS ton_nano BIGINT NULL');
  })().catch(() => {
    userCols = null;
  });
  return userCols;
}
export async function user(q, uid, from) {
  const t = now();
  await ensureUserCols(q);
  const username = from?.username ? String(from.username).slice(0, 64) : null;
  const name = from?.first_name
    ? String(from.first_name + (from.last_name ? ' ' + from.last_name : '')).slice(0, 128)
    : null;
  try {
    await q.query(
      'INSERT INTO users (id,joined_at,seen_at,username,name) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE seen_at=IF(seen_at<? ,VALUES(seen_at),seen_at),username=VALUES(username),name=VALUES(name)',
      [uid, t, t, username, name, t - 120],
    );
  } catch {
    await q.query(
      'INSERT INTO users (id,joined_at,seen_at) VALUES (?,?,?) ON DUPLICATE KEY UPDATE seen_at=IF(seen_at<? ,VALUES(seen_at),seen_at)',
      [uid, t, t, t - 120],
    );
  }
  return one(q, 'SELECT * FROM users WHERE id=?', [uid]);
}
export function localDay(tz, at = now()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at * 1000);
}
export async function rate(q, cfg, key, cap, seconds) {
  const t = now(),
    bucket = hash(cfg.key, 'limit:' + key + ':' + Math.floor(t / seconds));
  await q.query(
    'INSERT INTO limits(bucket,hits,expires) VALUES(?,1,?) ON DUPLICATE KEY UPDATE hits=hits+1',
    [bucket, t + seconds * 2],
  );
  return (await one(q, 'SELECT hits FROM limits WHERE bucket=?', [bucket]))?.hits <= cap;
}
export async function reserve(db, cfg, uid, film) {
  const day = localDay(cfg.timezone);
  return tx(db, async (q) => {
    const u = await one(q, 'SELECT banned,until_at FROM users WHERE id=? FOR UPDATE', [uid]);
    ensure(u && !u.banned);
    if (u.until_at > now() || cfg.admins.includes(uid)) return { allowed: true, vip: true, day };
    const limit = Number(await setting(q, 'daily'));
    const rows = await q.query(
      'SELECT film,reserved,created FROM downloads WHERE uid=? AND day_key=?',
      [uid, day],
    );
    const old = rows.find((x) => x.film === film);
    if (old) {
      ensure(!old.reserved || old.created < now() - 90, 'در حال ارسال لینک‌ها هستم. کمی صبر کن.');
      return { allowed: true, repeat: true, day };
    }
    // Re-opening a title received within the last 7 days is free
    const recent = await one(
      q,
      'SELECT film FROM received_titles WHERE uid=? AND film=? AND received>=? LIMIT 1',
      [uid, film, now() - 7 * 86400],
    ).catch(() => null);
    if (recent) return { allowed: true, repeat: true, day };
    if (rows.length >= limit) return { allowed: false, limit };
    const token = random(16);
    await q.query('INSERT INTO downloads(uid,day_key,film,reserved,created) VALUES(?,?,?,?,?)', [
      uid,
      day,
      film,
      token,
      now(),
    ]);
    return { allowed: true, token, day, left: limit - rows.length - 1 };
  });
}
export async function finish(db, uid, film, r, success) {
  if (!r.allowed || !r.day) return;
  if (!success) {
    if (r.token)
      await db.query('DELETE FROM downloads WHERE uid=? AND day_key=? AND film=? AND reserved=?', [
        uid,
        r.day,
        film,
        r.token,
      ]);
    return;
  }
  await tx(db, async (q) => {
    if (r.token)
      await q.query(
        'UPDATE downloads SET reserved=NULL WHERE uid=? AND day_key=? AND film=? AND reserved=?',
        [uid, r.day, film, r.token],
      );
    const entry = await q.query(
      'INSERT IGNORE INTO received_titles(uid,day_key,film,received) VALUES(?,?,?,?)',
      [uid, r.day, film, now()],
    );
    if (entry.affectedRows === 1)
      await q.query(
        'INSERT INTO title_daily(film,day_key,hits) VALUES(?,?,1) ON DUPLICATE KEY UPDATE hits=hits+1',
        [film, r.day],
      );
  });
}
export async function popular(db, cfg, kind, days, offset = 0, per = 8) {
  ensure(['m', 's', 'all'].includes(kind) && [0, 1, 7, 30].includes(days));
  const args = [];
  const criteria = [];
  if (kind !== 'all') {
    criteria.push('film LIKE ?');
    args.push(kind + '%');
  }
  if (days) {
    criteria.push('day_key BETWEEN DATE_SUB(?, INTERVAL ? DAY) AND ?');
    const today = localDay(cfg.timezone);
    args.push(today, days - 1, today);
  }
  const filter = criteria.length ? ' WHERE ' + criteria.join(' AND ') : '';
  return db.query(
    `SELECT t.film AS film_key,c.title AS name,t.total
    FROM (SELECT film, SUM(hits) AS total, MAX(day_key) AS last_seen FROM title_daily${filter} GROUP BY film) t
    INNER JOIN catalog c ON t.film=c.film
    ORDER BY t.total DESC, t.last_seen DESC,t.film LIMIT ? OFFSET ?`,
    [...args, per + 1, offset * per],
  );
}
