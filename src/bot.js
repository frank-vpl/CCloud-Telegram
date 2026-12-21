/**
 * CCloud Telegram Bot - bot.js
 * Update routing: commands, buttons, search, favorites, purchases and delivery.
 */

import { ensure, now, PublicError, report } from './config.js';
import { one, rate, user, reserve, finish, localDay, setting, ensureUserCols, ensureReferrals, notice, tx } from './db.js';
import {
  favTerms,
  favCapacity,
  orderFav,
  readCard,
  orderTon,
  checkTonPayments,
  tonWallet,
  tonText,
  payMethods,
  referralTerms,
} from './billing.js';
import { admin } from './admin.js';
import { makeCode } from './shop.js';
import { button as b, link, keyboard, bodyText, esc, num, dateText } from './telegram.js';

import {
  navigation as home,
  origin,
  withOrigin,
  welcome,
  choose,
  hotList,
  browse,
  genrePicker,
  orderPicker,
  countryPicker,
  support,
  buyLink,
  shopRows,
  navPages as pager,
} from './discover.js';
const terms =
  'با اشتراک، محدودیت روزانه برداشته می‌شود. عضویت کانال‌های لازم همچنان برقرار است. زمان خرید به اعتبار قبلی اضافه می‌شود و تمدید خودکار نداریم. دسترسی به لینک‌ها به موجودی منبع بستگی دارد. برای مغایرت یا درخواست بازپرداخت با پشتیبانی ربات تماس بگیر. پشتیبانی تلگرام مسئول خرید نیست.';
const deep = (me, f) => 'https://t.me/' + me.username + '?start=d_' + f.key;
const preview = (cfg, f) =>
  f.links
    .filter((x) => x.trailer)
    .slice(0, 3)
    .flatMap((x, i) => {
      const r = [[link('▷ تریلر رایگان' + (i ? ' ' + (i + 1) : ''), x.url, 'success')]];
      if (cfg?.shop)
        r.push([link('▶️ باز کردن با VLC', cfg.shop + '/vlc?u=' + encodeURIComponent(x.url))]);
      return r;
    });
const validKey = /^[ms][1-9]\d{0,15}$/;
const asPage = (p) => (/^\d{1,4}$/.test(p) ? Number(p) : 0);
async function inline(c, query) {
  const { tg, catalog, me } = c;
  const term = query.query.trim().slice(0, 80),
    offset = asPage(query.offset);
  let rows = [];
  try {
    rows = term ? await catalog.list('search', term) : await catalog.list('movie');
  } catch (e) {
    if (!(e instanceof PublicError)) report('inline', e);
  }
  const results = rows.slice(offset, offset + 12).map((f) => ({
    type: 'article',
    id: f.key,
    title: f.name,
    description: f.facts,
    thumbnail_url: f.image?.startsWith('https://') ? f.image : undefined,
    input_message_content: {
      message_text: bodyText(f),
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    },
    reply_markup: keyboard([
      ...preview(c.cfg, f),
      [link('🎬 مشخصات و لینک‌ها', deep(me, f), 'primary')],
    ]),
  }));
  return tg.call(
    'answerInlineQuery',
    {
      inline_query_id: query.id,
      results,
      cache_time: 20,
      is_personal: true,
      next_offset: offset + 12 < rows.length ? String(offset + 12) : '',
    },
    5000,
  );
}
async function channelMember(c) {
  const channels = await c.db.query("SELECT * FROM channels WHERE state='active'");
  if (!channels.length) return !c.cfg.requireChannel;
  for (const ch of channels) {
    const m = await c.tg
      .call('getChatMember', { chat_id: ch.id, user_id: c.uid }, 3500)
      .catch(() => null);
    if (
      !m ||
      (!['creator', 'administrator', 'member'].includes(m.status) &&
        !(m.status === 'restricted' && m.is_member === true))
    )
      return false;
  }
  return true;
}
// A referral counts only after the invited friend joins the required channels;
// then the inviter receives 5 free subscription days.
async function rewardReferral(c) {
  const terms = await referralTerms(c.db);
  if (!terms.enabled || terms.joinDays <= 0) return;
  await ensureReferrals(c.db);
  const ref = await one(
    c.db,
    'SELECT inviter FROM referrals WHERE invitee=? AND rewarded=0',
    [c.uid],
  ).catch(() => null);
  if (!ref || !(await channelMember(c))) return;
  await tx(c.db, async (q) => {
    const row = await one(
      q,
      'SELECT inviter FROM referrals WHERE invitee=? AND rewarded=0 FOR UPDATE',
      [c.uid],
    );
    if (!row) return;
    await q.query('UPDATE referrals SET rewarded=1 WHERE invitee=?', [c.uid]);
    await q.query('UPDATE users SET until_at=GREATEST(until_at,?)+? WHERE id=?', [
      now(),
      86400 * terms.joinDays,
      row.inviter,
    ]);
    await notice(
      q,
      row.inviter,
      '🎁 دوست دعوت‌شده‌ات عضو کانال شد و ' +
        terms.joinDays +
        ' روز اشتراک رایگان به حسابت اضافه شد.',
    );
  });
}
export async function membership(c, again) {
  const { db, cfg, uid, tg, send } = c;
  if (cfg.admins.includes(uid)) return true;
  if ((await setting(db, 'maintenance')) === '1') {
    await send('دریافت لینک موقتاً متوقف است. تریلرها همچنان رایگان‌اند.', [home]);
    return false;
  }
  const channels = await db.query("SELECT * FROM channels WHERE state='active'");
  if (!channels.length && cfg.requireChannel) {
    await send('مدیر هنوز کانال اجباری را تنظیم نکرده است. تا آن زمان تریلرها در دسترس‌اند.', [
      home,
    ]);
    return false;
  }
  const missing = [];
  for (let i = 0; i < channels.length; i += 5) {
    const chunk = channels.slice(i, i + 5);
    const members = await Promise.all(
      chunk.map((ch) =>
        tg.call('getChatMember', { chat_id: ch.id, user_id: uid }, 3500).catch(() => null),
      ),
    );
    for (let n = 0; n < members.length; n++) {
      const m = members[n];
      if (!m) {
        await send('فعلاً امکان بررسی عضویت نیست. سهمیه‌ات تغییر نکرد.', [
          [b('بررسی دوباره', again)],
          home,
        ]);
        return false;
      }
      if (
        !['creator', 'administrator', 'member'].includes(m.status) &&
        !(m.status === 'restricted' && m.is_member === true)
      )
        missing.push([link('عضویت در ' + chunk[n].title.slice(0, 35), chunk[n].join_url)]);
    }
  }
  if (missing.length) {
    await send('🔐 ابتدا در این کانال‌ها عضو شو. بعد دکمهٔ بررسی عضویت را بزن.', [
      ...missing,
      [b('✅ بررسی عضویت', again)],
      home,
    ]);
    return false;
  }
  await rewardReferral(c).catch(() => {});
  return true;
}
async function detail(c, key, path, onlyButtons = false) {
  let [f, fav] = await Promise.all([
    c.catalog.get(key),
    one(c.db, 'SELECT film FROM favorites WHERE uid=? AND film=?', [c.uid, key]),
  ]);
  if (!f.director && !f.cast && !onlyButtons) f = await c.catalog.get(key, true).catch(() => f);
  const rows = [
    ...preview(c.cfg, f),
    [b('🔒 دریافت لینک‌ها', 'get:' + key, 'primary')],
    [
      b(
        fav ? '♥ ذخیره شد' : '♡ ذخیره',
        withOrigin((fav ? 'del:' : 'fav:') + key, path),
        fav ? 'success' : undefined,
      ),
      { text: 'فرستادن به دیگران', switch_inline_query: f.title.slice(0, 75) },
    ],
    path === 'home' ? home : [b('‹ بازگشت', path), b('⌂ خانه', 'home'), support(c)],
  ];
  if (onlyButtons && c.old?.message_id && c.tg.buttons && !c.old.has_protected_content)
    return c.tg.buttons(c.uid, c.old, rows);
  return c.screen(
    bodyText(f) + '\n\n⚠️ برای پخش و دانلود حتماً با آی‌پی ایران وصل شو.',
    rows,
    f.image || f.cover,
  );
}
async function deliver(c, action) {
  const { uid, cfg, db, catalog, tg, send } = c;
  const [cmd, key, a, v, p] = action.split(':');
  ensure(validKey.test(key));
  const f = await catalog.get(key, true);
  let name = f.name,
    links = f.links;
  if (f.serie) {
    const seasons = await catalog.list('season', f.id);
    if (seasons.length) {
      if (cmd === 'get') {
        const page = asPage(a),
          rows = seasons
            .slice(page * 8, page * 8 + 8)
            .map((s, i) => [b(s.name, 'season:' + key + ':' + (page * 8 + i) + ':0')]);
        if (links.some((s) => !s.trailer)) rows.push([b('نسخه‌های کامل', 'direct:' + key)]);
        pager(rows, page, seasons.length, (i) => 'get:' + key + ':' + i);
        return send('<b>' + esc(name) + '</b>\nیک فصل را انتخاب کن.', [...rows, home]);
      }
      if (cmd !== 'direct') {
        const season = seasons[asPage(a)];
        ensure(season);
        name += ' • ' + season.name;
        if (cmd === 'season') {
          const page = asPage(v),
            rows = season.episodes
              .slice(page * 8, page * 8 + 8)
              .map((e, i) => [
                b('🔒 ' + e.name, 'ep:' + key + ':' + a + ':' + (page * 8 + i) + ':0'),
              ]);
          pager(rows, page, season.episodes.length, (i) => 'season:' + key + ':' + a + ':' + i);
          return send(esc(name) + '\nقسمت را انتخاب کن.', [
            ...rows,
            [b('فصل‌ها', 'get:' + key)],
            home,
          ]);
        }
        ensure(cmd === 'ep');
        const ep = season.episodes[asPage(v)];
        ensure(ep);
        links = ep.links;
        name += ' • ' + ep.name;
      }
    }
  }
  const full = links.filter((s) => !s.trailer),
    page = asPage(p);
  const items = full.slice(page * 7, page * 7 + 7);
  const free = preview(cfg, { links });
  if (!items.length) return send('لینک اصلی فعلاً در دسترس نیست. از سهمیه کم نشد.', [...free, home]);
  if (!(await membership(c, action))) return;
  const result = await reserve(db, cfg, uid, key);
  if (result.allowed) void c.catalog.refresh(key);
  if (!result.allowed)
    return send(
      '🔒 سهمیهٔ امروزت برای ' +
        num(result.limit) +
        ' عنوان تمام شد.' +
        (cfg.shop
          ? '\nبرای دریافت لینک‌های بیشتر اشتراک بگیر یا تا فردا صبر کن.'
          : '\nسهمیه‌ات فردا دوباره فعال می‌شود.'),
      [...shopRows(cfg), ...free, [b('شرایط اشتراک', 'terms'), support(c)], home],
    );
  const rows = items.flatMap((x) => {
    const r = [[link((x.stream ? '▷ پخش  ' : '↓ دانلود  ') + x.label, x.url, 'success')]];
    if (cfg.shop)
      r.push([link('▶️ باز کردن با VLC', cfg.shop + '/vlc?u=' + encodeURIComponent(x.url))]);
    return r;
  });
  pager(rows, page, full.length, (i) => [cmd, key, a || '0', v || '0', i].join(':'), 7);
  if (cmd === 'ep')
    rows.push([b('فهرست قسمت‌ها', 'season:' + key + ':' + a + ':' + Math.floor(Number(v) / 8))]);
  const note = result.vip
    ? 'دسترسی نامحدود'
    : result.repeat
      ? 'دریافت دوباره، بدون کسر سهمیه'
      : num(result.left) + ' عنوان رایگان دیگر تا پایان امروز';
  try {
    await tg.send(
      uid,
      '<b>' +
        esc(name) +
        '</b>\n' +
        note +
        '\n\nکیفیت دلخواهت را انتخاب کن.\n⚠️ برای پخش و دانلود حتماً با آی‌پی ایران وصل شو.',
      [...rows, [b('مشخصات', 'view:' + key)], home],
    );
  } catch (e) {
    await finish(db, uid, key, result, false);
    throw e;
  }
  await finish(db, uid, key, result, true);
}
async function account(c) {
  const { db, uid, cfg, send } = c;
  await ensureUserCols(db);
  const [u, n, limit, favs, fav] = await Promise.all([
    one(db, 'SELECT id,until_at,fav_extra FROM users WHERE id=?', [uid]),
    one(db, 'SELECT COUNT(*) AS n FROM downloads WHERE uid=? AND day_key=?', [
      uid,
      localDay(cfg.timezone),
    ]),
    setting(db, 'daily'),
    one(db, 'SELECT COUNT(*) AS n FROM favorites WHERE uid=?', [uid]),
    favTerms(db),
  ]);
  const status = cfg.admins.includes(uid)
    ? '👑 مدیر · اشتراک فعال نامحدود'
    : u.until_at > now()
      ? '👑 اشتراک فعال تا ' +
        dateText(u.until_at, cfg) +
        ' (' +
        num(Math.ceil((u.until_at - now()) / 86400)) +
        ' روز باقی‌مانده)'
      : 'رایگان • ' + num(Math.max(0, Number(limit) - n.n)) + ' عنوان باقی‌مانده از ' + num(limit);
  const capacity = favCapacity(cfg, u);
  const rows = [...shopRows(cfg), [b('♡ علاقه‌مندی‌ها', 'favorites')]];
  if (fav.price > 0 && capacity !== Infinity)
    rows[rows.length - 1].push(b('افزایش ظرفیت علاقه‌مندی', 'favbuy', 'primary'));
  rows.push(
    [b('🎁 دعوت از دوستان', 'referral')],
    [b('شرایط اشتراک', 'terms'), b('تاریخچه', 'history:0')],
    [support(c), b('⌂ خانه', 'home')],
  );
  return send(
    '<b>حساب من</b>\n<blockquote>' +
      status +
      '</blockquote>\n♡ علاقه‌مندی‌ها: ' +
      num(favs.n) +
      ' از ' +
      (capacity === Infinity ? '∞' : num(capacity)) +
      '\nشناسهٔ کاربری  <code>' +
      uid +
      '</code>',
    rows,
  );
}
export function createBot({ db, cfg, tg, me, catalog }) {
  return async function handle(u) {
    const cb = u.callback_query,
      msg = u.message,
      inlineQuery = u.inline_query;
    const uid = (cb || msg || inlineQuery)?.from?.id;
    if (!Number.isSafeInteger(uid) || uid < 1) return;
    const chat = cb?.message?.chat || msg?.chat;
    const priv = chat?.type === 'private' && chat.id === uid;
    const old = priv ? cb?.message : undefined;
    const screen = (text, rows = [], image) =>
      tg.screen ? tg.screen(uid, old, text, rows, image) : tg.send(uid, text, rows);
    const send = (text, rows = [], more) =>
      more ? tg.send(uid, text, rows, more) : screen(text, rows);
    const c = { db, cfg, tg, me, uid, send, screen, catalog, private: priv, msg, old };
    if (!inlineQuery && !priv) return;
    const adminUser = cfg.admins.includes(uid);
    try {
      const allowed = await rate(db, cfg, 'user:' + uid, inlineQuery ? 45 : 24, 10);
      if (!allowed) return;
      const person = await user(db, uid, (cb || msg || inlineQuery)?.from);
      c.person = person;
      if (person.banned && !adminUser) {
        const bannedText =
          '🚫 حساب تو در سی‌کلاد مسدود شده است. برای پیگیری با پشتیبانی تماس بگیر: ' + cfg.support;
        if (inlineQuery)
          return tg
            .call('answerInlineQuery', {
              inline_query_id: inlineQuery.id,
              results: [],
              cache_time: 1,
              switch_pm_text: '🚫 حساب تو مسدود است',
              switch_pm_parameter: 'banned',
            })
            .catch(() => {});
        if (cb)
          return tg
            .call('answerCallbackQuery', {
              callback_query_id: cb.id,
              text: bannedText,
              show_alert: true,
            })
            .catch(() => {});
        return await tg.send(uid, '<b>' + bannedText + '</b>', [[support(c)]]);
      }
      if (cb)
        void tg.call('answerCallbackQuery', { callback_query_id: cb.id }, 2000).catch(() => {});
      if (inlineQuery) return await inline(c, inlineQuery);
      let action = cb?.data || '';
      const text = (msg?.text || '').trim();
      const command = text.match(/^\/(\w+)(?:@(\w+))?(?:\s+([\s\S]*))?$/);
      if (command?.[2] && command[2].toLowerCase() !== me.username.toLowerCase()) return;
      const verb = command?.[1]?.toLowerCase(),
        arg = command?.[3]?.trim() || '';
      if (verb === 'reply' && adminUser) {
        const m = arg.match(/^(\d{1,16})\s+([\s\S]{1,1500})$/);
        ensure(m && (await one(db, 'SELECT id FROM users WHERE id=?', [m[1]])));
        await tg.send(Number(m[1]), 'پاسخ پشتیبانی\n' + esc(m[2]));
        return await send('پیام ارسال شد.');
      }
      if (
        verb === 'admin' ||
        (adminUser &&
          [
            'channel',
            'card',
            'plan',
            'ban',
            'unban',
            'limit',
            'order',
            'approve',
            'reject',
            'pending',
            'stats',
            'user',
            'adddays',
            'subdays',
          ].includes(verb))
      )
        return await admin(c, verb + ' ' + arg);
      if (action.startsWith('a:')) return await admin(c, action.slice(2));
      if (adminUser && !verb && text) {
        const pend = await setting(db, 'ain:' + uid).catch(() => null);
        if (pend) {
          try {
            const p = JSON.parse(pend);
            if (now() - p.at < 600) return await admin(c, 'inputval', text);
          } catch {}
        }
      }
      if (adminUser && !verb && /^\d{5,16}$/.test(text)) return await admin(c, 'user ' + text);
      if (adminUser && !verb && /^@[a-zA-Z]\w{3,31}$/.test(text))
        return await admin(c, 'user ' + text);
      if (verb === 'start') {
        const ref = arg.match(/^ref_(\d{5,16})$/);
        if (
          ref &&
          Number(ref[1]) !== uid &&
          person.joined_at >= now() - 300 &&
          (await referralTerms(db)).enabled
        ) {
          await ensureReferrals(db);
          await db
            .query('INSERT IGNORE INTO referrals(invitee,inviter,created) VALUES(?,?,?)', [
              uid,
              Number(ref[1]),
              now(),
            ])
            .catch(() => {});
          await rewardReferral(c).catch(() => {});
        }
        action =
          arg === 'shop_code'
            ? 'code'
            : arg === 'buy'
              ? 'buy'
              : /^d_[ms]\d+$/.test(arg)
                ? 'view:' + arg.slice(2)
                : 'home';
      }
      else if (verb === 'search' && arg) return await browse(c, 'search', 0, 0, arg.slice(0, 90));
      else if (verb) action = verb;
      else if (text) return await browse(c, 'search', 0, 0, text.slice(0, 90));
      if (msg?.document) {
        const doc = msg.document;
        ensure((doc.file_size || 0) <= 2_000_000, 'حجم فایل علاقه‌مندی‌ها زیاد است.');
        const raw = (await tg.fileBytes(doc.file_id, 2_000_000)).toString('utf8').trim();
        let parsed;
        try {
          parsed = JSON.parse(raw);
        } catch {
          ensure(
            false,
            'این فایل فهرست علاقه‌مندی معتبر نیست. فایل CCloud-favorites.json اپلیکیشن را بفرست.',
          );
        }
        const list = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.favorites)
            ? parsed.favorites
            : null;
        ensure(
          list,
          'این فایل فهرست علاقه‌مندی معتبر نیست. فایل CCloud-favorites.json اپلیکیشن را بفرست.',
        );
        const rows = await catalog.ingest(list);
        ensure(rows.length, 'هیچ عنوان معتبری در فایل پیدا نشد.');
        await ensureUserCols(db);
        const person = await one(db, 'SELECT id,until_at,fav_extra FROM users WHERE id=?', [uid]);
        const capacity = favCapacity(cfg, person);
        let count = (await one(db, 'SELECT COUNT(*) n FROM favorites WHERE uid=?', [uid])).n,
          added = 0,
          full = 0;
        for (const f of rows) {
          const exists = await one(db, 'SELECT film FROM favorites WHERE uid=? AND film=?', [
            uid,
            f.key,
          ]);
          if (exists) continue;
          if (count >= capacity) {
            full++;
            continue;
          }
          const r = await db.query(
            'INSERT IGNORE INTO favorites SELECT ?,film,? FROM catalog WHERE film=?',
            [uid, now(), f.key],
          );
          if (r.affectedRows) {
            added++;
            count++;
          }
        }
        return await send(
          '📥 <b>ورود فهرست انجام شد</b>\n' +
            num(added) +
            ' مورد به علاقه‌مندی‌هایت اضافه شد.' +
            (full
              ? '\n⚠️ ' +
                num(full) +
                ' مورد به خاطر پر بودن ظرفیت اضافه نشد؛ ظرفیت را افزایش بده و دوباره فایل را بفرست.'
              : ''),
          [[b('♥ علاقه‌مندی‌های من', 'favorites')], home],
        );
      }
      const [route, from] = action.split('~');
      const [cmd, x, y, z, w, ord] = route.split(':');
      if (['best', 'top'].includes(cmd)) return await choose(c);
      if (cmd === 'popular') return await choose(c, true);
      if (cmd === 'hot') return await hotList(c, x, Number(y), asPage(z));
      if (['get', 'season', 'ep', 'direct'].includes(cmd)) return await deliver(c, action);
      if (['fav', 'del', 'view'].includes(cmd)) {
        ensure(validKey.test(x));
        if (cmd === 'fav') {
          await ensureUserCols(db);
          const [have, count] = await Promise.all([
            one(db, 'SELECT film FROM favorites WHERE uid=? AND film=?', [uid, x]),
            one(db, 'SELECT COUNT(*) n FROM favorites WHERE uid=?', [uid]),
          ]);
          const capacity = favCapacity(cfg, c.person);
          if (!have && count.n >= capacity) {
            const { price, pack } = await favTerms(db);
            const rows = [[b('♡ علاقه‌مندی‌های من', 'favorites')]];
            if (price > 0) rows.push([b('افزایش ظرفیت علاقه‌مندی', 'favbuy', 'primary')]);
            rows.push(home);
            return await send(
              '<b>♡ ظرفیت علاقه‌مندی‌ها پر شده</b>\n' +
                num(count.n) +
                ' از ' +
                num(capacity) +
                ' علاقه‌مندی داری. برای افزودن عنوان تازه، یکی از علاقه‌مندی‌ها را حذف کن' +
                (price > 0 ? ' یا ظرفیت را افزایش بده.' : '.'),
              rows,
            );
          }
          await db.query('INSERT IGNORE INTO favorites SELECT ?,film,? FROM catalog WHERE film=?', [
            uid,
            now(),
            x,
          ]);
        }
        if (cmd === 'del') await db.query('DELETE FROM favorites WHERE uid=? AND film=?', [uid, x]);
        return await detail(c, x, origin(from), cmd !== 'view');
      }
      if (cmd === 'favbuy' || cmd === 'favcard') {
        await ensureUserCols(db);
        const { price, pack } = await favTerms(db);
        ensure(price > 0, 'افزایش ظرفیت علاقه‌مندی در حال حاضر فعال نیست.');
        const capacity = favCapacity(cfg, c.person);
        if (cmd === 'favbuy') {
          const pay = await payMethods(db);
          const cards = pay.card
            ? await db.query('SELECT id,last4 FROM cards WHERE active=1 ORDER BY id')
            : [];
          const favTon = pay.ton ? Number(await setting(db, 'fav_ton')) || 0 : 0;
          ensure(cards.length || favTon > 0, 'فروش در حال حاضر فعال نیست.');
          const rows = cards.map((card) => [b('💳 کارت •••• ' + card.last4, 'favcard:' + card.id)]);
          if (favTon > 0)
            rows.push([
              b('💎 پرداخت با تون (TON) · ' + tonText(favTon) + ' TON', 'favton', 'primary'),
            ]);
          rows.push([b('♡ علاقه‌مندی‌های من', 'favorites')], home);
          return await send(
            '<b>♡ افزایش ظرفیت علاقه‌مندی‌ها</b>\nظرفیت فعلی: ' +
              num(capacity) +
              ' عنوان\nبا پرداخت <b>' +
              num(price) +
              ' تومان</b>' +
              (favTon > 0 ? ' یا <b>' + tonText(favTon) + ' TON</b>' : '') +
              '، ' +
              num(pack) +
              ' ظرفیت دائمی به حسابت اضافه می‌شود.\nروش پرداخت را انتخاب کن:',
            rows,
          );
        }
        const o = await orderFav(db, cfg, uid, Number(x));
        if (o.kind !== 'fav' || o.status !== 'open')
          return await send(
            '<b>♡ افزایش ظرفیت علاقه‌مندی‌ها</b>\nیک سفارش باز یا در حال بررسی داری؛ اول همان را در صفحهٔ پرداخت کامل کن.',
            [[buyLink(cfg)], [b('♡ علاقه‌مندی‌های من', 'favorites')], home],
          );
        const card = await one(db, 'SELECT * FROM cards WHERE id=?', [o.card_id]);
        const info = readCard(cfg, card);
        return await send(
          '<b>♡ سفارش افزایش ظرفیت</b>\nمبلغ <b>' +
            num(o.amount) +
            ' تومان</b> را به این کارت واریز کن:\n<code>' +
            info.no.match(/.{4}/g).join(' ') +
            '</code>\nبه نام ' +
            esc(info.owner) +
            '\nبعد رسید را هر وقت خواستی در صفحهٔ پرداخت ثبت کن؛ مهلتی ندارد.',
          [
            [link('🧾 ثبت رسید در صفحهٔ پرداخت', cfg.shop, 'primary')],
            [b('♡ علاقه‌مندی‌های من', 'favorites')],
            home,
          ],
        );
      }
      if (cmd === 'favimport')
        return await send(
          '📥 <b>ورود فهرست علاقه‌مندی‌ها</b>\nفایل <code>CCloud-favorites.json</code> را که از اپلیکیشن اندروید سی‌کلاد خروجی گرفته‌ای همین‌جا بفرست تا عنوان‌هایش به علاقه‌مندی‌های ربات اضافه شوند.',
          [[b('♥ علاقه‌مندی‌های من', 'favorites')], home],
        );
      if (cmd === 'favexport') {
        const keys = (
          await db.query('SELECT film FROM favorites WHERE uid=? ORDER BY added DESC LIMIT 300', [
            uid,
          ])
        ).map((r) => r.film);
        ensure(keys.length, 'فهرست علاقه‌مندی‌هایت خالی است.');
        const objects = [];
        for (const key of keys) {
          const f = await catalog.get(key).catch(() => null);
          if (!f) continue;
          const desc = [
            'نام فارسی: ' + f.name,
            f.director ? 'کارگردان: ' + f.director : '',
            f.cast ? 'ستارگان: ' + f.cast : '',
            f.story ? 'داستان: ' + f.story : '',
          ]
            .filter(Boolean)
            .join('\n');
          objects.push({
            id: f.id,
            type: f.serie ? 'serie' : 'movie',
            title: f.title,
            description: desc,
            year: f.year || 0,
            imdb: f.score || 0,
            duration: f.duration || '',
            rating: 0,
            image: f.image || '',
            cover: f.cover || '',
            genres: (f.genres || []).map((t) => ({ id: 0, title: t, image: '' })),
            country: (f.countries || '')
              .split('،')
              .map((t) => t.trim())
              .filter(Boolean)
              .map((t) => ({ id: 0, title: t, image: '' })),
            sources: (f.links || []).map((l) => ({
              id: 0,
              url: l.url,
              quality: l.label,
              type: '',
            })),
          });
        }
        ensure(objects.length, 'داده‌ای برای خروجی پیدا نشد.');
        await tg.document(
          uid,
          'CCloud-favorites.json',
          JSON.stringify(objects),
          '📤 خروجی علاقه‌مندی‌ها (' +
            num(objects.length) +
            ' مورد)\nاین فایل در اپلیکیشن اندروید سی‌کلاد با «ورود فهرست» قابل وارد کردن است.',
          [[b('♥ علاقه‌مندی‌های من', 'favorites')], home],
        );
        return;
      }
      if (cmd === 'favclear')
        return await send('🗑 همهٔ علاقه‌مندی‌ها حذف شوند؟', [
          [b('🗑 بله، پاک کن', 'favclear2', 'danger'), b('نه، برگرد', 'favorites')],
          home,
        ]);
      if (cmd === 'favclear2') {
        await db.query('DELETE FROM favorites WHERE uid=?', [uid]);
        return await send('🗑 همهٔ علاقه‌مندی‌ها پاک شدند.', [
          [b('♥ علاقه‌مندی‌های من', 'favorites')],
          home,
        ]);
      }
      if (cmd === 'histclear')
        return await send('🗑 همهٔ تاریخچهٔ دریافت‌ها حذف شود؟', [
          [b('🗑 بله، پاک کن', 'histclear2', 'danger'), b('نه، برگرد', 'history')],
          home,
        ]);
      if (cmd === 'histclear2') {
        await db.query('DELETE FROM received_titles WHERE uid=?', [uid]);
        await db.query('DELETE FROM downloads WHERE uid=?', [uid]);
        return await send('🗑 تاریخچه پاک شد.', [[b('🕘 دریافت‌ها', 'history')], home]);
      }
      if (['movies', 'series', 'favorites', 'history'].includes(cmd))
        return await browse(c, cmd, 0, asPage(x));
      if (cmd === 'list' && ['movies', 'series', 'best', 'tvbest', 'country'].includes(x))
        return await browse(c, x, asPage(y), asPage(z), '', '', 'all', asPage(w), ord || '');
      if (cmd === 'genres' && ['movies', 'series', 'best', 'tvbest'].includes(x))
        return await genrePicker(c, x, asPage(y), asPage(z), w || 'created');
      if (cmd === 'orders' && ['movies', 'series', 'best', 'tvbest', 'country'].includes(x))
        return await orderPicker(c, x, asPage(y), z || 'created');
      if (cmd === 'countries') return await countryPicker(c, asPage(x));
      if (cmd === 'q') return await browse(c, 'search', 0, asPage(y), '', x, z || 'all');
      if (cmd === 'referral') {
        const terms = await referralTerms(db);
        if (!terms.enabled)
          return await send('🎁 سیستم دعوت از دوستان در حال حاضر غیرفعال است.', [
            [b('👤 حساب من', 'account')],
            home,
          ]);
        await ensureReferrals(db);
        const stats = await one(
          db,
          'SELECT COUNT(*) n, COALESCE(SUM(rewarded),0) done FROM referrals WHERE inviter=?',
          [uid],
        ).catch(() => ({ n: 0, done: 0 }));
        const inviteLink = 'https://t.me/' + me.username + '?start=ref_' + uid;
        const shareText =
          '🎬 سی‌کلاد؛ جدیدترین فیلم‌ها و سریال‌ها با زیرنویس فارسی و لینک دانلود مستقیم رو همین‌جا تو تلگرام ببین!';
        return await send(
          '🎁 <b>دعوت از دوستان</b>\n━━━━━━━━━━━━━━\nلینک دعوتت رو برای دوستات بفرست:\n<code>' +
            inviteLink +
            '</code>\n\n✅ هر دوستی که با لینکت وارد ربات بشه و عضو کانال بشه، <b>' +
            num(terms.joinDays) +
            ' روز اشتراک رایگان</b> می‌گیری.\n\n👥 دعوت‌شده‌ها: ' +
            num(stats.n) +
            ' · تأییدشده: ' +
            num(stats.done),
          [
            [
              link(
                '📤 اشتراک‌گذاری لینک دعوت',
                'https://t.me/share/url?url=' +
                  encodeURIComponent(inviteLink) +
                  '&text=' +
                  encodeURIComponent(shareText),
                'primary',
              ),
            ],
            [{ text: '📋 کپی لینک دعوت', copy_text: { text: inviteLink } }],
            [b('👤 حساب من', 'account')],
            home,
          ],
        );
      }
      if (cmd === 'account') return await account(c);
      if (cmd === 'code') {
        const code = await makeCode(db, cfg, uid);
        return await send(
          '<b>کد یک‌بارمصرف ورود</b>\n<code>' +
            code +
            '</code>\n\nکد را کپی کن و در صفحهٔ خرید یا نسخهٔ وب وارد کن. این کد ۱۰ دقیقه اعتبار دارد و فقط برای خودت است.',
          [
            [{ text: 'کپی کد ورود', copy_text: { text: code }, style: 'primary' }, buyLink(cfg)],
            [b('دریافت کد جدید', 'code'), b('خانه', 'home')],
          ],
        );
      }
      if (
        cmd === 'buy' ||
        cmd === 'tonplans' ||
        cmd === 'tonplan' ||
        cmd === 'favton' ||
        cmd === 'toncheck'
      ) {
        await ensureUserCols(db);
        const wallet = await tonWallet(db);
        const tonPayScreen = async (o) => {
          const label =
            o.kind === 'fav'
              ? '♡ افزایش ظرفیت علاقه‌مندی +' + num(o.days)
              : '⭐ اشتراک ' + num(o.days) + ' روزه';
          const amount = tonText(o.ton_nano);
          const deep = 'ton://transfer/' + wallet + '?amount=' + o.ton_nano + '&text=' + o.id;
          const keeper =
            'https://app.tonkeeper.com/transfer/' +
            wallet +
            '?amount=' +
            o.ton_nano +
            '&text=' +
            o.id;
          return send(
            '<b>💎 پرداخت با تون (TON)</b>\n' +
              label +
              '\n💰 مبلغ: <b>' +
              amount +
              ' TON</b>\n\nبا دکمه پرداخت، مبلغ و متن تراکنش خودکار پر می‌شود. چند رقم آخر مبلغ برای شناسایی خودکار پرداخت توست؛ اگر دستی می‌فرستی، مبلغ را دقیقاً همین مقدار بفرست یا متن (Comment) را کد سفارش بگذار:\n<code>' +
              o.id +
              '</code>\nکیف پول مقصد:\n<code>' +
              wallet +
              '</code>\n⏳ مهلت پرداخت نداری؛ هر وقت پرداخت کردی، تأیید خودکار انجام می‌شود.',
            [
              [link('💎 پرداخت با کیف پول تلگرام', deep, 'primary')],
              [link('پرداخت با Tonkeeper', keeper)],
              [
                { text: '📋 کپی آدرس کیف پول', copy_text: { text: wallet } },
                { text: '📋 کپی مبلغ', copy_text: { text: amount } },
              ],
              [{ text: '📋 کپی متن تراکنش', copy_text: { text: o.id } }],
              [b('✅ پرداخت کردم، بررسی کن', 'toncheck:' + o.id, 'success')],
              home,
            ],
          );
        };
        if (cmd === 'buy') {
          const plans = await db
            .query('SELECT id FROM plans WHERE active=1 AND ton_nano>0 LIMIT 1')
            .catch(() => []);
          const pay = await payMethods(db);
          const rows = [];
          if (pay.card) rows.push([link('💳 کارت‌به‌کارت در سایت پرداخت', cfg.shop, 'success')]);
          if (pay.ton && plans.length)
            rows.push([b('💎 پرداخت با تون (TON)', 'tonplans', 'primary')]);
          if (!rows.length) rows.push([b('⏸ فروش در حال حاضر غیرفعال است', 'buy')]);
          rows.push([b('شرایط اشتراک', 'terms'), support(c)], home);
          const active = cfg.admins.includes(uid)
            ? '\n👑 اشتراک فعال نامحدود داری.'
            : person.until_at > now()
              ? '\n👑 اشتراک فعال داری تا ' +
                dateText(person.until_at, cfg) +
                ' (' +
                num(Math.ceil((person.until_at - now()) / 86400)) +
                ' روز باقی‌مانده). خرید جدید به همین اشتراک اضافه می‌شود.'
              : '';
          return await send(
            '<b>💳 خرید اشتراک سی‌کلاد</b>' + active + '\nروش پرداخت را انتخاب کن:',
            rows,
          );
        }
        if (cmd === 'tonplans') {
          const plans = await db.query(
            'SELECT * FROM plans WHERE active=1 AND ton_nano>0 ORDER BY days',
          );
          ensure(plans.length, 'پرداخت با تون در حال حاضر فعال نیست.');
          return await send(
            '<b>💎 خرید اشتراک با تون (TON)</b>\nطرح را انتخاب کن؛ بعد از پرداخت، اشتراک خودکار فعال می‌شود.',
            [
              ...plans.map((p) => [
                b(
                  '⭐ ' + num(p.days) + ' روز · ' + tonText(p.ton_nano) + ' TON',
                  'tonplan:' + p.id,
                ),
              ]),
              [b('‹ روش پرداخت', 'buy')],
              home,
            ],
          );
        }
        if (cmd === 'toncheck') {
          ensure(/^[0-9a-f]{24}$/.test(x));
          const done = await checkTonPayments(db, cfg, x);
          if (done)
            return await send(
              '✅ <b>پرداخت تأیید شد</b>\nاشتراک یا ظرفیتت فعال شد. پیام تأیید هم برایت ارسال می‌شود.',
              [[b('👤 حساب من', 'account')], home],
            );
          const o = await one(db, 'SELECT * FROM orders WHERE id=? AND uid=?', [x, uid]);
          if (o?.status === 'approved')
            return await send('✅ این پرداخت قبلاً تأیید شده است.', [
              [b('👤 حساب من', 'account')],
              home,
            ]);
          return await send(
            '⏳ هنوز پرداختی برای این سفارش دیده نشد. اگر تازه پرداخت کرده‌ای، یک دقیقه صبر کن و دوباره بررسی کن؛ متن تراکنش باید دقیقاً کد سفارش باشد.',
            [[b('🔄 بررسی دوباره', 'toncheck:' + x, 'primary')], home],
          );
        }
        const o = await orderTon(db, cfg, uid, cmd === 'favton' ? 'fav' : 'sub', Number(x));
        if (o.pay !== 'ton' || o.status !== 'open')
          return await send(
            '<b>💎 پرداخت با تون</b>\nیک سفارش باز یا در حال بررسی داری؛ اول همان را کامل یا لغو کن.',
            [[buyLink(cfg)], home],
          );
        return await tonPayScreen(o);
      }
      if (cmd === 'apps')
        return await send(
          '📱 <b>اپلیکیشن‌های سی‌کلاد</b>\nنسخهٔ دستگاهت رو دانلود کن؛ لینک‌ها همیشه آخرین نسخه رو باز می‌کنن.',
          [
            [
              link(
                '📱 اپلیکیشن اندروید',
                'https://github.com/frank-vpl/CCloud-Android/releases/latest',
                'primary',
              ),
            ],
            [
              link(
                '💻 اپلیکیشن ویندوز، لینوکس و مک',
                'https://github.com/frank-vpl/CCloud-GUI/releases/latest',
              ),
            ],
            home,
          ],
        );
      if (cmd === 'terms')
        return await send(
          '<b>اشتراک سی‌کلاد</b>\n\n' +
            terms +
            (cfg.shop ? '\n\nبرای ورود به سایت، «کد ورود» را بزن و کد را کپی کن.' : ''),
          [...shopRows(cfg), [support(c), b('👤 حساب من', 'account')], [b('⌂ خانه', 'home')]],
        );
      if (cmd === 'support' || cmd === 'paysupport') {
        const help =
          cmd === 'paysupport'
            ? 'برای پیگیری، فقط کد سفارش را همراه توضیحت بفرست.'
            : 'برای گفت‌وگو، دکمهٔ زیر را بزن.';
        return await send('<b>پشتیبانی سی‌کلاد</b>\n' + help + '\nرمز یا اطلاعات بانکی نفرست.', [
          [link('💬 گفت‌وگو با ' + cfg.support, 'https://t.me/' + cfg.support.slice(1), 'primary')],
          home,
        ]);
      }
      if (cmd === 'search')
        return await send(
          '<b>دنبال چی می‌گردی؟</b>\n\nنام فارسی یا انگلیسی فیلم یا سریال را اینجا بفرست.\nبرای جست‌وجو داخل یک گفت‌وگوی دیگر، دکمهٔ زیر را بزن.',
          [
            [{ text: '🔎 جست‌وجو در گفتگو', switch_inline_query: '', style: 'primary' }],
            [b('⭐ برترین‌ها', 'best'), b('🔥 پردانلودها', 'popular')],
            [b('⌂ خانه', 'home')],
          ],
        );
      if (!cfg.admins.includes(uid)) {
        const channels = await db.query("SELECT * FROM channels WHERE state='active'");
        const missing = [];
        for (const ch of channels) {
          const m = await tg
            .call('getChatMember', { chat_id: ch.id, user_id: uid }, 3500)
            .catch(() => null);
          if (
            m &&
            !['creator', 'administrator', 'member'].includes(m.status) &&
            !(m.status === 'restricted' && m.is_member === true)
          )
            missing.push([link('عضویت در ' + ch.title.slice(0, 35), ch.join_url)]);
        }
        if (missing.length)
          return await send(
            '🎬 به سی‌کلاد خوش آمدی! 🍿\n\n🔐 برای استفاده از ربات، ابتدا در کانال ما عضو شو و بعد دکمهٔ بررسی عضویت را بزن.',
            [...missing, [b('✅ بررسی عضویت', 'home', 'primary')]],
          );
        await rewardReferral(c).catch(() => {});
      }
      return await welcome(c);
    } catch (e) {
      if (e instanceof PublicError) {
        if (inlineQuery)
          return tg.call('answerInlineQuery', {
            inline_query_id: inlineQuery.id,
            results: [],
            cache_time: 1,
          });
        return send(
          esc(e.message),
          adminUser ? [[b('‹ مدیریت', 'a:home')], home] : [[support(c)], home],
        );
      }
      throw e;
    }
  };
}
