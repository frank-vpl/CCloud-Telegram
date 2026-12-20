/**
 * CCloud Telegram Bot - queue.js
 * Delivers queued notices and admin receipt cards.
 */

import { setTimeout as sleep } from 'node:timers/promises';
import { now, seal, open, report } from './config.js';
import { one, tx, setting, setValue, locked } from './db.js';
import { allowed, esc, button } from './telegram.js';
import { receiptCard } from './admin.js';
import { housekeeping } from './billing.js';

export function actor(u) {
  return (u.callback_query || u.inline_query || u.message)?.from?.id;
}
export async function enqueue(q, cfg, u) {
  const uid = actor(u);
  if (!Number.isSafeInteger(uid) || !Number.isSafeInteger(u.update_id)) return false;
  const priority = u.inline_query ? 1 : 0;
  const body = seal(cfg.key, 'update:' + u.update_id, JSON.stringify(u));
  const result = await q.query(
    'INSERT IGNORE INTO inbox(seq,actor,priority,payload,ready) VALUES(?,?,?,?,?)',
    [u.update_id, uid, priority, body, now()],
  );
  return result.affectedRows === 1;
}
export async function poll(db, cfg, tg, alive, wake) {
  let offset = Number((await setting(db, 'poll_offset')) || 0);
  while (alive()) {
    try {
      const data = await tg.call(
        'getUpdates',
        { offset, timeout: 25, limit: 70, allowed_updates: allowed },
        32000,
      );
      if (!data.length) continue;
      const next = data.at(-1).update_id + 1;
      await tx(db, async (q) => {
        for (const u of data) await enqueue(q, cfg, u);
        await setValue(q, 'poll_offset', next);
      });
      offset = next;
      wake();
    } catch (e) {
      if (!alive()) break;
      report('poll', e);
      await sleep(1000 * Math.min(45, e.retry || 3));
    }
  }
}
async function claim(db) {
  return tx(db, async (q) => {
    const row = await one(
      q,
      `SELECT seq,actor,payload,tries,priority FROM inbox i
        WHERE finished IS NULL AND ready<=?
        AND (priority>0 OR NOT EXISTS(SELECT 1 FROM inbox p WHERE p.actor=i.actor AND p.seq<i.seq AND p.finished IS NULL AND p.priority=0))
        ORDER BY priority DESC,ready,seq LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [now()],
    );
    if (row)
      await q.query('UPDATE inbox SET ready=?,tries=tries+1 WHERE seq=?', [now() + 150, row.seq]);
    return row;
  });
}
export async function runOne(db, cfg, handle, onClaim = () => {}) {
  const row = await claim(db);
  if (!row) return false;
  onClaim();
  try {
    await handle(JSON.parse(open(cfg.key, 'update:' + row.seq, row.payload)));
  } catch (e) {
    report('update', e);
    const transient = !['TG_400', 'TG_403'].includes(e.code);
    if (row.tries < 3 && transient && row.priority === 0) {
      await db.query('UPDATE inbox SET ready=? WHERE seq=?', [
        now() + Math.min(600, e.retry || 2 ** Math.min(row.tries, 9)),
        row.seq,
      ]);
      return true;
    }
  }
  await db.query('UPDATE inbox SET payload=NULL,finished=? WHERE seq=?', [now(), row.seq]);
  return true;
}
export function pump(db, cfg, handle) {
  let active = 0,
    stopped = false;
  function wake() {
    if (stopped || active >= 5) return;
    active++;
    runOne(db, cfg, handle, wake).then(
      (done) => {
        active--;
        if (done) setImmediate(wake);
      },
      (e) => {
        active--;
        report('queue', e);
      },
    );
  }
  const timer = setInterval(wake, 500);
  wake();
  return {
    wake,
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      while (active) await sleep(100);
    },
  };
}
async function notify(db, cfg, tg) {
  const rows = await db.query('SELECT * FROM notices WHERE ready<=? ORDER BY id LIMIT 15', [now()]);
  for (const r of rows) {
    try {
      const m = /^(receipt|remind):([0-9a-f]{24})$/.exec(r.body);
      if (m) await announce(db, cfg, tg, r.uid, m[2], m[1] === 'remind');
      else await tg.send(r.uid, esc(r.body), []);
    } catch (e) {
      if (r.attempts < 8 && e.code !== 'TG_403') {
        await db.query('UPDATE notices SET attempts=attempts+1,ready=? WHERE id=?', [
          now() + Math.min(300, e.retry || 2 ** r.attempts),
          r.id,
        ]);
        continue;
      }
      report('notice', e);
    }
    await db.query('DELETE FROM notices WHERE id=?', [r.id]);
    await sleep(45);
  }
}
async function announce(db, cfg, tg, uid, id, reminder) {
  const o = await one(
    db,
    'SELECT o.*,c.last4 FROM orders o LEFT JOIN cards c ON c.id=o.card_id WHERE o.id=?',
    [id],
  );
  if (!o) return;
  if (o.status !== 'review')
    return tg.send(uid, '🧾 رسید سفارش <code>' + id + '</code> قبلاً بررسی شده است.', [
      [button('🧾 رسیدهای در انتظار', 'a:pending')],
      [button('‹ مدیریت', 'a:home')],
    ]);
  const { caption, rows } = receiptCard(
    cfg,
    o,
    reminder ? '⏳ یادآوری: رسید منتظر بررسی' : '🧾 رسید تازه برای بررسی',
  );
  return tg
    .receipt(uid, open(cfg.key, 'receipt:' + id, o.receipt), caption, rows)
    .catch(async (e) => {
      if (e.code !== 'TG_400') throw e;
      return tg.send(
        uid,
        caption + '\n⚠️ تلگرام این تصویر را معتبر تشخیص نداد. از تأیید بدون بررسی خودداری کن.',
        [
          [button('❌ رد رسید', 'a:askreject ' + id, 'danger')],
          [button('📄 فایل اصلی رسید', 'a:file ' + id)],
          [button('🧾 رسیدهای در انتظار', 'a:pending')],
          [button('‹ مدیریت', 'a:home')],
        ],
      );
    });
}
export function cron(db, cfg, tg) {
  let working = false,
    running = false;
  const tick = async () => {
    if (working) return;
    working = true;
    try {
      await locked(db, 'cc-cron-' + cfg.db.database, async () => {
        await housekeeping(db, cfg);
      });
    } catch (e) {
      report('cron', e);
    } finally {
      working = false;
    }
  };
  const out = async () => {
    if (running) return;
    running = true;
    try {
      await locked(db, 'cc-notices-' + cfg.db.database, () => notify(db, cfg, tg));
    } catch (e) {
      report('notices', e);
    } finally {
      running = false;
    }
  };
  const timers = [setInterval(tick, cfg.interval * 1000), setInterval(out, 2000)];
  tick();
  out();
  return () => timers.forEach(clearInterval);
}
