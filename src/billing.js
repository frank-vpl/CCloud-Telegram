/**
 * CCloud Telegram Bot - billing.js
 * Orders, card receipts, automatic TON payments and data retention.
 */

import { ensure, now, random, hash, seal, open, PublicError } from './config.js';
import { tx, one, alert, audit, notice, setting, ensureUserCols, ensureReferrals } from './db.js';

export function digits(s) {
  return String(s).replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) % 16));
}
export function bankNumber(s) {
  const n = digits(s).replace(/[\s-]/g, '');
  ensure(/^\d{16}$/.test(n) && !/^(\d)\1{15}$/.test(n), 'شمارهٔ کارت باید ۱۶ رقم باشد.');
  const checksum = [...n].reduce((sum, d, i) => {
    const a = Number(d) * (i % 2 ? 1 : 2);
    return sum + (a > 9 ? a - 9 : a);
  }, 0);
  ensure(checksum % 10 === 0, 'شمارهٔ کارت معتبر نیست.');
  return n;
}
export async function addCard(db, cfg, actor, no, owner) {
  ensure(cfg.admins.includes(actor));
  no = bankNumber(no);
  ensure(owner && owner.length <= 80 && owner.length >= 2, 'نام صاحب کارت را وارد کن.');
  const fp = hash(cfg.key, 'card:' + no);
  const bytes = seal(cfg.key, 'card:' + fp, JSON.stringify({ no, owner }));
  await tx(db, async (q) => {
    await q.query(
      'INSERT INTO cards(last4,details,fingerprint) VALUES(?,?,?) ON DUPLICATE KEY UPDATE active=1,details=VALUES(details)',
      [no.slice(-4), bytes, fp],
    );
    await audit(q, actor, 'card_add', no.slice(-4));
  });
}
export function readCard(cfg, card) {
  return JSON.parse(open(cfg.key, 'card:' + card.fingerprint, card.details));
}
export async function order(db, cfg, uid, planId, cardId) {
  ensure((await payMethods(db)).card, 'پرداخت کارت‌به‌کارت در حال حاضر غیرفعال است.');
  return tx(db, async (q) => {
    const u = await one(q, 'SELECT banned FROM users WHERE id=? FOR UPDATE', [uid]);
    ensure(u && !u.banned);
    const plan = await one(q, 'SELECT * FROM plans WHERE id=? AND active=1', [planId]);
    const amount = plan?.toman;
    ensure(amount > 0, 'این طرح قابل خرید نیست.');
    {
      ensure(
        cfg.shop && (await one(q, 'SELECT id FROM cards WHERE id=? AND active=1', [cardId])),
        'کارت در دسترس نیست.',
      );
      const previous = await one(
        q,
        "SELECT * FROM orders WHERE uid=? AND (status='review' OR (status='open' AND expires>?)) LIMIT 1",
        [uid, now()],
      );
      if (previous) return previous;
    }
    const id = random();
    await q.query(
      "INSERT INTO orders(id,uid,plan_id,days,amount,card_id,status,created,expires) VALUES (?,?,?,?,?,?,'open',?,?)",
      [id, uid, planId, plan.days, amount, cardId, now(), now() + cfg.orderMinutes * 60],
    );
    return one(q, 'SELECT * FROM orders WHERE id=?', [id]);
  });
}
export function receiptType(b) {
  if (!Buffer.isBuffer(b) || b.length < 64 || b.length > 3 * 1024 * 1024) return '';
  // Phone screenshots and edited/shared images often carry trailing bytes
  // after the JPEG EOI / PNG IEND marker, so accept the end marker near
  // the end of the file instead of requiring it to be the final bytes.
  const nearEnd = (marker) => {
    const i = b.lastIndexOf(marker);
    return i >= 0 && i >= b.length - 65536;
  };
  if (b.subarray(0, 3).toString('hex') === 'ffd8ff' && nearEnd(Buffer.from([0xff, 0xd9])))
    return 'image/jpeg';
  if (
    b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
    nearEnd(Buffer.from('49454e44ae426082', 'hex'))
  )
    return 'image/png';
  if (
    b.subarray(0, 4).toString('ascii') === 'RIFF' &&
    b.subarray(8, 12).toString('ascii') === 'WEBP'
  )
    return 'image/webp';
  return '';
}
export async function receive(db, cfg, uid, id, b) {
  ensure(
    Buffer.isBuffer(b) && b.length <= 3 * 1024 * 1024,
    'حجم تصویر رسید بیشتر از ۳ مگابایت است؛ تصویر کوچک‌تری بفرست.',
  );
  ensure(receiptType(b), 'رسید باید تصویر JPEG، PNG یا WebP باشد.');
  const digest = hash(cfg.key, b),
    encrypted = seal(cfg.key, 'receipt:' + id, b);
  try {
    await tx(db, async (q) => {
      const r = await q.query(
        "UPDATE orders SET status='review',receipt_hash=?,receipt=?,received=?,next_alert=? WHERE id=? AND uid=? AND status='open' AND expires>?",
        [digest, encrypted, now(), now() + cfg.remind * 60, id, uid, now()],
      );
      ensure(
        r.affectedRows === 1,
        'سفارش باز پیدا نشد. اگر پرداخت کرده‌ای با پشتیبانی تماس بگیر و دوباره واریز نکن.',
      );
      await alert(q, cfg, 'receipt:' + id);
      await audit(q, uid, 'receipt', id);
    });
  } catch (e) {
    if (e.errno === 1062) throw new PublicError('این تصویر قبلاً ثبت شده. با پشتیبانی تماس بگیر.');
    throw e;
  }
}
export async function payMethods(db) {
  const [card, ton] = await Promise.all([setting(db, 'pay_card'), setting(db, 'pay_ton')]);
  return { card: card !== '0', ton: ton !== '0' };
}
export async function referralTerms(db) {
  const [enabled, joinDays, buyDays] = await Promise.all([
    setting(db, 'ref_enabled'),
    setting(db, 'ref_join_days'),
    setting(db, 'ref_buy_days'),
  ]);
  const days = (v, d) => Math.min(3660, Math.max(0, Number(v) || d));
  return { enabled: enabled !== '0', joinDays: days(joinDays, 5), buyDays: days(buyDays, 15) };
}
export async function favTerms(db) {
  const [price, pack] = await Promise.all([setting(db, 'fav_price'), setting(db, 'fav_pack')]);
  return {
    price: Math.max(0, Number(price) || 0),
    pack: Math.min(1000, Math.max(1, Number(pack) || 10)),
  };
}
export function favCapacity(cfg, person) {
  if (cfg.admins.includes(person.id)) return Infinity;
  return (person.until_at > now() ? 50 : 30) + (Number(person.fav_extra) || 0);
}
export async function orderFav(db, cfg, uid, cardId) {
  ensure((await payMethods(db)).card, 'پرداخت کارت‌به‌کارت در حال حاضر غیرفعال است.');
  await ensureUserCols(db);
  const { price, pack } = await favTerms(db);
  ensure(price > 0, 'افزایش ظرفیت علاقه‌مندی در حال حاضر فعال نیست.');
  return tx(db, async (q) => {
    const u = await one(q, 'SELECT banned FROM users WHERE id=? FOR UPDATE', [uid]);
    ensure(u && !u.banned);
    ensure(
      cfg.shop && (await one(q, 'SELECT id FROM cards WHERE id=? AND active=1', [cardId])),
      'کارت در دسترس نیست.',
    );
    const previous = await one(
      q,
      "SELECT * FROM orders WHERE uid=? AND (status='review' OR (status='open' AND expires>?)) LIMIT 1",
      [uid, now()],
    );
    if (previous) return previous;
    const id = random();
    await q.query(
      "INSERT INTO orders(id,uid,plan_id,days,amount,card_id,status,created,expires,kind) VALUES (?,?,NULL,?,?,?,'open',?,?,'fav')",
      [id, uid, pack, price, cardId, now(), now() + cfg.orderMinutes * 60],
    );
    return one(q, 'SELECT * FROM orders WHERE id=?', [id]);
  });
}
async function credit(q, o, actor, ref) {
  const t = now();
  await q.query(
    "UPDATE orders SET status='approved',decided=?,reviewer=?,bank_ref=?,receipt=NULL WHERE id=?",
    [t, actor, ref, o.id],
  );
  if (o.kind === 'fav') {
    await ensureUserCols(q);
    await q.query('UPDATE users SET fav_extra=fav_extra+? WHERE id=?', [o.days, o.uid]);
    await notice(
      q,
      o.uid,
      '✅ ظرفیت علاقه‌مندی‌هایت ' + o.days + ' تا افزایش یافت.\nکد خرید ' + o.id,
    );
  } else {
    await q.query('UPDATE users SET until_at=GREATEST(until_at,?)+? WHERE id=?', [
      t,
      86400 * o.days,
      o.uid,
    ]);
    await notice(
      q,
      o.uid,
      '✅ اشتراک ' + o.days + ' روزه فعال شد.\nکد خرید ' + o.id + '\n/account',
    );
    // Referral bonus: every subscription purchase adds days to the inviter
    const refTerms = await referralTerms(q);
    await ensureReferrals(q);
    const ref = await one(q, 'SELECT inviter FROM referrals WHERE invitee=?', [o.uid]).catch(
      () => null,
    );
    if (refTerms.enabled && refTerms.buyDays > 0 && ref && Number(ref.inviter) !== Number(o.uid)) {
      await q.query('UPDATE users SET until_at=GREATEST(until_at,?)+? WHERE id=?', [
        t,
        86400 * refTerms.buyDays,
        ref.inviter,
      ]);
      await notice(
        q,
        ref.inviter,
        '🎁 دوست دعوت‌شده‌ات اشتراک خرید و ' + refTerms.buyDays + ' روز به اشتراکت اضافه شد.',
      );
    }
  }
  await audit(q, actor || 0, 'credit_bank', o.id);
}
export async function decide(db, cfg, actor, id, approve, reference = '') {
  ensure(cfg.admins.includes(actor));
  const bank = digits(reference).trim();
  if (approve && bank)
    ensure(/^[0-9]{6,32}$/.test(bank), 'شناسهٔ یکتای تراکنش در گردش حساب بانک را وارد کن.');
  try {
    return await tx(db, async (q) => {
      const o = await one(q, 'SELECT * FROM orders WHERE id=? FOR UPDATE', [id]);
      ensure(o?.status === 'review', 'این رسید منتظر تصمیم نیست. وضعیت سفارش را بررسی کن.');
      ensure(o.uid !== actor, 'رسید خودت را نمی‌توانی تأیید یا رد کنی.');
      if (approve) await credit(q, o, actor, bank ? hash(cfg.key, 'bank:' + bank) : null);
      else {
        await q.query(
          "UPDATE orders SET status='rejected',decided=?,reviewer=?,receipt=NULL WHERE id=?",
          [now(), actor, id],
        );
        await notice(
          q,
          o.uid,
          'رسید سفارش ' +
            id +
            ' تأیید نشد. پیش از هر واریز دیگری با ' +
            cfg.support +
            ' تماس بگیر.',
        );
        await audit(q, actor, 'reject', id);
      }
    });
  } catch (e) {
    if (e.errno === 1062)
      throw new PublicError('این شناسهٔ بانکی قبلاً برای سفارش دیگری استفاده شده.');
    throw e;
  }
}
export const DEFAULT_TON_WALLET = 'UQBlsgO9d80XRoEi_pp2_TzvyOnQ0gUfDZcSOTbc99AerifE';
export const tonText = (nano) => {
  const v = Number(nano) / 1e9;
  return (Math.round(v * 1e9) / 1e9).toString();
};
export async function tonWallet(db) {
  return (await setting(db, 'ton_wallet')) || DEFAULT_TON_WALLET;
}
export async function orderTon(db, cfg, uid, kind, refId) {
  ensure((await payMethods(db)).ton, 'پرداخت با تون در حال حاضر غیرفعال است.');
  await ensureUserCols(db);
  const wallet = await tonWallet(db);
  ensure(/^[EU]Q[A-Za-z0-9_-]{46}$/.test(wallet), 'پرداخت با تون در حال حاضر فعال نیست.');
  return tx(db, async (q) => {
    const u = await one(q, 'SELECT banned FROM users WHERE id=? FOR UPDATE', [uid]);
    ensure(u && !u.banned);
    const previous = await one(
      q,
      "SELECT * FROM orders WHERE uid=? AND (status='review' OR (status='open' AND expires>?)) LIMIT 1",
      [uid, now()],
    );
    if (previous) {
      // سفارش‌های تونی قدیمی بدون مبلغ ریز، همین حالا مبلغ ریز می‌گیرند
      if (
        previous.pay === 'ton' &&
        previous.status === 'open' &&
        Number(previous.ton_nano) % 100000 === 0
      ) {
        const taken = new Set(
          (
            await q.query(
              "SELECT ton_nano FROM orders WHERE pay='ton' AND status='open' AND expires>?",
              [now()],
            )
          ).map((r) => Number(r.ton_nano)),
        );
        let micro = 0;
        for (let i = 0; i < 20; i++) {
          micro = (100 + Math.floor(Math.random() * 9900)) * 100;
          if (!taken.has(Number(previous.ton_nano) + micro)) break;
        }
        previous.ton_nano = Number(previous.ton_nano) + micro;
        await q.query('UPDATE orders SET ton_nano=? WHERE id=?', [previous.ton_nano, previous.id]);
      }
      return previous;
    }
    let days,
      tonNano,
      planId = null;
    if (kind === 'fav') {
      const pack = Math.min(1000, Math.max(1, Number(await setting(db, 'fav_pack')) || 10));
      tonNano = Number(await setting(db, 'fav_ton')) || 0;
      ensure(tonNano > 0, 'پرداخت تونی افزایش ظرفیت فعال نیست.');
      days = pack;
    } else {
      const plan = await one(q, 'SELECT * FROM plans WHERE id=? AND active=1', [refId]);
      ensure(plan && Number(plan.ton_nano) > 0, 'این طرح با تون قابل خرید نیست.');
      days = plan.days;
      tonNano = Number(plan.ton_nano);
      planId = plan.id;
    }
    const id = random();
    // مبلغ ریز یکتا برای شناسایی خودکار پرداخت، حتی بدون متن تراکنش
    const taken = new Set(
      (
        await q.query(
          "SELECT ton_nano FROM orders WHERE pay='ton' AND status='open' AND expires>?",
          [now()],
        )
      ).map((r) => Number(r.ton_nano)),
    );
    let micro = 0;
    for (let i = 0; i < 20; i++) {
      micro = (100 + Math.floor(Math.random() * 9900)) * 100;
      if (!taken.has(tonNano + micro)) break;
    }
    tonNano += micro;
    await q.query(
      "INSERT INTO orders(id,uid,plan_id,days,amount,card_id,status,created,expires,kind,pay,ton_nano) VALUES (?,?,?,?,0,NULL,'open',?,?,?,'ton',?)",
      [id, uid, planId, days, now(), now() + 3600, kind, tonNano],
    );
    return one(q, 'SELECT * FROM orders WHERE id=?', [id]);
  });
}
export async function checkTonPayments(db, cfg, onlyId = '') {
  await ensureUserCols(db);
  const wallet = await tonWallet(db);
  const open = await db.query(
    "SELECT * FROM orders WHERE pay='ton' AND status='open' AND expires>?" +
      (onlyId ? ' AND id=?' : '') +
      ' LIMIT 25',
    onlyId ? [now(), onlyId] : [now()],
  );
  if (!open.length) return 0;
  const res = await fetch(
    'https://toncenter.com/api/v2/getTransactions?address=' +
      encodeURIComponent(wallet) +
      '&limit=30',
    { headers: { 'user-agent': 'CCloud/2.2.8' }, signal: AbortSignal.timeout(8000) },
  );
  ensure(res.ok, 'ارتباط با شبکهٔ تون برقرار نشد. کمی بعد دوباره امتحان کن.');
  const data = await res.json();
  const txs = (data.result || []).filter((t) => t.in_msg && t.in_msg.value);
  let done = 0;
  for (const o of open) {
    const hit = txs.find(
      (t) =>
        t.utime >= o.created - 600 &&
        (BigInt(t.in_msg.value) === BigInt(o.ton_nano) ||
          (String(t.in_msg.message || '').trim() === o.id &&
            BigInt(t.in_msg.value) >= BigInt(o.ton_nano) - 999999n)),
    );
    if (!hit) continue;
    const credited = await tx(db, async (q) => {
      const row = await one(
        q,
        "SELECT * FROM orders WHERE id=? AND status='open' AND pay='ton' FOR UPDATE",
        [o.id],
      );
      if (!row) return false;
      await credit(q, row, 0, null);
      await alert(
        q,
        cfg,
        '💎 پرداخت تون تأیید شد.\n' +
          (row.kind === 'fav' ? '♡ افزایش ظرفیت +' + row.days : '⭐ اشتراک ' + row.days + ' روزه') +
          '\n💰 ' +
          tonText(row.ton_nano) +
          ' TON\n👤 کاربر: <code>' +
          row.uid +
          '</code>\n🆔 سفارش: <code>' +
          row.id +
          '</code>',
      );
      return true;
    });
    if (credited) done++;
  }
  return done;
}
export async function housekeeping(db, cfg) {
  const t = now();
  await db.query(
    "UPDATE orders SET status='expired',decided=? WHERE status='open' AND expires<=?",
    [t, t],
  );
  await tx(db, async (q) => {
    const rows = await q.query(
      "SELECT id FROM orders WHERE status='review' AND next_alert<=? LIMIT 15 FOR UPDATE",
      [t],
    );
    for (const o of rows) {
      await alert(q, cfg, 'remind:' + o.id);
      await q.query('UPDATE orders SET next_alert=? WHERE id=?', [t + cfg.remind * 60, o.id]);
    }
  });
  const commands = [
    [
      "UPDATE orders SET receipt=NULL WHERE receipt IS NOT NULL AND status IN ('approved','rejected') LIMIT 100",
    ],
    ["DELETE FROM orders WHERE status='approved' AND decided+days*86400<? LIMIT 100", t],
    ['DELETE FROM tickets WHERE expires<? LIMIT 1000', t],
    ['DELETE FROM limits WHERE expires<? LIMIT 5000', t],
    ['DELETE FROM inbox WHERE finished<? LIMIT 5000', t - 3 * 86400],
    ['DELETE FROM downloads WHERE day_key<DATE_SUB(UTC_DATE(),INTERVAL 30 DAY) LIMIT 5000'],
    ['DELETE FROM received_titles WHERE day_key<DATE_SUB(UTC_DATE(),INTERVAL 30 DAY) LIMIT 5000'],
    [
      'DELETE t FROM title_daily t JOIN (SELECT film,day_key FROM title_daily ORDER BY day_key DESC,film LIMIT 1000,18446744073709551615) old ON t.film=old.film AND t.day_key=old.day_key',
    ],
    ['DELETE FROM page_cache WHERE expires<? LIMIT 500', t],
    [
      'UPDATE downloads SET reserved=NULL WHERE reserved IS NOT NULL AND created<? LIMIT 1000',
      t - 90,
    ],
    ['DELETE FROM audit LIMIT 5000'],
    [
      'DELETE FROM catalog WHERE updated<? AND NOT EXISTS (SELECT 1 FROM favorites WHERE favorites.film=catalog.film) LIMIT 1000',
      t - 60 * 86400,
    ],
    ['DELETE FROM searches WHERE expires<? LIMIT 2000', t],
  ];
  for (const [sql, p] of commands) await db.query(sql, p == null ? [] : [p]);
  await checkTonPayments(db, cfg).catch(() => {});
}
