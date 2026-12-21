/**
 * CCloud Telegram Bot - catalog.js
 * Movie & series catalog client with caching and favorites import support.
 */

import { isIP } from 'node:net';
import { now, open, seal, hash, ensure, PublicError, report } from './config.js';
import { one } from './db.js';

// Mirrors the public CCloud Android client. A private key never goes to a mirror.
const primary = 'https://server-hi-speed-iran.info/api';
const mirrors = ['https://hostinnegar.com/api', 'https://windowsdiba.info/api'];
const publicClient = '4F5A9C3D9A86FA54EACEDDD635185';
const arr = (x) => (Array.isArray(x) ? x.filter((o) => o && typeof o === 'object') : []);
const clean = (v, n = 100) =>
  String(v ?? '')
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/(?:https?:\/\/|www\.)\S+/gi, '')
    .trim()
    .slice(0, n);
export const ink = (s) => Boolean(s?.replace(/[\s\p{Cf}\p{Cc}]/gu, ''));
export function visibleTitle(v) {
  if (typeof v !== 'string' || !ink(v)) return false;
  const letters = [...v].filter((c) => /\p{L}/u.test(c));
  return (
    letters.some((c) => /\p{Script=Latin}/u.test(c)) ||
    !letters.some((c) => /\p{Script=Arabic}/u.test(c))
  );
}
export function media(u, hosts = []) {
  if (typeof u !== 'string' || u.length > 1800 || /[\u0000-\u001f]/.test(u)) return '';
  try {
    const x = new URL(u),
      h = x.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (
      !['https:', 'http:'].includes(x.protocol) ||
      x.username ||
      x.password ||
      !h.includes('.') ||
      /(^|\.)(localhost|local|internal)$/.test(h) ||
      isIP(h) === 6 ||
      (isIP(h) === 4 &&
        /^(0|10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(
          h,
        ))
    )
      return '';
    if (hosts.length && !hosts.some((d) => h === d || h.endsWith('.' + d))) return '';
    return x.href.length <= 1800 ? x.href : '';
  } catch {
    return '';
  }
}
export function sources(o, hosts = []) {
  const found = new Map();
  for (const s of arr(o?.sources)) {
    const url = media(s.url, hosts);
    if (!url) continue;
    const label = clean(s.quality, 48),
      type = clean(s.type, 12).toUpperCase();
    const trailer = /(تیزر|تريلر|تریلر|\btrailer\b|\bteaser\b)/iu.test(label + ' ' + type);
    const stream = /^(M3U8|HLS|DASH|MPD)$/.test(type) || /\.(mpd|m3u8)(?:[?#]|$)/i.test(url);
    if (!found.has(url) || !trailer)
      found.set(url, {
        url,
        label: [label || 'خودکار', type].filter(Boolean).join(' · '),
        trailer,
        stream,
      });
  }
  return [...found.values()].slice(0, 200);
}
function field(text, keys) {
  for (const line of String(text || '').split(/\r?\n/)) {
    const n = line.search(/[:：]/);
    if (n < 0 || !keys.some((k) => line.slice(0, n).trim().startsWith(k))) continue;
    const value = line.slice(n + 1).trim();
    if (ink(value)) return value;
  }
  return '';
}
function details(text) {
  let fa = '',
    on = false,
    story = [],
    fallback = '';
  for (const line of String(text || '')
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean)) {
    const m = line.match(/^([^:：]*)[:：]\s*(.*)/u);
    if (m && /^(نام|عنوان)\s+(فارسی|پارسی)/.test(m[1]) && ink(m[2]) && !fa) fa = clean(m[2], 100);
    if (/^(خلاصه|داستان فیلم|داستان سریال|درباره فیلم|Synopsis)/i.test(line)) {
      on = true;
      if (m) story.push(m[2]);
      else if (line.length > 24) story.push(line);
    } else if (
      on &&
      (/^(زیرنویس|دوبله|برای تماش|وضعیت|دانلود|نام فارسی|کارگردان|سازنده|ستارگان|بازیگران|محصول|ژانر|امتیاز|سال ساخت|مدت)/.test(
        line,
      ) ||
        (m && m[1].length < 19 && !/[.!؟…]$/.test(m[2].trim()) && m[2].trim().length < 40))
    )
      on = false;
    else if (on) story.push(line);
    else if (!m && !fallback) fallback = line;
  }
  return {
    fa,
    story: clean(story.join(' ') || fallback, 2500),
    director: clean(field(text, ['کارگردان', 'سازنده']), 100),
    cast: clean(field(text, ['ستارگان', 'بازیگران']), 500),
  };
}
export function films(rows, hint = '', hosts = []) {
  const result = new Map();
  for (const o of arr(rows)) {
    const id = Number(o.id),
      type = o.type || hint;
    if (
      !Number.isSafeInteger(id) ||
      id < 1 ||
      !['movie', 'serie', 'series'].includes(type) ||
      !visibleTitle(o.title)
    )
      continue;
    const serie = type !== 'movie',
      key = (serie ? 's' : 'm') + id,
      title = clean(o.title, 110);
    if (result.has(key) || !ink(title)) continue;
    const { fa, story, director, cast } = details(o.description);
    const countries = arr(o.country || o.countries)
      .map((g) => clean(g.title, 40))
      .filter(ink)
      .slice(0, 6)
      .join('، ');
    const score = Number(o.imdb);
    const genres = arr(o.genres)
      .slice(0, 4)
      .map((g) => clean(g.title, 25))
      .filter(ink);
    const duration =
      o.duration && o.duration !== 'N/A' ? clean(o.duration, 20).replace(/min/i, 'دقیقه') : '';
    const facts = [
      serie ? 'سریال' : 'فیلم',
      Number(o.year) > 0 ? clean(o.year, 5) : '',
      score > 0 && score <= 10 ? 'IMDb ' + score.toFixed(1) : '',
      duration,
      ...genres.slice(0, 3),
    ]
      .filter(Boolean)
      .join(' • ');
    result.set(key, {
      key,
      id,
      serie,
      title,
      name: ink(fa) ? fa : title,
      story,
      description: String(o.description || '')
        .replace(/[\u202a-\u202e\u2066-\u2069]/gu, '')
        .replace(/(?:https?:\/\/|www\.)\S+/gi, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, 4000),
      director,
      cast,
      countries: clean(countries, 80),
      genres,
      duration,
      facts,
      score: score > 0 && score <= 10 ? score : 0,
      year: Number(o.year) || 0,
      cover: media(o.cover),
      image: media(o.image),
      links: sources(o, hosts),
    });
  }
  return [...result.values()];
}
export function seasons(rows, hosts = []) {
  return arr(rows)
    .map((s, i) => ({
      name: clean(s.title, 40) || 'فصل ' + (i + 1),
      episodes: arr(s.episodes).map((e, j) => ({
        name: clean(e.title, 55) || 'قسمت ' + (j + 1),
        links: sources(e, hosts),
      })),
    }))
    .filter((s) => s.episodes.length);
}
const hiddenCountries = new Set([
  '',
  'iran',
  'ایران',
  'ایراناسلامی',
  'جمهوریاسلامیایران',
  'islamicrepublicofiran',
  'iran,islamicrepublicof',
  'iran(islamicrepublicof)',
]);
export function visibleCountry(s) {
  const t = String(s)
    .toLowerCase()
    .replace(/[\s\u200c\u200f\u200e\u0640\u0650\u064e]/g, '')
    .replaceAll('ي', 'ی');
  return !hiddenCountries.has(t);
}
export function route(kind, query, page, key, genre = 0) {
  const end = encodeURIComponent(key) + '/';
  if (kind === 'genre') return 'genre/all/' + end;
  if (kind === 'country') return 'country/all/' + end;
  if (kind === 'poster') {
    ensure(
      /^(created|imdb|year)$/.test(query) &&
        Number.isInteger(page) &&
        page >= 0 &&
        page < 1000 &&
        Number.isInteger(genre) &&
        genre > 0 &&
        genre < 100000,
    );
    return 'poster/by/filtres/0/' + genre + '/' + query + '/' + page + '/' + end;
  }
  if (kind === 'search') {
    const term = String(query).trim().slice(0, 90);
    ensure(
      ink(term) && !/^\.{1,2}$/.test(term) && !/[\/\\\x00-\x1f]/.test(term),
      'نام فیلم را ساده‌تر بنویس.',
    );
    return 'search/' + encodeURIComponent(term) + '/' + end;
  }
  if (kind === 'season') {
    ensure(/^[1-9]\d{0,15}$/.test(String(query)));
    return 'season/by/serie/' + query + '/' + end;
  }
  ensure(
    ['movie', 'serie'].includes(kind) &&
      /^(created|imdb|year)$/.test(query) &&
      Number.isInteger(page) &&
      page >= 0 &&
      page < 1000 &&
      Number.isInteger(genre) &&
      genre >= 0 &&
      genre < 100000,
  );
  return kind + '/by/filtres/' + genre + '/' + query + '/' + page + '/' + end;
}
async function request(url, timeout) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'CCloud/2.2.8', accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok || Number(res.headers.get('content-length')) > 16_000_000) {
    await res.body?.cancel();
    throw Error('catalog');
  }
  const chunks = [];
  let n = 0;
  for await (const b of res.body) {
    n += b.length;
    if (n > 16_000_000) throw Error('size');
    chunks.push(b);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export class Catalog {
  pending = new Map();
  cache = new Map();
  constructor(db, cfg, read = request) {
    this.db = db;
    this.cfg = cfg;
    this.read = read;
  }
  async list(kind, query = 'created', page = 0, genre = 0) {
    const { cfg } = this;
    const path = route(kind, query, page, cfg.client || publicClient, genre);
    const hit = this.cache.get(path);
    if (hit?.until > now()) return hit.rows;
    if (this.pending.has(path)) return this.pending.get(path);
    const job = this.shared(path, kind, query, page).finally(() => this.pending.delete(path));
    this.pending.set(path, job);
    return job;
  }
  async shared(path, kind, query, page) {
    const c = this.cfg;
    const digest = hash(
      c.key,
      JSON.stringify(['pages-v2', c.source, c.url, c.hosts, c.mirrors, path]),
    );
    const shared = typeof this.db?.query === 'function';
    const remember = (rows, until) => {
      if (this.cache.size >= 64) this.cache.delete(this.cache.keys().next().value);
      this.cache.set(path, { rows, until });
      return rows;
    };
    if (shared) {
      const entry = await one(
        this.db,
        'SELECT payload,expires FROM page_cache WHERE digest=? AND expires>?',
        [digest, now()],
      );
      if (entry) {
        try {
          return remember(JSON.parse(open(c.key, 'page:' + digest, entry.payload)), entry.expires);
        } catch (e) {
          report('cache-read', e);
        }
      }
    }
    const rows = await this.load(path, kind, query, page);
    if (!['season', 'genre', 'country'].includes(kind)) await this.save(rows);
    const until =
      now() +
      (rows.length
        ? ['genre', 'country'].includes(kind)
          ? 3600
          : kind === 'search'
            ? 45
            : 150
        : 12);
    const contents = JSON.stringify(rows);
    if (Buffer.byteLength(contents) > 520000) return rows;
    if (shared)
      await this.db
        .query(
          'INSERT INTO page_cache(digest,expires,payload) VALUES(?,?,?) ON DUPLICATE KEY UPDATE expires=VALUES(expires),payload=VALUES(payload)',
          [digest, until, seal(c.key, 'page:' + digest, contents)],
        )
        .catch((e) => report('cache-write', e));
    return remember(rows, until);
  }
  async load(path, kind, q, page) {
    const c = this.cfg;
    if (c.source === 'demo') return demo(kind, q, page);
    const roots = c.url ? [c.url] : [primary, ...(!c.client && c.mirrors ? mirrors : [])];
    for (const root of roots) {
      try {
        const data = await this.read(root + '/' + path, kind === 'search' ? 2100 : 5000);
        const a = kind === 'search' ? data.posters : data;
        if (!Array.isArray(a) || (a.length && !arr(a).length)) continue;
        if (kind === 'season') return seasons(a, c.hosts);
        if (kind === 'genre' || kind === 'country') {
          const seen = new Map();
          for (const o of arr(a)) {
            const id = Number(o.id),
              title = clean(o.title, 40);
            if (
              Number.isSafeInteger(id) &&
              id > 0 &&
              ink(title) &&
              !seen.has(id) &&
              (kind !== 'country' || visibleCountry(title))
            )
              seen.set(id, { id, title });
          }
          return [...seen.values()]
            .sort((x, y) => x.title.localeCompare(y.title, 'fa'))
            .slice(0, 300);
        }
        return films(a, ['search', 'poster'].includes(kind) ? '' : kind, c.hosts).slice(0, 300);
      } catch {
        /* Continue only with configured public mirrors. */
      }
    }
    throw new PublicError('ارتباط با فهرست برقرار نشد. کمی بعد دوباره امتحان کن.');
  }
  async save(rows) {
    if (!rows.length) return;
    const values = [...rows]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((f) => [f.key, f.name, seal(this.cfg.key, 'film:' + f.key, JSON.stringify(f)), now()]);
    for (let i = 0; i < values.length; i += 20)
      await this.db.batch(
        'INSERT INTO catalog(film,title,body,updated) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE title=VALUES(title), body=VALUES(body), updated=VALUES(updated)',
        values.slice(i, i + 20),
      );
  }
  async genres() {
    return this.list('genre', '', 0);
  }
  async countries() {
    return this.list('country', '', 0);
  }
  async ingest(objects) {
    const rows = [...films(Array.isArray(objects) ? objects.slice(0, 500) : []).values()];
    if (rows.length) await this.save(rows);
    return rows;
  }
  async refresh(key) {
    // Re-fetch a title from upstream and save the fresh copy (links, story,
    // cast, poster) whenever someone downloads or plays it.
    try {
      const r = await one(this.db, 'SELECT title,updated FROM catalog WHERE film=?', [key]);
      if (!r) return;
      await this.list('search', r.title);
    } catch {
      /* keep the stored copy */
    }
  }
  async get(key, refresh = false) {
    ensure(/^[ms][1-9]\d{0,15}$/.test(key));
    const r = await one(this.db, 'SELECT body,updated FROM catalog WHERE film=?', [key]);
    ensure(r, 'این عنوان قدیمی شده. دوباره جست‌وجو کن.');
    const f = JSON.parse(open(this.cfg.key, 'film:' + key, r.body));
    if (
      refresh &&
      (r.updated < now() - 1800 ||
        (!f.director && !f.cast) ||
        !f.story ||
        !f.description ||
        f.story.length >= 400 ||
        (!f.serie && !f.links.some((l) => !l.trailer)))
    ) {
      const fresh = (await this.list('search', f.title)).find((x) => x.key === key);
      if (fresh) return fresh;
      ensure(
        r.updated >= now() - 86400,
        'لینک این عنوان نیاز به تازه‌سازی دارد. دوباره جست‌وجو کن.',
      );
    }
    return f;
  }
}
function demo(kind, q, page) {
  if (kind === 'genre')
    return [
      { id: 2, title: 'اکشن' },
      { id: 10, title: 'درام' },
      { id: 13, title: 'کمدی' },
    ];
  if (kind === 'country')
    return [
      { id: 5, title: 'آمریکا' },
      { id: 9, title: 'کره جنوبی' },
      { id: 12, title: 'ترکیه' },
    ];
  const clip = {
    quality: 'تیزر',
    type: 'MP4',
    url: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
  };
  const main = {
    quality: 'نمونهٔ آزمایشی',
    type: 'MP4',
    url: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
  };
  if (kind === 'season') return seasons([{ episodes: [{ sources: [main] }, { sources: [main] }] }]);
  if (page > 0) return [];
  const data = ['باران', 'دریا', 'سفر', 'کویر', 'صبح', 'شب'].map((name, i) => ({
    title: 'Demo ' + (i + 1),
    description: 'نام فارسی: ' + name + '\nخلاصه: نمونهٔ آزمایشی برای بررسی ربات',
    id: i + 1,
    type: i === 5 ? 'serie' : 'movie',
    sources: i === 5 ? [clip] : [clip, main],
  }));
  return films(
    data.filter((o) =>
      kind === 'search'
        ? (o.title + o.description).toLowerCase().includes(q.toLowerCase())
        : kind === 'poster'
          ? true
          : o.type === kind,
    ),
  );
}
