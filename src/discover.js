/**
 * CCloud Telegram Bot - discover.js
 * Discovery UI: main menu, lists, genres, countries and sorting.
 */

import { ensure, now, open, random, seal } from './config.js';
import { one, popular, setting, localDay, ensureUserCols } from './db.js';
import { favTerms, favCapacity } from './billing.js';
import { button as b, link, esc, num } from './telegram.js';

const title = (x) => '<b>' + esc(x) + '</b>';
const small = (s, n) =>
  Array.from(s).length > n
    ? Array.from(s)
        .slice(0, n - 1)
        .join('') + '…'
    : s;
export const support = (c) => link('💬 پشتیبانی', 'https://t.me/' + c.cfg.support.slice(1));
export const buyLink = (cfg) => link('💳 خرید اشتراک', cfg.shop, 'success');
export const shopRows = (cfg) =>
  cfg.shop ? [[b('💳 خرید اشتراک', 'buy', 'success'), b('🔑 کد ورود', 'code')]] : [];
export const navigation = [b('🔎 جست‌وجو', 'search'), b('⌂ خانه', 'home')];
const selected = (on) => (on ? 'primary' : undefined);
const types = { m: 'فیلم', s: 'سریال', all: 'همه' };
function tabs(keys, choice, go) {
  return keys.map((k) => b((k === choice ? '✓ ' : '') + types[k], go(k), selected(k === choice)));
}
const tabKinds = ['m', 's', 'all'];
const slices = (a, i) => a.slice(i * 8, (i + 1) * 8);
const allowedReturn =
  /^(?:home|list:(?:movies|series|best|tvbest|country):\d{1,3}:\d(?::\d{1,6})?(?::(?:created|year|imdb))?|countries:\d{1,3}|(?:favorites|history):\d{1,3}|q:[0-9a-f]{16}:\d{1,3}:(?:m|s|all)|hot:(?:m|s|all):(?:1|7|30|0):\d{1,4})$/;
const orders = [
  ['created', 'تازه‌ترین'],
  ['year', 'سال ساخت'],
  ['imdb', 'امتیاز'],
];
const orderLabel = (o) => orders.find(([k]) => k === o)?.[1] || 'تازه‌ترین';
const orderSub = (o) =>
  o === 'imdb'
    ? 'به ترتیب امتیاز IMDb'
    : o === 'year'
      ? 'به ترتیب سال ساخت'
      : 'تازه‌ترین عنوان‌های سی‌کلاد';
export const origin = (s) => (allowedReturn.test(s) ? s : 'home');
export const withOrigin = (action, path) => {
  const data = action + '~' + origin(path);
  return Buffer.byteLength(data) <= 64 ? data : action;
};
function move(previous, next) {
  return [previous ? b('‹ قبلی', previous) : null, next ? b('بعدی ›', next) : null].filter(Boolean);
}
export function navPages(rows, index, total, make, size = 8) {
  const n = move(index > 0 && make(index - 1), (index + 1) * size < total && make(index + 1));
  if (n.length) rows.push(n);
}
export async function welcome(c) {
  const { cfg, uid, db, screen } = c;
  const admin = cfg.admins.includes(uid);
  const vip = admin || c.person.until_at > now();
  let avail = admin ? 'مدیر' : 'اشتراک فعال';
  if (!vip) {
    const [limit, uses] = await Promise.all([
      setting(db, 'daily'),
      one(db, 'SELECT COUNT(*) n FROM downloads WHERE uid=? AND day_key=?', [
        uid,
        localDay(cfg.timezone),
      ]),
    ]);
    avail = 'سهمیهٔ امروز  ' + num(Math.max(0, limit - uses.n)) + ' از ' + num(limit) + ' عنوان';
  }
  let text =
    '🎬 <b>به سی‌کلاد خوش آمدی!</b> 🍿\n' +
    '━━━━━━━━━━━━━━\n' +
    'جدیدترین فیلم‌ها و سریال‌ها با زیرنویس فارسی، لینک پخش و دانلود مستقیم و کیفیت‌های مختلف، همین‌جا تو تلگرام.\n\n' +
    '🔎 اسم فیلم یا سریال رو بنویس تا پیداش کنم\n' +
    '🎭 بر اساس ژانر، کشور و امتیاز IMDb انتخاب کن\n' +
    '♡ علاقه‌مندی‌هات رو ذخیره کن و با اپلیکیشن همگام کن\n' +
    '⭐ با اشتراک، محدودیت روزانه برداشته می‌شه\n' +
    '📱 اپلیکیشن اندروید و دسکتاپ هم داریم، از دکمه‌های پایین دانلود کن\n\n' +
    '<b>' +
    avail +
    '</b>';
  if (cfg.source === 'demo') text += '\nنسخهٔ آزمایشی';
  const rows = [
    [b('🎬 فیلم‌ها', 'movies'), b('📺 سریال‌ها', 'series')],
    [b('⭐ برترین‌ها', 'best'), b('🌍 کشورها', 'countries:0')],
    [b('🔥 پردانلودها', 'popular'), b('♡ علاقه‌مندی‌ها', 'favorites')],
    [b('🕘 دریافت‌ها', 'history'), b('🔎 جست‌وجو', 'search')],
    ...shopRows(cfg),
    [b('👤 حساب من', 'account'), support(c)],
  ];
  if (admin) rows.push([b('⚙ مدیریت ربات', 'a:home')]);
  rows.push([b('🎁 دعوت از دوستان', 'referral')]);
  rows.push([b('📱 اپلیکیشن‌ها', 'apps')]);
  return screen(text, rows);
}
export function choose(c, hot = false) {
  return c.send(
    hot
      ? '<b>🔥 پردانلودهای سی‌کلاد</b>\n\nکدام فهرست را می‌خواهی؟\nهر عنوان برای هر حساب در روز یک بار شمرده می‌شود.'
      : '<b>⭐ برترین‌ها</b>\n\nفیلم یا سریال را انتخاب کن تا به ترتیب امتیاز IMDb ببینی.',
    [
      [
        b('🎬 فیلم', hot ? 'hot:m:30:0' : 'list:best:0:0:0:imdb', 'primary'),
        b('📺 سریال', hot ? 'hot:s:30:0' : 'list:tvbest:0:0:0:imdb', 'primary'),
      ],
      [hot ? b('نمایش هر دو', 'hot:all:30:0') : b('🔥 پردانلودها', 'popular')],
      navigation,
    ],
  );
}
export async function hotList(c, kind, days, offset) {
  const hits = await popular(c.db, c.cfg, kind, days, offset);
  const path = (i) => 'hot:' + kind + ':' + days + ':' + i;
  const rows = [
    tabs(tabKinds, kind, (k) => 'hot:' + k + ':' + days + ':0'),
    [
      [1, 'امروز'],
      [7, '۷ روز'],
      [30, '۳۰ روز'],
      [0, 'کل دوره'],
    ].map(([n, label]) => b(label, 'hot:' + kind + ':' + n + ':0', selected(n === days))),
  ];
  let text = '<b>🔥 پردانلودهای سی‌کلاد</b>\n';
  if (hits.length) {
    text += 'تعداد دریافت موفق لینک · هر حساب برای هر عنوان، روزی یک بار';
    hits.slice(0, 8).forEach((f, i) => {
      const rank = offset * 8 + i + 1;
      const label =
        (rank <= 3 ? ['🥇', '🥈', '🥉'][rank - 1] : num(rank) + '٫') +
        ' ' +
        small(f.name, 34) +
        '  ·  ' +
        num(f.total) +
        ' دریافت';
      rows.push([b(label, withOrigin('view:' + f.film_key, path(offset)))]);
    });
  } else {
    text +=
      '\nهنوز دریافتی در این فهرست ثبت نشده. می‌توانی یک بازهٔ دیگر را ببینی یا سراغ برترین‌ها بروی.';
    rows.push([b('⭐ برترین‌ها', 'best')]);
  }
  rows.push(
    move(offset > 0 && path(offset - 1), hits.length > 8 && offset < 9999 && path(offset + 1)),
    navigation,
  );
  return c.send(text, rows);
}
export async function browse(
  c,
  kind,
  page,
  offset,
  term = '',
  sid = '',
  filter = 'all',
  genre = 0,
  order = '',
) {
  const { db, cfg, uid, send, catalog } = c;
  let all,
    make,
    heading,
    sub = '',
    previous,
    next;
  const rows = [];
  const top = ['best', 'tvbest'].includes(kind);
  if (kind === 'favorites' || kind === 'history') {
    const sql =
      kind === 'favorites'
        ? 'SELECT c.film,c.title FROM favorites f JOIN catalog c ON c.film=f.film WHERE f.uid=? ORDER BY f.added DESC LIMIT 300'
        : 'SELECT c.film,c.title FROM received_titles d JOIN catalog c ON c.film=d.film WHERE d.uid=? GROUP BY c.film,c.title ORDER BY MAX(d.received) DESC LIMIT 120';
    all = (await db.query(sql, [uid])).map((x) => ({
      key: x.film,
      name: x.title,
      serie: x.film.startsWith('s'),
    }));
    heading = kind === 'favorites' ? '♥ علاقه‌مندی‌ها' : '🕘 دریافت‌های من';
    sub =
      kind === 'favorites'
        ? 'از صفحهٔ هر عنوان می‌توانی آن را ذخیره کنی.'
        : 'عنوان‌هایی که در ۷ روز گذشته لینکشان را گرفتی';
    if (kind === 'favorites') {
      await ensureUserCols(db);
      const [person, { price, pack }] = await Promise.all([
        one(db, 'SELECT id,until_at,fav_extra FROM users WHERE id=?', [uid]).catch(() => null),
        favTerms(db),
      ]);
      if (person) {
        const capacity = favCapacity(cfg, person);
        sub =
          num(all.length) + ' از ' + (capacity === Infinity ? '∞' : num(capacity)) + ' علاقه‌مندی';
        if (price > 0 && capacity !== Infinity)
          rows.push([b('افزایش ظرفیت علاقه‌مندی', 'favbuy', 'primary')]);
      }
      rows.push([b('📥 ورود فهرست', 'favimport'), b('📤 خروجی فهرست', 'favexport')]);
      if (all.length) rows.push([b('🗑 پاک کردن همه', 'favclear')]);
    }
    if (kind === 'history' && all.length) rows.push([b('🗑 پاک کردن تاریخچه', 'histclear')]);
    make = (i) => kind + ':' + i;
  } else if (kind === 'search') {
    ensure(tabKinds.includes(filter));
    if (sid) {
      const r = await one(db, 'SELECT term FROM searches WHERE id=? AND uid=? AND expires>?', [
        sid,
        uid,
        now(),
      ]);
      ensure(r, 'مهلت جست‌وجو تمام شده. دوباره نام فیلم را بفرست.');
      term = open(cfg.key, 'search:' + sid, r.term).toString();
    }
    const results = await catalog.list('search', term);
    if (!sid && results.length) {
      sid = random(8);
      await db.query('INSERT INTO searches VALUES(?,?,?,?)', [
        sid,
        uid,
        seal(cfg.key, 'search:' + sid, term),
        now() + 1800,
      ]);
    }
    all = results.filter((f) => filter === 'all' || f.key[0] === filter);
    if (results.length) rows.push(tabs(['all', 'm', 's'], filter, (k) => 'q:' + sid + ':0:' + k));
    heading = 'جست‌وجو برای «' + small(term, 45) + '»';
    sub = all.length
      ? num(all.length) + ' نتیجه'
      : 'نتیجه‌ای پیدا نشد. عنوان کوتاه‌تر یا نام اصلی را امتحان کن.';
    make = (i) => 'q:' + sid + ':' + i + ':' + filter;
  } else if (kind === 'country') {
    if (!orders.some(([k]) => k === order)) order = 'created';
    const [list, countries] = await Promise.all([
      catalog.list('poster', order, page, genre),
      catalog.countries().catch(() => []),
    ]);
    const countryTitle = countries.find((g) => g.id === genre)?.title || 'کشور';
    all = [...list];
    if (order === 'imdb') all.sort((a, b) => b.score - a.score);
    heading = '🌍 ' + countryTitle;
    sub = orderSub(order);
    rows.push([
      b('🌍 همهٔ کشورها', 'countries:0'),
      b('⇅ ' + orderLabel(order), 'orders:country:' + genre + ':' + order),
    ]);
    make = (i) => 'list:country:' + page + ':' + i + ':' + genre + ':' + order;
    if (offset === 0 && page > 0)
      previous = 'list:country:' + (page - 1) + ':9:' + genre + ':' + order;
    if (offset === 9) offset = Math.max(0, Math.ceil(all.length / 8) - 1);
    if ((offset + 1) * 8 >= all.length && page < 999 && list.length)
      next = 'list:country:' + (page + 1) + ':0:' + genre + ':' + order;
  } else {
    const series = ['series', 'tvbest'].includes(kind),
      type = series ? 'serie' : 'movie';
    if (!orders.some(([k]) => k === order)) order = top ? 'imdb' : 'created';
    const [list, genres] = await Promise.all([
      catalog.list(type, order, page, genre),
      genre ? catalog.genres().catch(() => []) : Promise.resolve([]),
    ]);
    const genreTitle = genres.find((g) => g.id === genre)?.title;
    all = list.filter((f) => f.serie === series);
    if (order === 'imdb') all.sort((a, b) => b.score - a.score);
    heading = top
      ? series
        ? '⭐ برترین سریال‌ها'
        : '⭐ برترین فیلم‌ها'
      : series
        ? '📺 سریال‌های تازه'
        : '🎬 فیلم‌های تازه';
    sub = orderSub(order) + (genreTitle ? ' · ' + genreTitle : '');
    rows.push(
      tabs(
        ['m', 's'],
        series ? 's' : 'm',
        (k) =>
          'list:' +
          (top ? (k === 's' ? 'tvbest' : 'best') : k === 's' ? 'series' : 'movies') +
          ':0:0:' +
          genre +
          ':' +
          order,
      ),
    );
    rows.push([
      b(
        '🎭 ' + (genreTitle || 'همهٔ ژانرها'),
        'genres:' + kind + ':' + genre + ':0:' + order,
        genre ? 'primary' : undefined,
      ),
      b('⇅ ' + orderLabel(order), 'orders:' + kind + ':' + genre + ':' + order),
    ]);
    make = (i) => 'list:' + kind + ':' + page + ':' + i + ':' + genre + ':' + order;
    if (offset === 0 && page > 0)
      previous = 'list:' + kind + ':' + (page - 1) + ':9:' + genre + ':' + order;
    if (offset === 9) offset = Math.max(0, Math.ceil(all.length / 8) - 1);
    if ((offset + 1) * 8 >= all.length && page < 999 && list.length)
      next = 'list:' + kind + ':' + (page + 1) + ':0:' + genre + ':' + order;
  }
  slices(all, offset).forEach((f, i) => {
    const prefix =
      top || order === 'imdb' ? '⭐ ' + (f.score ? num(f.score) : '—') : f.serie ? '📺' : '🎬';
    const trailing = f.year ? '  ·  ' + num(f.year).replaceAll('٬', '') : '';
    rows.push([
      b(prefix + '  ' + small(f.name, 36) + trailing, withOrigin('view:' + f.key, make(offset))),
    ]);
  });
  const nav = move(
    offset > 0 ? make(offset - 1) : previous,
    (offset + 1) * 8 < all.length ? make(offset + 1) : next,
  );
  if (nav.length) rows.push(nav);
  if (!all.length && kind !== 'search') {
    sub =
      kind === 'favorites'
        ? 'برای ذخیره، کنار عنوان دلخواهت روی «ذخیره» بزن.'
        : kind === 'history'
          ? 'دریافت‌های اخیرت اینجا ظاهر می‌شوند.'
          : 'به انتهای این فهرست رسیدی.';
    rows.push([b('تازه‌ها', 'movies'), b('برترین‌ها', 'best')]);
  }
  const pos =
    all.length > 8 ? '   ·   ' + num(offset + 1) + ' از ' + num(Math.ceil(all.length / 8)) : '';
  rows.push(navigation);
  return send(title(heading) + '\n' + esc(sub) + pos, rows);
}

export async function genrePicker(c, kind, genre, page, order = 'created') {
  const series = ['series', 'tvbest'].includes(kind),
    top = ['best', 'tvbest'].includes(kind);
  const heading = top
    ? series
      ? '⭐ برترین سریال‌ها'
      : '⭐ برترین فیلم‌ها'
    : series
      ? '📺 سریال‌های تازه'
      : '🎬 فیلم‌های تازه';
  let genres = [];
  try {
    genres = await c.catalog.genres();
  } catch {}
  const items = [{ id: 0, title: 'همهٔ ژانرها' }, ...genres];
  const per = 12,
    pages = Math.max(1, Math.ceil(items.length / per));
  page = Math.min(Math.max(0, page), pages - 1);
  const rows = [];
  const slice = items.slice(page * per, (page + 1) * per);
  for (let i = 0; i < slice.length; i += 2)
    rows.push(
      slice
        .slice(i, i + 2)
        .map((g) =>
          b(
            (g.id === genre ? '✓ ' : '') + g.title,
            'list:' + kind + ':0:0:' + g.id + ':' + order,
            selected(g.id === genre),
          ),
        ),
    );
  const nav = move(
    page > 0 && 'genres:' + kind + ':' + genre + ':' + (page - 1) + ':' + order,
    page < pages - 1 && 'genres:' + kind + ':' + genre + ':' + (page + 1) + ':' + order,
  );
  if (nav.length) rows.push(nav);
  rows.push([b('‹ بازگشت', 'list:' + kind + ':0:0:' + genre + ':' + order)], navigation);
  const sub = genres.length
    ? 'دسته‌بندی را انتخاب کن'
    : 'ژانرها دریافت نشدند؛ کمی بعد دوباره امتحان کن.';
  return c.send(title(heading + ' · ژانر') + '\n' + sub, rows);
}

export async function orderPicker(c, kind, genre, order) {
  const series = ['series', 'tvbest'].includes(kind),
    top = ['best', 'tvbest'].includes(kind);
  let heading = top
    ? series
      ? '⭐ برترین سریال‌ها'
      : '⭐ برترین فیلم‌ها'
    : series
      ? '📺 سریال‌های تازه'
      : '🎬 فیلم‌های تازه';
  if (kind === 'country') {
    const countries = await c.catalog.countries().catch(() => []);
    heading = '🌍 ' + (countries.find((g) => g.id === genre)?.title || 'کشور');
  }
  const rows = orders.map(([k, label]) => [
    b(
      (k === order ? '✓ ' : '') + label,
      'list:' + kind + ':0:0:' + genre + ':' + k,
      selected(k === order),
    ),
  ]);
  rows.push([b('‹ بازگشت', 'list:' + kind + ':0:0:' + genre + ':' + order)], navigation);
  return c.send(title(heading + ' · مرتب‌سازی') + '\nترتیب نمایش را انتخاب کن', rows);
}

export async function countryPicker(c, page) {
  let countries = [];
  try {
    countries = await c.catalog.countries();
  } catch {}
  const per = 12,
    pages = Math.max(1, Math.ceil(countries.length / per));
  page = Math.min(Math.max(0, page), pages - 1);
  const rows = [];
  const slice = countries.slice(page * per, (page + 1) * per);
  for (let i = 0; i < slice.length; i += 2)
    rows.push(
      slice.slice(i, i + 2).map((g) => b(g.title, 'list:country:0:0:' + g.id + ':created')),
    );
  const nav = move(
    page > 0 && 'countries:' + (page - 1),
    page < pages - 1 && 'countries:' + (page + 1),
  );
  if (nav.length) rows.push(nav);
  rows.push(navigation);
  const sub = countries.length
    ? 'کشور را انتخاب کن'
    : 'کشورها دریافت نشدند؛ کمی بعد دوباره امتحان کن.';
  const pos = countries.length > per ? '   ·   ' + num(page + 1) + ' از ' + num(pages) : '';
  return c.send(title('🌍 کشورها') + '\n' + sub + pos, rows);
}
