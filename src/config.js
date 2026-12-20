/**
 * CCloud Telegram Bot - config.js
 * Environment configuration and AES-256-GCM data encryption.
 */

import { readFileSync } from 'node:fs';
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

export const now = () => Math.floor(Date.now() / 1000);
export const random = (n = 12) => randomBytes(n).toString('hex');
export const hash = (key, str) => createHmac('sha256', key).update(str).digest('hex');
export function equal(a, b) {
  const x = Buffer.from(a || ''),
    y = Buffer.from(b || '');
  return Boolean(x.length && x.length === y.length && timingSafeEqual(x, y));
}
export function seal(key, purpose, value) {
  const iv = randomBytes(12),
    enc = createCipheriv('aes-256-gcm', key, iv);
  enc.setAAD(Buffer.from(purpose));
  const body = Buffer.concat([enc.update(value), enc.final()]);
  return Buffer.concat([iv, enc.getAuthTag(), body]);
}
export function open(key, purpose, b) {
  const dec = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  dec.setAAD(Buffer.from(purpose));
  dec.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([dec.update(b.subarray(28)), dec.final()]);
}
export class PublicError extends Error {}
export function ensure(ok, msg = 'این درخواست معتبر نیست یا منقضی شده است.') {
  if (!ok) throw new PublicError(msg);
}
export function report(what, e) {
  // Avoid printing request bodies, SQL parameters, signed URLs or bot tokens.
  console.error(
    JSON.stringify({
      event: what,
      code: String(e?.code || e?.name || 'error').slice(0, 60),
      time: now(),
    }),
  );
}
export function dbConfig(e = process.env) {
  if (!/^[a-zA-Z0-9_]{1,60}$/.test(e.DB_NAME || '') || !e.DB_USER)
    throw Error('DB_NAME و DB_USER الزامی‌اند');
  return {
    socketPath: e.DB_SOCKET || undefined,
    host: e.DB_HOST || '127.0.0.1',
    port: Number(e.DB_PORT || 3306),
    user: e.DB_USER,
    password: e.DB_PASSWORD || '',
    database: e.DB_NAME,
    connectionLimit: Number(e.DB_POOL || 12),
    bigIntAsNumber: true,
    insertIdAsNumber: true,
    checkNumberRange: true,
    timezone: 'Z',
    charset: 'utf8mb4',
    connectTimeout: 5000,
    acquireTimeout: 8000,
    queryTimeout: 10000,
    multipleStatements: false,
    ssl: e.DB_TLS === 'true' ? { rejectUnauthorized: true } : undefined,
  };
}
function https(s, origin = false) {
  if (!s) return '';
  const u = new URL(s);
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    (origin && u.pathname !== '/')
  )
    throw Error('نشانی باید HTTPS معتبر باشد');
  return u.href.replace(/\/+$/, '');
}
export function config(e = process.env) {
  const num = (k, d, min, max) => {
    const x = Number(e[k] || d);
    if (!Number.isSafeInteger(x) || x < min || x > max) throw Error(k);
    return x;
  };
  const yes = (k, d = true) => {
    if (!e[k]) return d;
    if (!['true', 'false'].includes(e[k])) throw Error(k);
    return e[k] === 'true';
  };
  const token =
      e.BOT_TOKEN ||
      (e.CREDENTIALS_DIRECTORY
        ? readFileSync(e.CREDENTIALS_DIRECTORY + '/telegram', 'utf8').trim()
        : ''),
    admins = [...new Set((e.ADMIN_IDS || '').split(',').map(Number))];
  if (!/^\d{5,16}:[a-zA-Z0-9_-]{20,}$/.test(token)) throw Error('BOT_TOKEN');
  if (!admins.every((x) => Number.isSafeInteger(x) && x > 0)) throw Error('ADMIN_IDS');
  if (!/^[0-9a-f]{64}$/i.test(e.DATA_KEY || '')) throw Error('DATA_KEY');
  const support = !e.SUPPORT || e.SUPPORT === 'internal' ? '@h3dev' : e.SUPPORT;
  if (!/^@[A-Za-z0-9_]{5,32}$/.test(support) || support === '@YourSupport') throw Error('SUPPORT');
  const mode = e.MODE || 'polling',
    hook = https(e.WEBHOOK_ORIGIN, true),
    secret = e.WEBHOOK_SECRET || '';
  if (
    !['polling', 'webhook'].includes(mode) ||
    (mode === 'webhook' &&
      (!hook || !/^[a-zA-Z0-9_-]{32,128}$/.test(secret) || secret === e.DATA_KEY))
  )
    throw Error('MODE / WEBHOOK_SECRET / WEBHOOK_ORIGIN');
  const source = e.CATALOG_MODE || 'ccloud',
    url = https(e.CATALOG_URL);
  if (!['ccloud', 'demo'].includes(source) || (url && !e.CATALOG_KEY))
    throw Error('CATALOG_MODE / CATALOG_KEY');
  const timezone = e.TIMEZONE || 'Asia/Tehran';
  new Intl.DateTimeFormat('en', { timeZone: timezone });
  return {
    token,
    admins,
    expected: e.EXPECTED_BOT || '',
    key: Buffer.from(e.DATA_KEY, 'hex'),
    support,
    bind: e.BIND || '127.0.0.1',
    port: num('PORT', 8080, 1, 65535),
    mode,
    hook,
    secret,
    shop: https(e.SHOP_ORIGIN, true),
    db: dbConfig(e),
    migrate: yes('AUTO_MIGRATE'),
    timezone,
    source,
    url,
    client: e.CATALOG_KEY || '',
    mirrors: yes('CATALOG_MIRRORS'),
    hosts: (e.MEDIA_HOSTS || '')
      .toLowerCase()
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
    daily: num('DAILY_LIMIT', 3, 1, 100),
    requireChannel: yes('REQUIRE_CHANNEL'),
    orderMinutes: num('ORDER_MINUTES', 45, 5, 1440),
    remind: num('REMIND_MINUTES', 120, 5, 1440),
    retention: num('RECEIPT_RETENTION_DAYS', 14, 1, 90),
    interval: num('CRON_SECONDS', 60, 15, 600),
  };
}
