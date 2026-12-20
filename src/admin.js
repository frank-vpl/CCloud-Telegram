/**
 * CCloud Telegram Bot - admin.js
 * Fully button-driven admin panel: users, plans, cards, channels and settings.
 */

import { ensure, open, now, hash, seal, PublicError } from './config.js';
import { one, tx, audit, setValue, setting, notice, localDay, ensureUserCols, ensureReferrals } from './db.js';
import {
  digits,
  addCard,
  readCard,
  bankNumber,
  decide,
  favTerms,
  tonWallet,
  tonText,
  payMethods,
  referralTerms,
} from './billing.js';
import { button as b, esc, num, dateText } from './telegram.js';

const back = [b('‹ مدیریت', 'a:home')];
const okId = (s) => /^[1-9]\d{0,15}$/.test(s) && Number.isSafeInteger(Number(s));
const statusLabel = {
  open: 'باز',
  review: 'منتظر بررسی',
  rejected: 'رد شده',
  approved: 'تأیید شده',
  expired: 'مهلت تمام شده',
};
export const statusText = (s) => statusLabel[s] || 'نامشخص';
const copyBtn = (text, value) => ({ text, copy_text: { text: String(value) } });
const orderLine = (cfg, o) =>
  '🆔 سفارش: <code>' +
  o.id +
  '</code>\n👤 کاربر: <code>' +
  o.uid +
  '</code>\n' +
  (o.kind === 'fav'
    ? '♡ افزایش ظرفیت علاقه‌مندی: +' + num(o.days)
    : '⭐ طرح: ' + num(o.days) + ' روزه') +
  (o.pay === 'ton'
    ? '\n💎 مبلغ: <b>' + tonText(o.ton_nano) + ' TON</b>'
    : '\n💰 مبلغ: <b>' + num(o.amount) + ' تومان</b>\n💳 کارت مقصد: •••• ' + esc(o.last4 || '—'));
export function receiptCard(cfg, o, title = '🧾 رسید تازه برای بررسی') {
  const caption =
    '<b>' +
    title +
    '</b>\n━━━━━━━━━━━━━━\n' +
    orderLine(cfg, o) +
    '\n🕐 دریافت رسید: ' +
    dateText(o.received || o.created, cfg);
  const rows = [
    [
      b('✅ تأیید رسید', 'a:askapprove ' + o.id, 'success'),
      b('❌ رد رسید', 'a:askreject ' + o.id, 'danger'),
    ],
    [copyBtn('📋 کپی شناسه سفارش', o.id), copyBtn('📋 کپی مبلغ', o.amount)],
    [b('📄 فایل اصلی رسید', 'a:file ' + o.id), b('👤 کارت کاربر', 'a:user ' + o.uid)],
    [b('🧾 رسیدهای در انتظار', 'a:pending')],
    back,
  ];
  return { caption, rows };
}
async function userCard(db, cfg, id, note = '') {
  const t = now(),
    isAdmin = cfg.admins.includes(Number(id));
  await ensureReferrals(db);
  const [u, dl, limit, orders, agg, invited, inviter] = await Promise.all([
    one(db, 'SELECT * FROM users WHERE id=?', [id]),
    one(db, 'SELECT COUNT(*) n FROM downloads WHERE uid=? AND day_key=?', [
      id,
      localDay(cfg.timezone),
    ]),
    setting(db, 'daily'),
    db.query(
      'SELECT id,status,amount,days,created FROM orders WHERE uid=? ORDER BY created DESC LIMIT 3',
      [id],
    ),
    one(
      db,
      "SELECT COUNT(*) n,COALESCE(SUM(IF(status='approved',amount,0)),0) bank FROM orders WHERE uid=?",
      [id],
    ),
    one(
      db,
      'SELECT COUNT(*) n,COALESCE(SUM(rewarded),0) done FROM referrals WHERE inviter=?',
      [id],
    ).catch(() => ({ n: 0, done: 0 })),
    one(db, 'SELECT inviter,rewarded FROM referrals WHERE invitee=?', [id]).catch(() => null),
  ]);
  const vip = Boolean(u && u.until_at > t);
  const left = vip ? Math.ceil((u.until_at - t) / 86400) : 0;
  let text =
    (note ? note + '\n' : '') +
    '👤 <b>مدیریت کاربر</b>\n━━━━━━━━━━━━━━\n🆔 آیدی: <code>' +
    id +
    '</code>' +
    (u?.name ? '\n📛 نام: ' + esc(u.name) : '') +
    (u?.username ? '\n🔗 نام کاربری: @' + esc(u.username) : '') +
    '\n';
  if (!u)
    text +=
      '⚪ هنوز ربات را شروع نکرده است.\nبا دکمه‌های زیر می‌توانی از همین حالا برایش اشتراک فعال کنی تا وقتی وارد شد آماده باشد.';
  else {
    text +=
      '⭐ وضعیت: ' +
      (isAdmin
        ? 'مدیر'
        : vip
          ? 'مشترک تا ' + dateText(u.until_at, cfg) + ' (' + num(left) + ' روز باقی‌مانده)'
          : 'رایگان');
    if (u.banned) text += '\n🚫 مسدود است.';
    text +=
      '\n🗓 عضویت: ' + dateText(u.joined_at, cfg) + '\n👀 آخرین بازدید: ' + dateText(u.seen_at, cfg);
    text += '\n⬇️ دریافت امروز: ' + num(dl.n) + ' از ' + num(limit) + ' عنوان';
    text += '\n🧾 سفارش‌ها: ' + num(agg.n) + ' · خرید تأییدشده: ' + num(agg.bank) + ' تومان';
    text +=
      '\n🎁 دعوت‌شده‌ها: ' +
      num(invited.n) +
      ' نفر · تأییدشده: ' +
      num(invited.done) +
      ' نفر';
    if (inviter)
      text +=
        '\n👥 دعوت‌کننده: <code>' +
        inviter.inviter +
        '</code>' +
        (inviter.rewarded ? ' (تأییدشده)' : ' (در انتظار عضویت کانال)');
    if (orders.length)
      text +=
        '\nآخرین سفارش‌ها:\n' +
        orders
          .map(
            (o) =>
              '• ' +
              statusText(o.status) +
              ' · ' +
              num(o.amount) +
              ' تومان · ' +
              num(o.days) +
              ' روز · ' +
              dateText(o.created, cfg),
          )
          .join('\n');
  }
  const rows = [
    [1, 7, 30, 90].map((d) => b('➕ ' + num(d) + ' روز', 'a:add ' + id + ' ' + d, 'success')),
  ];
  if (vip)
    rows.push(
      [1, 7, 30, 90].map((d) => b('➖ ' + num(d) + ' روز', 'a:asksub ' + id + ' ' + d, 'danger')),
    );
  const custom = [b('➕ مقدار دلخواه', 'a:input adddays ' + id)];
  if (vip) custom.push(b('➖ مقدار دلخواه', 'a:input subdays ' + id));
  rows.push(custom);
  const tools = [copyBtn('📋 کپی آیدی', id)];
  if (u && !isAdmin)
    tools.unshift(
      b(
        u.banned ? '✅ رفع مسدودی' : '🚫 مسدود کردن',
        'a:' + (u.banned ? 'unban ' : 'ban ') + id,
        u.banned ? 'success' : 'danger',
      ),
    );
  rows.push(tools, [b('‹ مدیریت کاربر', 'a:user')], back);
  return { text, rows };
}
export async function inspectChannel(tg, me, ref, invite = '') {
  const id = String(ref);
  ensure(/^(@[a-zA-Z0-9_]{5,32}|-100\d{5,16})$/.test(id), 'شناسهٔ کانال معتبر نیست.');
  let chat, member;
  try {
    chat = await tg.call('getChat', { chat_id: id });
    member = await tg.call('getChatMember', { chat_id: chat.id, user_id: me.id });
  } catch {
    throw new PublicError('کانال در دسترس نیست. شناسه و مدیر بودن ربات را بررسی کن.');
  }
  ensure(
    chat.type === 'channel' && ['administrator', 'creator'].includes(member.status),
    'ابتدا ربات را مدیر کانال کن.',
  );
  const url = chat.username ? 'https://t.me/' + chat.username : chat.invite_link || invite;
  ensure(
    /^https:\/\/t\.me\/(?:\+|joinchat\/)?[A-Za-z0-9_-]{4,150}$/.test(url),
    'برای کانال خصوصی لینک دعوت معتبر بده.',
  );
  return { id: chat.id, title: chat.title.slice(0, 200), url };
}
const pendKey = (uid) => 'ain:' + uid;
const prompts = {
  user: '🔎 <b>جستجوی کاربر</b>\nآیدی عددی یا نام کاربری را بفرست، مثلاً <code>123456789</code> یا <code>@username</code>',
  adddays: '➕ <b>افزودن اشتراک</b>\nچند روز اضافه شود؟ فقط عدد بفرست، مثلاً <code>45</code>',
  subdays: '➖ <b>کاهش اشتراک</b>\nچند روز کم شود؟ فقط عدد بفرست، مثلاً <code>10</code>',
  plan_new: '⭐ <b>طرح جدید</b>\nتعداد روز و مبلغ تومان را بفرست، مثلاً:\n<code>30 200000</code>',
  plan_days: '⭐ تعداد روز جدید طرح را بفرست، مثلاً <code>30</code>',
  plan_toman: '⭐ مبلغ جدید طرح به تومان را بفرست، مثلاً <code>200000</code>',
  card_new:
    '💳 <b>کارت جدید</b>\nشمارهٔ ۱۶ رقمی و نام صاحب کارت را بفرست، مثلاً:\n<code>6037991234567890 علی رضایی</code>\nرمز و CVV2 را نفرست.',
  card_name: '💳 نام جدید صاحب کارت را بفرست.',
  card_replace:
    '💳 شماره و نام کارت جدید را بفرست، مثلاً:\n<code>6037991234567890 علی رضایی</code>\nرمز و CVV2 را نفرست.',
  fav_price:
    '♡ مبلغ افزایش ظرفیت علاقه‌مندی به تومان را بفرست، مثلاً <code>50000</code>\nبرای غیرفعال کردن فروش، <code>0</code> بفرست.',
  fav_pack: '♡ با هر خرید چند ظرفیت علاقه‌مندی اضافه شود؟ فقط عدد بفرست، مثلاً <code>10</code>',
  ton_wallet: '💎 آدرس کیف پول تون (TON) را بفرست، مثلاً:\n<code>UQ...</code>',
  plan_ton:
    '💎 قیمت این طرح به تون را بفرست، مثلاً <code>0.5</code>\nبرای غیرفعال کردن فروش تونی این طرح، <code>0</code> بفرست.',
  fav_ton:
    '💎 مبلغ افزایش ظرفیت علاقه‌مندی به تون را بفرست، مثلاً <code>0.2</code>\nبرای غیرفعال کردن، <code>0</code> بفرست.',
  ref_join_days:
    '🎁 با عضویت هر دوست دعوت‌شده در کانال، چند روز اشتراک رایگان به دعوت‌کننده اضافه شود؟ فقط عدد بفرست، مثلاً <code>5</code>',
  ref_buy_days:
    '🎁 با هر خرید اشتراک توسط دوست دعوت‌شده، چند روز به اشتراک دعوت‌کننده اضافه شود؟ فقط عدد بفرست، مثلاً <code>15</code>',
  channel_new:
    '📢 <b>کانال اجباری جدید</b>\nاول ربات را مدیر کانال کن، بعد شناسه را بفرست:\n<code>@channelname</code>\nبرای کانال خصوصی: <code>-1001234567890 https://t.me/+INVITE</code>',
};
export async function admin(ctx, arg, raw = '') {
  const { db, tg, cfg, uid, me, msg } = ctx;
  ensure(cfg.admins.includes(uid) && ctx.private, 'دسترسی مدیریتی نداری.');
  const send = (text, rows = [back]) => tg.send(uid, text, rows);
  const [cmd, x, y, z] = digits(arg).trim().split(/\s+/);
  const change = async (action, target, fn) =>
    tx(db, async (q) => {
      await fn(q);
      await audit(q, uid, action, target);
    });
  const sendCard = async (id, note) => {
    const card = await userCard(db, cfg, id, note);
    return send(card.text, card.rows);
  };
  const findUser = async (ref) => {
    if (okId(ref)) return ref;
    ensure(/^@?[a-zA-Z]\w{3,31}$/.test(ref), 'آیدی عددی یا نام کاربری معتبر بفرست، مثلاً @username');
    await ensureUserCols(db);
    const u = await one(db, 'SELECT id FROM users WHERE LOWER(username)=LOWER(?)', [
      ref.replace(/^@/, ''),
    ]).catch(() => null);
    ensure(
      u,
      'کاربری با این نام کاربری پیدا نشد. نام کاربری از آخرین تعامل کاربر با ربات ذخیره می‌شود؛ اگر تازه اضافه شده، کاربر باید یک بار ربات را باز کند.',
    );
    return String(u.id);
  };
  const clearPending = () => db.query('DELETE FROM settings WHERE k=?', [pendKey(uid)]);
  if (cmd !== 'input' && cmd !== 'inputval') await clearPending();
  if (cmd === 'input') {
    ensure(prompts[x], 'دستور نامعتبر است.');
    await setValue(db, pendKey(uid), JSON.stringify({ a: x, t: y || '', at: now() }));
    return send(prompts[x], [[b('❌ لغو', 'a:cancel', 'danger')], back]);
  }
  if (cmd === 'cancel') return admin(ctx, 'home');
  if (cmd === 'inputval') {
    let pend = null;
    try {
      pend = JSON.parse((await setting(db, pendKey(uid))) || 'null');
    } catch {}
    ensure(pend && now() - pend.at < 600, 'مهلت ورود تمام شده؛ دوباره از پنل شروع کن.');
    const text = digits(raw).trim(),
      t = pend.t;
    const numIn = (max, msgText) => {
      ensure(okId(text) && Number(text) <= max, msgText);
      return Number(text);
    };
    switch (pend.a) {
      case 'user': {
        const id = await findUser(text);
        await clearPending();
        return sendCard(id);
      }
      case 'adddays':
        numIn(3660, 'تعداد روز معتبر بفرست.');
        return admin(ctx, 'add ' + t + ' ' + text);
      case 'subdays':
        numIn(3660, 'تعداد روز معتبر بفرست.');
        return admin(ctx, 'asksub ' + t + ' ' + text);
      case 'plan_new':
        return admin(ctx, 'plan ' + text);
      case 'plan_days': {
        const days = numIn(3660, 'تعداد روز معتبر بفرست.');
        await change('plan_days', t, (q) =>
          q.query('UPDATE plans SET days=? WHERE id=?', [days, t]),
        );
        return admin(ctx, 'planview ' + t);
      }
      case 'plan_toman': {
        const toman = numIn(1e10, 'مبلغ معتبر بفرست.');
        await change('plan_toman', t, (q) =>
          q.query('UPDATE plans SET toman=? WHERE id=?', [toman, t]),
        );
        return admin(ctx, 'planview ' + t);
      }
      case 'card_new':
        return admin(ctx, 'card ' + text);
      case 'card_name': {
        const owner = raw.trim();
        ensure(owner.length >= 2 && owner.length <= 80, 'نام صاحب کارت را درست بفرست.');
        const card = await one(db, 'SELECT * FROM cards WHERE id=?', [t]);
        ensure(card, 'کارت پیدا نشد.');
        const info = readCard(cfg, card);
        await change('card_name', t, (q) =>
          q.query('UPDATE cards SET details=? WHERE id=?', [
            seal(cfg.key, 'card:' + card.fingerprint, JSON.stringify({ no: info.no, owner })),
            t,
          ]),
        );
        return admin(ctx, 'cardview ' + t);
      }
      case 'card_replace': {
        const parts = text.split(/\s+/),
          no = parts[0],
          owner = raw.trim().split(/\s+/).slice(1).join(' ');
        const old = await one(db, 'SELECT * FROM cards WHERE id=?', [t]);
        ensure(old, 'کارت پیدا نشد.');
        const fp = hash(cfg.key, 'card:' + bankNumber(no));
        await addCard(db, cfg, uid, no, owner);
        if (fp !== old.fingerprint)
          await change('card_replace', t, (q) => q.query('DELETE FROM cards WHERE id=?', [t]));
        if (msg) await tg.remove(uid, msg.message_id);
        return admin(ctx, 'cards');
      }
      case 'fav_price': {
        const price = text === '0' ? 0 : numIn(1e10, 'مبلغ معتبر بفرست.');
        await change('fav_price', price, (q) => setValue(q, 'fav_price', price));
        return admin(ctx, 'settings');
      }
      case 'fav_pack': {
        const pack = numIn(1000, 'تعداد معتبر بفرست.');
        await change('fav_pack', pack, (q) => setValue(q, 'fav_pack', pack));
        return admin(ctx, 'settings');
      }
      case 'ton_wallet': {
        const addr = raw.trim();
        ensure(/^[EU]Q[A-Za-z0-9_-]{46}$/.test(addr), 'آدرس کیف پول تون معتبر نیست.');
        await change('ton_wallet', addr.slice(0, 8), (q) => setValue(q, 'ton_wallet', addr));
        return admin(ctx, 'settings');
      }
      case 'plan_ton':
      case 'fav_ton': {
        const v = Number(text.replace('٫', '.'));
        ensure(Number.isFinite(v) && v >= 0 && v <= 100000, 'مبلغ تون معتبر بفرست، مثلاً 0.5');
        const nano = Math.round(v * 1e9);
        if (pend.a === 'plan_ton') {
          await change('plan_ton', t, (q) =>
            q.query('UPDATE plans SET ton_nano=? WHERE id=?', [nano || null, t]),
          );
          return admin(ctx, 'planview ' + t);
        }
        await change('fav_ton', nano, (q) => setValue(q, 'fav_ton', nano));
        return admin(ctx, 'settings');
      }
      case 'ref_join_days':
      case 'ref_buy_days': {
        const days = numIn(3660, 'تعداد روز معتبر بفرست.');
        await change(pend.a, days, (q) => setValue(q, pend.a, days));
        return admin(ctx, 'settings');
      }
      case 'channel_new':
        return admin(ctx, 'channel ' + text);
      default:
        throw new PublicError('دستور نامعتبر است.');
    }
  }
  if (cmd === 'admin' || cmd === 'home') {
    const t = now();
    const [p, s, d] = await Promise.all([
      one(db, "SELECT COUNT(*) n FROM orders WHERE status='review'"),
      one(db, 'SELECT COUNT(*) n,SUM(until_at>?) vip,SUM(seen_at>?) recent FROM users', [
        t,
        t - 86400,
      ]),
      one(db, 'SELECT COUNT(*) n FROM downloads WHERE created>?', [t - 86400]),
    ]);
    return send(
      '<b>⚙️ مدیریت سی‌کلاد</b>\n━━━━━━━━━━━━━━\n👥 کاربران: <b>' +
        num(s.n) +
        '</b> · ⭐ مشترک فعال: ' +
        num(s.vip) +
        ' · 🟢 فعال ۲۴ ساعت: ' +
        num(s.recent) +
        '\n⬇️ دریافت ۲۴ ساعت: ' +
        num(d.n) +
        (p.n
          ? '\n🧾 <b>' + num(p.n) + ' رسید</b> منتظر بررسی است.'
          : '\n✅ رسیدی منتظر بررسی نیست.'),
      [
        [
          b(
            '🧾 رسیدها' + (p.n ? ' (' + num(p.n) + ')' : ''),
            'a:pending',
            p.n ? 'primary' : undefined,
          ),
          b('👤 مدیریت کاربر', 'a:user'),
        ],
        [b('📊 آمار', 'a:stats'), b('⭐ طرح‌ها', 'a:plans')],
        [b('💳 کارت‌ها', 'a:cards'), b('📢 کانال‌ها', 'a:channels')],
        [b('⚙️ تنظیمات', 'a:settings'), b('بازگشت به ربات', 'home')],
      ],
    );
  }
  if (cmd === 'stats') {
    const [s] = await db.query(
      'SELECT COUNT(*) AS n, SUM(until_at>?) AS vip,SUM(seen_at>?) AS recent FROM users',
      [now(), now() - 86400],
    );
    const [o] = await db.query(
      "SELECT SUM(status='review') AS pending,SUM(IF(status='approved',amount,0)) AS bank FROM orders",
    );
    const [d] = await db.query('SELECT COUNT(*) AS n FROM downloads WHERE created>?', [
      now() - 86400,
    ]);
    const [today] = await db.query(
      "SELECT COUNT(*) AS n,COALESCE(SUM(amount),0) AS bank FROM orders WHERE status='approved' AND decided>?",
      [now() - 86400],
    );
    const [joined] = await db.query('SELECT COUNT(*) AS n FROM users WHERE joined_at>?', [
      now() - 86400,
    ]);
    return send(
      '📊 <b>آمار سی‌کلاد</b>\n━━━━━━━━━━━━━━\n👥 کاربران: <b>' +
        num(s.n) +
        '</b> (جدید ۲۴ ساعت: ' +
        num(joined.n) +
        ')\n🟢 فعال در ۲۴ ساعت: ' +
        num(s.recent) +
        '\n⭐ مشترک فعال: ' +
        num(s.vip) +
        '\n⬇️ دریافت ۲۴ ساعت: ' +
        num(d.n) +
        '\n🧾 رسید منتظر بررسی: <b>' +
        num(o.pending) +
        '</b>\n💰 فروش تأییدشده: <b>' +
        num(o.bank) +
        ' تومان</b>\n🛒 فروش ۲۴ ساعت: ' +
        num(today.n) +
        ' سفارش · ' +
        num(today.bank) +
        ' تومان',
    );
  }
  if (cmd === 'settings') {
    const limit = await setting(db, 'daily'),
      paused = (await setting(db, 'maintenance')) === '1';
    const fav = await favTerms(db);
    const wallet = await tonWallet(db),
      favTon = Number(await setting(db, 'fav_ton')) || 0;
    const pay = await payMethods(db);
    const ref = await referralTerms(db);
    return send(
      '⚙️ <b>تنظیمات</b>\n━━━━━━━━━━━━━━\n⬇️ سهمیهٔ روزانهٔ رایگان: <b>' +
        num(limit) +
        ' عنوان</b>\nبرای تغییر، یکی از عددها را بزن.\n♡ ظرفیت علاقه‌مندی: رایگان ۳۰، مشترک ۵۰' +
        (fav.price > 0
          ? '\n➕ افزایش ظرفیت: +' + num(fav.pack) + ' با ' + num(fav.price) + ' تومان'
          : '\n➕ فروش افزایش ظرفیت علاقه‌مندی غیرفعال است.') +
        '\n💎 کیف پول تون: <code>' +
        esc(wallet.slice(0, 6)) +
        '…' +
        esc(wallet.slice(-4)) +
        '</code>' +
        (favTon > 0 ? ' · ظرفیت با ' + tonText(favTon) + ' TON' : '') +
        '\n📢 کانال اجباری در تنظیمات سرور ' +
        (cfg.requireChannel ? 'روشن' : 'خاموش') +
        ' است.\n👤 مسدودکردن و اشتراک کاربر از بخش «مدیریت کاربر» انجام می‌شود.',
      [
        [1, 2, 3, 5, 10].map((n) =>
          b(
            (String(n) === String(limit) ? '✓ ' : '') + num(n),
            'a:limit ' + n,
            String(n) === String(limit) ? 'primary' : undefined,
          ),
        ),
        [b('♡ مبلغ افزایش ظرفیت', 'a:input fav_price'), b('♡ تعداد هر بسته', 'a:input fav_pack')],
        [b('💎 کیف پول تون', 'a:input ton_wallet'), b('💎 مبلغ تونی ظرفیت', 'a:input fav_ton')],
        [
          b(
            (pay.card ? '🟢' : '⚪') + ' پرداخت کارت‌به‌کارت',
            'a:paytoggle card',
            pay.card ? 'success' : undefined,
          ),
          b(
            (pay.ton ? '🟢' : '⚪') + ' پرداخت با تون',
            'a:paytoggle ton',
            pay.ton ? 'success' : undefined,
          ),
        ],
        [
          b(
            (ref.enabled ? '🟢' : '⚪') + ' سیستم دعوت از دوستان',
            'a:reftoggle',
            ref.enabled ? 'success' : undefined,
          ),
        ],
        [
          b('🎁 روزهای عضویت دوست: ' + num(ref.joinDays), 'a:input ref_join_days'),
          b('🎁 روزهای خرید دوست: ' + num(ref.buyDays), 'a:input ref_buy_days'),
        ],
        [
          b(
            paused ? '▶️ ادامهٔ سرویس' : '⏸ توقف موقت دریافت لینک',
            'a:pause ' + (paused ? 0 : 1),
            paused ? 'success' : 'danger',
          ),
        ],
        back,
      ],
    );
  }
  if (cmd === 'paytoggle') {
    ensure(['card', 'ton'].includes(x));
    const pay = await payMethods(db);
    await change('pay_' + x, pay[x] ? 0 : 1, (q) => setValue(q, 'pay_' + x, pay[x] ? '0' : '1'));
    return admin(ctx, 'settings');
  }
  if (cmd === 'reftoggle') {
    const ref = await referralTerms(db);
    await change('ref_enabled', ref.enabled ? 0 : 1, (q) =>
      setValue(q, 'ref_enabled', ref.enabled ? '0' : '1'),
    );
    return admin(ctx, 'settings');
  }
  if (cmd === 'pause' || cmd === 'limit') {
    ensure(cmd === 'pause' ? /^[01]$/.test(x) : okId(x) && Number(x) <= 100);
    await change(cmd, x, (q) => setValue(q, cmd === 'pause' ? 'maintenance' : 'daily', x));
    return admin(ctx, 'settings');
  }
  if ((cmd === 'user' && !x) || cmd === 'usershome') {
    await ensureUserCols(db);
    const page = Math.min(Math.max(0, Number(x) || 0), 999);
    const [recent, total] = await Promise.all([
      db
        .query(
          'SELECT id,username,until_at,banned FROM users ORDER BY seen_at DESC LIMIT 6 OFFSET ?',
          [page * 5],
        )
        .catch(() =>
          db.query('SELECT id,until_at,banned FROM users ORDER BY seen_at DESC LIMIT 6 OFFSET ?', [
            page * 5,
          ]),
        ),
      one(db, 'SELECT COUNT(*) n FROM users'),
    ]);
    const pages = Math.max(1, Math.ceil(total.n / 5));
    const rows = [
      [b('🔎 جستجو با آیدی یا نام کاربری', 'a:input user', 'primary')],
      [b('🕘 کاربران اخیر', 'a:users recent 0'), b('⭐ مشترک‌های فعال', 'a:users vip 0')],
      [b('🚫 کاربران مسدود', 'a:users banned 0')],
      ...recent
        .slice(0, 5)
        .map((u) => [
          b(
            '👤 ' +
              (u.username ? '@' + u.username : u.id) +
              (cfg.admins.includes(Number(u.id))
                ? ' · مدیر'
                : u.until_at > now()
                  ? ' · ⭐ مشترک'
                  : ' · رایگان') +
              (u.banned ? ' · 🚫' : ''),
            'a:user ' + u.id,
          ),
        ]),
    ];
    if (pages > 1) {
      const nav = [];
      if (page > 0) nav.push(b('« اول', 'a:usershome 0'), b('‹ قبلی', 'a:usershome ' + (page - 1)));
      nav.push(b('صفحهٔ ' + num(page + 1) + ' از ' + num(pages), 'a:usershome ' + page));
      if (page < pages - 1)
        nav.push(
          b('بعدی ›', 'a:usershome ' + (page + 1)),
          b('آخر »', 'a:usershome ' + (pages - 1)),
        );
      rows.push(nav);
    }
    rows.push(back);
    return send(
      '👤 <b>مدیریت کاربر</b> · ' +
        num(total.n) +
        ' کاربر\n━━━━━━━━━━━━━━\nبا آیدی عددی یا نام کاربری جستجو کن، یا از فهرست‌ها انتخاب کن. فرستادن مستقیم آیدی عددی یا @username هم کار می‌کند.',
      rows,
    );
  }
  if (cmd === 'users') {
    const kind = ['recent', 'vip', 'banned'].includes(x) ? x : 'recent';
    const page = Math.min(Math.max(0, Number(y) || 0), 999);
    const where =
      kind === 'vip' ? 'WHERE until_at>' + now() : kind === 'banned' ? 'WHERE banned=1' : '';
    const order = kind === 'vip' ? 'until_at ASC' : 'seen_at DESC';
    await ensureUserCols(db);
    const [list, total] = await Promise.all([
      db
        .query(
          'SELECT id,username,until_at,banned FROM users ' +
            where +
            ' ORDER BY ' +
            order +
            ' LIMIT 10 OFFSET ?',
          [page * 10],
        )
        .catch(() =>
          db.query(
            'SELECT id,until_at,banned FROM users ' +
              where +
              ' ORDER BY ' +
              order +
              ' LIMIT 10 OFFSET ?',
            [page * 10],
          ),
        ),
      one(db, 'SELECT COUNT(*) n FROM users ' + where),
    ]);
    const pages = Math.max(1, Math.ceil(total.n / 10));
    const titles = {
      recent: '🕘 کاربران اخیر',
      vip: '⭐ مشترک‌های فعال',
      banned: '🚫 کاربران مسدود',
    };
    const rows = list
      .slice(0, 10)
      .map((u) => [
        b(
          '👤 ' +
            (u.username ? '@' + u.username : u.id) +
            (cfg.admins.includes(Number(u.id))
              ? ' · مدیر'
              : u.until_at > now()
                ? ' · ⭐ تا ' + dateText(u.until_at, cfg)
                : ' · رایگان') +
            (u.banned ? ' · 🚫' : ''),
          'a:user ' + u.id,
        ),
      ]);
    if (!rows.length) rows.push([b('موردی نیست', 'a:user')]);
    if (pages > 1) {
      const nav = [];
      if (page > 0)
        nav.push(
          b('« اول', 'a:users ' + kind + ' 0'),
          b('‹ قبلی', 'a:users ' + kind + ' ' + (page - 1)),
        );
      nav.push(b('صفحهٔ ' + num(page + 1) + ' از ' + num(pages), 'a:users ' + kind + ' ' + page));
      if (page < pages - 1)
        nav.push(
          b('بعدی ›', 'a:users ' + kind + ' ' + (page + 1)),
          b('آخر »', 'a:users ' + kind + ' ' + (pages - 1)),
        );
      rows.push(nav);
    }
    rows.push([b('‹ مدیریت کاربر', 'a:user')], back);
    return send('<b>' + titles[kind] + '</b> · ' + num(total.n) + ' کاربر', rows);
  }
  if (cmd === 'user') {
    return sendCard(await findUser(x));
  }
  if (cmd === 'add' || cmd === 'adddays') {
    ensure(okId(x) && okId(y) && Number(y) <= 3660, 'نمونهٔ معتبر /adddays 123456 30');
    const days = Number(y),
      t = now();
    await tx(db, async (q) => {
      const u = await one(q, 'SELECT until_at FROM users WHERE id=? FOR UPDATE', [x]);
      const next = (u && u.until_at > t ? u.until_at : t) + days * 86400;
      if (u) await q.query('UPDATE users SET until_at=? WHERE id=?', [next, x]);
      else
        await q.query('INSERT INTO users(id,joined_at,seen_at,until_at) VALUES(?,?,?,?)', [
          x,
          t,
          t,
          next,
        ]);
      await audit(q, uid, 'sub_add', x + ':' + days);
      await notice(
        q,
        Number(x),
        '⭐ اشتراکت ' + num(days) + ' روز افزایش یافت و تا ' + dateText(next, cfg) + ' فعال است.',
      );
    });
    return sendCard(
      x,
      '✅ ' + num(days) + ' روز به اشتراک کاربر اضافه شد و به خودش هم اطلاع داده شد.',
    );
  }
  if (cmd === 'asksub') {
    ensure(okId(x) && okId(y) && Number(y) <= 3660);
    const u = await one(db, 'SELECT until_at FROM users WHERE id=?', [x]);
    ensure(u && u.until_at > now(), 'این کاربر اشتراک فعالی ندارد.');
    const next = u.until_at - Number(y) * 86400;
    return send(
      '➖ <b>کاهش اشتراک</b>\n━━━━━━━━━━━━━━\n👤 کاربر: <code>' +
        x +
        '</code>\n⭐ پایان فعلی: ' +
        dateText(u.until_at, cfg) +
        '\nبعد از کاهش ' +
        num(y) +
        ' روز: ' +
        (next > now() ? dateText(next, cfg) : '<b>اشتراک پایان می‌یابد</b>') +
        '\n\nمطمئنی؟',
      [
        [b('➖ کاهش نهایی', 'a:sub ' + x + ' ' + y, 'danger')],
        [b('↩️ برگشت به کارت کاربر', 'a:user ' + x)],
      ],
    );
  }
  if (cmd === 'sub' || cmd === 'subdays') {
    ensure(okId(x) && okId(y) && Number(y) <= 3660, 'نمونهٔ معتبر /subdays 123456 10');
    const days = Number(y),
      t = now();
    await tx(db, async (q) => {
      const u = await one(q, 'SELECT until_at FROM users WHERE id=? FOR UPDATE', [x]);
      ensure(u, 'کاربر پیدا نشد.');
      ensure(u.until_at > t, 'این کاربر اشتراک فعالی ندارد.');
      const next = Math.max(0, u.until_at - days * 86400);
      await q.query('UPDATE users SET until_at=? WHERE id=?', [next, x]);
      await audit(q, uid, 'sub_sub', x + ':' + days);
      await notice(
        q,
        Number(x),
        '⭐ اشتراکت ' +
          num(days) +
          ' روز کاهش یافت' +
          (next > t ? ' و تا ' + dateText(next, cfg) + ' فعال است.' : ' و به پایان رسید.'),
      );
    });
    return sendCard(
      x,
      '➖ ' + num(days) + ' روز از اشتراک کاربر کم شد و به خودش هم اطلاع داده شد.',
    );
  }
  if (cmd === 'ban' || cmd === 'unban') {
    ensure(okId(x) && !cfg.admins.includes(Number(x)));
    await change(cmd, x, async (q) => {
      const r = await q.query('UPDATE users SET banned=? WHERE id=?', [cmd === 'ban' ? 1 : 0, x]);
      ensure(r.affectedRows, 'کاربر پیدا نشد.');
      if (cmd === 'ban') await q.query('DELETE FROM tickets WHERE uid=?', [x]);
      await notice(
        q,
        Number(x),
        cmd === 'ban'
          ? '🚫 حسابت در سی‌کلاد مسدود شد. برای پیگیری با پشتیبانی تماس بگیر: ' + cfg.support
          : '✅ مسدودی حسابت در سی‌کلاد برداشته شد. حالا می‌توانی دوباره از ربات استفاده کنی.',
      );
    });
    return sendCard(x, cmd === 'ban' ? '🚫 کاربر مسدود شد.' : '✅ مسدودی کاربر برداشته شد.');
  }
  if (cmd === 'plans') {
    const list = await db.query('SELECT * FROM plans ORDER BY days,toman LIMIT 35');
    return send(
      '⭐ <b>طرح‌های اشتراک</b>\n━━━━━━━━━━━━━━\nبرای ویرایش، حذف یا تغییر وضعیت روی هر طرح بزن.',
      [
        [b('➕ طرح جدید', 'a:input plan_new', 'primary')],
        ...list.map((v) => [
          b(
            (v.active ? '🟢 ' : '⚪ ') + num(v.days) + ' روز · ' + num(v.toman) + ' تومان',
            'a:planview ' + v.id,
          ),
        ]),
        back,
      ],
    );
  }
  if (cmd === 'planview') {
    ensure(okId(x));
    const v = await one(db, 'SELECT * FROM plans WHERE id=?', [x]);
    ensure(v, 'طرح پیدا نشد.');
    const o = await one(db, 'SELECT COUNT(*) n FROM orders WHERE plan_id=?', [x]);
    return send(
      '⭐ <b>طرح ' +
        num(v.days) +
        ' روزه</b>\n━━━━━━━━━━━━━━\n💰 مبلغ: <b>' +
        num(v.toman) +
        ' تومان</b>\n💎 قیمت تون: <b>' +
        (Number(v.ton_nano) > 0 ? tonText(v.ton_nano) + ' TON' : 'غیرفعال') +
        '</b>\nوضعیت: ' +
        (v.active ? '🟢 فعال' : '⚪ غیرفعال') +
        '\n🧾 سفارش‌های این طرح: ' +
        num(o.n),
      [
        [
          b('✏️ ویرایش روزها', 'a:input plan_days ' + x),
          b('✏️ ویرایش مبلغ', 'a:input plan_toman ' + x),
        ],
        [b('💎 ویرایش قیمت تون', 'a:input plan_ton ' + x)],
        [
          b(
            v.active ? '⚪ غیرفعال کردن' : '🟢 فعال کردن',
            'a:planstate ' + x + ' ' + (v.active ? 0 : 1),
            v.active ? 'danger' : 'success',
          ),
          b('🗑 حذف طرح', 'a:plandel ' + x, 'danger'),
        ],
        [b('‹ طرح‌ها', 'a:plans')],
        back,
      ],
    );
  }
  if (cmd === 'plandel') {
    ensure(okId(x));
    const v = await one(db, 'SELECT * FROM plans WHERE id=?', [x]);
    ensure(v, 'طرح پیدا نشد.');
    return send(
      '🗑 <b>حذف طرح</b>\nطرح ' +
        num(v.days) +
        ' روزه با مبلغ ' +
        num(v.toman) +
        ' تومان حذف شود؟ سفارش‌های قبلی باقی می‌مانند.',
      [[b('🗑 حذف نهایی', 'a:plandelok ' + x, 'danger')], [b('↩️ برگشت', 'a:planview ' + x)]],
    );
  }
  if (cmd === 'plandelok') {
    ensure(okId(x));
    try {
      await change('plan_delete', x, (q) => q.query('DELETE FROM plans WHERE id=?', [x]));
      return send('🗑 طرح حذف شد.', [[b('⭐ طرح‌ها', 'a:plans')], back]);
    } catch (e) {
      if (e.errno !== 1451) throw e;
      await change('plan_delete', x, (q) => q.query('UPDATE plans SET active=0 WHERE id=?', [x]));
      return send('⚠️ این طرح سفارش قبلی دارد و حذف نشد؛ به‌جاش غیرفعال شد تا دیگر فروخته نشود.', [
        [b('⭐ طرح‌ها', 'a:plans')],
        back,
      ]);
    }
  }
  if (cmd === 'plan') {
    const p = [x, y].map(Number);
    ensure(
      p.every((v) => Number.isSafeInteger(v) && v >= 0) &&
        p[0] >= 1 &&
        p[0] <= 3660 &&
        p[1] > 0 &&
        p[1] <= 1e10 &&
        !z,
      'نمونهٔ معتبر: 30 200000',
    );
    await change('new_plan', p.join('/'), (q) =>
      q.query('INSERT INTO plans(days,toman) VALUES(?,?)', p),
    );
    return admin(ctx, 'plans');
  }
  if (cmd === 'cards') {
    const list = await db.query('SELECT id,last4,active FROM cards ORDER BY id DESC LIMIT 35');
    return send(
      '💳 <b>کارت‌های فروشگاه</b>\n━━━━━━━━━━━━━━\nبرای ویرایش، تعویض شماره یا حذف روی هر کارت بزن.',
      [
        [b('➕ کارت جدید', 'a:input card_new', 'primary')],
        ...list.map((v) => [
          b((v.active ? '🟢 ' : '⚪ ') + 'کارت •••• ' + v.last4, 'a:cardview ' + v.id),
        ]),
        back,
      ],
    );
  }
  if (cmd === 'cardview') {
    ensure(okId(x));
    const card = await one(db, 'SELECT * FROM cards WHERE id=?', [x]);
    ensure(card, 'کارت پیدا نشد.');
    let info = { no: '', owner: '' };
    try {
      info = readCard(cfg, card);
    } catch {}
    const masked = info.no
      ? info.no.slice(0, 4) + ' •••• •••• ' + info.no.slice(-4)
      : '•••• ' + card.last4;
    const o = await one(db, 'SELECT COUNT(*) n FROM orders WHERE card_id=?', [x]);
    return send(
      '💳 <b>کارت ' +
        masked +
        '</b>\n━━━━━━━━━━━━━━\n👤 صاحب کارت: ' +
        esc(info.owner || '—') +
        '\nوضعیت: ' +
        (card.active ? '🟢 فعال' : '⚪ غیرفعال') +
        '\n🧾 سفارش‌های این کارت: ' +
        num(o.n),
      [
        [
          copyBtn('📋 کپی شماره کارت', info.no || card.last4),
          b('✏️ ویرایش نام', 'a:input card_name ' + x),
        ],
        [
          b('🔄 تعویض شماره', 'a:input card_replace ' + x),
          b(
            card.active ? '⚪ غیرفعال کردن' : '🟢 فعال کردن',
            'a:cardstate ' + x + ' ' + (card.active ? 0 : 1),
            card.active ? 'danger' : 'success',
          ),
        ],
        [b('🗑 حذف کارت', 'a:carddel ' + x, 'danger')],
        [b('‹ کارت‌ها', 'a:cards')],
        back,
      ],
    );
  }
  if (cmd === 'carddel') {
    ensure(okId(x));
    const card = await one(db, 'SELECT id,last4 FROM cards WHERE id=?', [x]);
    ensure(card, 'کارت پیدا نشد.');
    return send(
      '🗑 <b>حذف کارت</b>\nکارت •••• ' + card.last4 + ' حذف شود؟ سفارش‌های قبلی باقی می‌مانند.',
      [[b('🗑 حذف نهایی', 'a:carddelok ' + x, 'danger')], [b('↩️ برگشت', 'a:cardview ' + x)]],
    );
  }
  if (cmd === 'carddelok') {
    ensure(okId(x));
    try {
      await change('card_delete', x, (q) => q.query('DELETE FROM cards WHERE id=?', [x]));
      return send('🗑 کارت حذف شد.', [[b('💳 کارت‌ها', 'a:cards')], back]);
    } catch (e) {
      if (e.errno !== 1451) throw e;
      await change('card_delete', x, (q) => q.query('UPDATE cards SET active=0 WHERE id=?', [x]));
      return send(
        '⚠️ این کارت سفارش قبلی دارد و حذف نشد؛ به‌جاش غیرفعال شد تا دیگر برای پرداخت نمایش داده نشود.',
        [[b('💳 کارت‌ها', 'a:cards')], back],
      );
    }
  }
  if (cmd === 'card') {
    if (msg) await tg.remove(uid, msg.message_id);
    await addCard(
      db,
      cfg,
      uid,
      x,
      digits(arg).split(/\s+/).slice(2).join(' ') || raw.trim().split(/\s+/).slice(1).join(' '),
    );
    return admin(ctx, 'cards');
  }
  if (cmd === 'cardstate' || cmd === 'planstate') {
    ensure(okId(x) && /^[01]$/.test(y));
    await change(cmd, x, (q) =>
      q.query(
        cmd === 'cardstate'
          ? 'UPDATE cards SET active=? WHERE id=?'
          : 'UPDATE plans SET active=? WHERE id=?',
        [Number(y), x],
      ),
    );
    return admin(ctx, (cmd === 'cardstate' ? 'cardview ' : 'planview ') + x);
  }
  if (cmd === 'channels') {
    const channels = await db.query('SELECT * FROM channels ORDER BY state,id LIMIT 40');
    const icon = (s) => (s === 'active' ? '🟢 ' : s === 'pending' ? '🟡 ' : '⚪ ');
    return send(
      '📢 <b>کانال‌های اجباری</b>\n━━━━━━━━━━━━━━\nعضویت کانال‌های فعال برای دریافت لینک الزامی است. برای مدیریت روی هر کانال بزن.',
      [
        [b('➕ کانال جدید', 'a:input channel_new', 'primary')],
        ...channels.map((c) => [b(icon(c.state) + c.title.slice(0, 38), 'a:chanview ' + c.id)]),
        back,
      ],
    );
  }
  if (cmd === 'chanview') {
    ensure(/^-100\d+$/.test(x));
    const c = await one(db, 'SELECT * FROM channels WHERE id=?', [x]);
    ensure(c, 'کانال پیدا نشد.');
    const label =
      c.state === 'active'
        ? '🟢 فعال'
        : c.state === 'pending'
          ? '🟡 در انتظار تأیید'
          : '⚪ غیرفعال';
    return send(
      '📢 <b>' + esc(c.title) + '</b>\n━━━━━━━━━━━━━━\nوضعیت: ' + label + '\n🔗 ' + esc(c.join_url),
      [
        [
          c.state === 'active'
            ? b('⚪ غیرفعال کردن', 'a:off ' + x, 'danger')
            : b('🟢 فعال کردن', 'a:approvechannel ' + x, 'success'),
          b('🗑 حذف کانال', 'a:chandel ' + x, 'danger'),
        ],
        [b('‹ کانال‌ها', 'a:channels')],
        back,
      ],
    );
  }
  if (cmd === 'chandel') {
    ensure(/^-100\d+$/.test(x));
    const c = await one(db, 'SELECT * FROM channels WHERE id=?', [x]);
    ensure(c, 'کانال پیدا نشد.');
    return send(
      '🗑 <b>حذف کانال</b>\nکانال «' + esc(c.title) + '» از فهرست کانال‌های اجباری حذف شود؟',
      [[b('🗑 حذف نهایی', 'a:chandelok ' + x, 'danger')], [b('↩️ برگشت', 'a:chanview ' + x)]],
    );
  }
  if (cmd === 'chandelok') {
    ensure(/^-100\d+$/.test(x));
    await change('channel_delete', x, (q) => q.query('DELETE FROM channels WHERE id=?', [x]));
    return send('🗑 کانال حذف شد.', [[b('📢 کانال‌ها', 'a:channels')], back]);
  }
  if (cmd === 'channel') {
    const c = await inspectChannel(tg, me, x, y);
    const total = await one(db, 'SELECT COUNT(*) n FROM channels');
    ensure(
      total.n < 40 || (await one(db, 'SELECT id FROM channels WHERE id=?', [c.id])),
      'ظرفیت کانال‌ها پر است.',
    );
    await change('channel_pending', c.id, async (q) => {
      const active = await one(
        q,
        "SELECT id FROM channels WHERE id=? AND state='active' FOR UPDATE",
        [c.id],
      );
      ensure(!active, 'این کانال فعال است.');
      await q.query(
        "INSERT INTO channels(id,title,join_url) VALUES(?,?,?) ON DUPLICATE KEY UPDATE title=VALUES(title),join_url=VALUES(join_url),state='pending'",
        [c.id, c.title, c.url],
      );
    });
    return send(
      '📢 کانال ' +
        esc(c.title) +
        '\n' +
        esc(c.url) +
        '\nبعد از تأیید، عضویت برای دریافت لینک الزامی است.',
      [
        [b('✅ تأیید کانال', 'a:approvechannel ' + c.id, 'success')],
        [b('‹ کانال‌ها', 'a:channels')],
        back,
      ],
    );
  }
  if (cmd === 'approvechannel' || cmd === 'off') {
    ensure(/^-100\d+$/.test(x));
    const old = await one(db, 'SELECT * FROM channels WHERE id=?', [x]);
    ensure(old);
    if (cmd === 'approvechannel') {
      const c = await inspectChannel(tg, me, x, old.join_url);
      await change('channel_on', x, (q) =>
        q.query("UPDATE channels SET state='active',approved_by=?,title=?,join_url=? WHERE id=?", [
          uid,
          c.title,
          c.url,
          x,
        ]),
      );
    } else
      await change('channel_off', x, (q) =>
        q.query("UPDATE channels SET state='off' WHERE id=?", [x]),
      );
    return admin(ctx, 'chanview ' + x);
  }
  if (cmd === 'pending') {
    const list = await db.query(
      "SELECT id,amount,days,received FROM orders WHERE status='review' ORDER BY received LIMIT 25",
    );
    if (!list.length) return send('✅ رسیدی در انتظار بررسی نیست.', [back]);
    return send(
      '🧾 <b>رسیدهای در انتظار بررسی</b> (' +
        num(list.length) +
        ')\nبرای دیدن تصویر رسید و تأیید یا رد، روی هر مورد بزن.',
      [
        ...list.map((o) => [
          b(
            '🧾 ' +
              num(o.amount) +
              ' تومان · ' +
              num(o.days) +
              ' روز · ' +
              dateText(o.received, cfg),
            'a:order ' + o.id,
          ),
        ]),
        back,
      ],
    );
  }
  if (cmd === 'order' || cmd === 'file') {
    ensure(/^[0-9a-f]{24}$/.test(x));
    const o = await one(
      db,
      'SELECT o.*,c.last4 FROM orders o LEFT JOIN cards c ON c.id=o.card_id WHERE o.id=?',
      [x],
    );
    ensure(o, 'سفارش پیدا نشد.');
    if (cmd === 'file') {
      ensure(o.receipt, 'عکس رسید بعد از تصمیم از دیتابیس ربات حذف شده است.');
      return tg.receiptFile(
        uid,
        open(cfg.key, 'receipt:' + x, o.receipt),
        '📄 فایل اصلی رسید سفارش <code>' + o.id + '</code>',
        [[b('🧾 رسیدهای در انتظار', 'a:pending')], back],
      );
    }
    if (o.status !== 'review')
      return send(
        '<b>سفارش ' +
          esc(statusText(o.status)) +
          '</b>\n━━━━━━━━━━━━━━\n' +
          orderLine(cfg, o) +
          '\n🕐 ثبت سفارش: ' +
          dateText(o.created, cfg),
        [
          [copyBtn('📋 کپی شناسه سفارش', o.id), copyBtn('📋 کپی مبلغ', o.amount)],
          [b('👤 کارت کاربر', 'a:user ' + o.uid), b('🧾 رسیدهای در انتظار', 'a:pending')],
          back,
        ],
      );
    const { caption, rows } = receiptCard(cfg, o);
    return tg
      .receipt(uid, open(cfg.key, 'receipt:' + x, o.receipt), caption, rows)
      .catch(async (e) => {
        if (e.code !== 'TG_400') throw e;
        return send(
          caption + '\n⚠️ تلگرام این تصویر را معتبر تشخیص نداد. از تأیید بدون بررسی خودداری کن.',
          [
            [b('❌ رد رسید', 'a:askreject ' + x, 'danger')],
            [b('📄 فایل اصلی رسید', 'a:file ' + x)],
            [b('🧾 رسیدهای در انتظار', 'a:pending')],
            back,
          ],
        );
      });
  }
  if (['review', 'askapprove', 'approveref', 'askreject', 'approve', 'reject'].includes(cmd)) {
    ensure(/^[0-9a-f]{24}$/.test(x));
    const o = await one(
      db,
      'SELECT o.*,c.last4 FROM orders o LEFT JOIN cards c ON c.id=o.card_id WHERE o.id=?',
      [x],
    );
    ensure(o, 'سفارش پیدا نشد.');
    if (cmd === 'review' || cmd === 'askapprove') {
      ensure(o.status === 'review', 'این رسید منتظر تصمیم نیست. وضعیت سفارش را بررسی کن.');
      return send(
        '✅ <b>تأیید رسید</b>\n━━━━━━━━━━━━━━\n' +
          orderLine(cfg, o) +
          '\n\nمبلغ، کارت مقصد و زمان را با گردش حساب بانک تطبیق بده. با تأیید، ' +
          (o.kind === 'fav'
            ? 'ظرفیت علاقه‌مندی کاربر ' + num(o.days) + ' تا افزایش می‌یابد.'
            : 'اشتراک ' + num(o.days) + ' روزه به کاربر اضافه می‌شود.'),
        [
          [b('✅ تأیید نهایی', 'a:approve ' + x, 'success')],
          [b('🧾 تأیید با شناسه بانکی', 'a:approveref ' + x)],
          [b('↩️ برگشت به رسید', 'a:order ' + x)],
        ],
      );
    }
    if (cmd === 'approveref') {
      ensure(o.status === 'review', 'این رسید منتظر تصمیم نیست. وضعیت سفارش را بررسی کن.');
      return send(
        '🧾 <b>تأیید با شناسه بانکی</b>\nشناسهٔ یکتای تراکنش را از گردش حساب بانک بردار، به انتهای این دستور اضافه کن و بفرست:\n<code>/approve ' +
          x +
          ' </code>\nثبت شناسه جلوی تأیید دوبارهٔ یک واریز را می‌گیرد. اگر نمی‌خواهی، از تأیید نهایی بدون شناسه استفاده کن.',
        [
          [copyBtn('📋 کپی دستور تأیید', '/approve ' + x + ' ')],
          [b('✅ تأیید نهایی بدون شناسه', 'a:approve ' + x, 'success')],
          [b('↩️ برگشت', 'a:askapprove ' + x)],
        ],
      );
    }
    if (cmd === 'askreject') {
      ensure(o.status === 'review', 'این رسید منتظر تصمیم نیست. وضعیت سفارش را بررسی کن.');
      return send(
        '❌ <b>رد رسید</b>\n━━━━━━━━━━━━━━\n' +
          orderLine(cfg, o) +
          '\n\nاز رد این رسید مطمئنی؟ به کاربر اطلاع داده می‌شود.',
        [[b('❌ رد نهایی', 'a:reject ' + x, 'danger')], [b('↩️ برگشت به رسید', 'a:order ' + x)]],
      );
    }
    if (cmd === 'approve' && msg) await tg.remove(uid, msg.message_id);
    try {
      await decide(db, cfg, uid, x, cmd === 'approve', y);
    } catch (e) {
      if (e instanceof PublicError)
        return send('⚠️ ' + esc(e.message), [[b('🧾 رسیدهای در انتظار', 'a:pending')], back]);
      throw e;
    }
    const p = await one(db, "SELECT COUNT(*) n FROM orders WHERE status='review'");
    return send(
      (cmd === 'approve'
        ? '✅ <b>رسید تأیید شد</b>\n' +
          (o.kind === 'fav'
            ? 'ظرفیت علاقه‌مندی کاربر ' + num(o.days) + ' تا افزایش یافت'
            : 'اشتراک ' + num(o.days) + ' روزه به کاربر اضافه شد') +
          ' و پیامش در صف ارسال قرار گرفت.'
        : '❌ <b>رسید رد شد</b>\nبه کاربر اطلاع داده شد.') +
        '\n━━━━━━━━━━━━━━\n' +
        orderLine(cfg, o) +
        (p.n
          ? '\n\n🧾 هنوز ' + num(p.n) + ' رسید منتظر بررسی است.'
          : '\n\n✅ رسید دیگری در انتظار نیست.'),
      [
        [
          b('🧾 رسیدهای در انتظار' + (p.n ? ' (' + num(p.n) + ')' : ''), 'a:pending'),
          b('👤 کارت کاربر', 'a:user ' + o.uid),
        ],
        back,
      ],
    );
  }
  throw new PublicError('از /admin استفاده کن.');
}
