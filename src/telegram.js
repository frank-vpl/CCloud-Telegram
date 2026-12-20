/**
 * CCloud Telegram Bot - telegram.js
 * Minimal Telegram Bot API client.
 */

import { setTimeout as sleep } from 'node:timers/promises';
import { receiptType } from './billing.js';
import { ensure } from './config.js';
export const allowed = ['message', 'callback_query', 'inline_query'];
export const button = (text, callback_data, style) => ({
  text,
  callback_data,
  ...(style ? { style } : {}),
});
export const link = (text, url, style) => ({ text, url, ...(style ? { style } : {}) });
export const keyboard = (rows) => ({ inline_keyboard: rows.filter((r) => r?.length) });
export const esc = (x) =>
  String(x ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
export const num = (n) => Number(n).toLocaleString('fa-IR');
export const dateText = (t, cfg) =>
  new Intl.DateTimeFormat('fa-IR', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: cfg.timezone,
  }).format(t * 1000);
export const bodyText = (f) => {
  const lines = [f.serie ? '📺 سریال' : '🎬 فیلم'];
  if (f.year) lines.push('🗓 سال ساخت: ' + num(f.year).replaceAll('٬', ''));
  if (f.score) lines.push('⭐ امتیاز: ' + num(f.score));
  if (f.genres?.length) lines.push('🎭 ژانر: ' + esc(f.genres.join('، ')));
  if (!f.year && !f.score && !f.genres?.length && f.facts)
    lines.push(...f.facts.split(' • ').slice(1).map(esc));
  if (f.countries) lines.push('🌍 محصول: ' + esc(f.countries));
  if (f.director) lines.push('🎬 کارگردان: ' + esc(f.director));
  if (f.cast) lines.push('👥 بازیگران: ' + esc(f.cast));
  return (
    '<b>' +
    esc(f.name) +
    '</b>' +
    (f.name !== f.title ? '\n<i>' + esc(f.title) + '</i>' : '') +
    '\n' +
    lines.join('\n') +
    (f.story ? '\n\n<blockquote>' + esc(f.story) + '</blockquote>' : '')
  );
};
export class Telegram {
  images = new Map();
  constructor(token, transport = fetch) {
    this.token = token;
    this.transport = transport;
  }
  async call(method, data = {}, timeout = 9500) {
    const multi = data instanceof FormData;
    for (let i = 0; ; i++) {
      const res = await this.transport('https://api.telegram.org/bot' + this.token + '/' + method, {
        method: 'POST',
        headers: multi ? {} : { 'content-type': 'application/json' },
        body: multi ? data : JSON.stringify(data),
        redirect: 'error',
        signal: AbortSignal.timeout(timeout),
      });
      const reply = await res.json();
      if (reply.ok) return reply.result;
      const delay = reply.parameters?.retry_after;
      if (reply.error_code === 429 && delay && delay <= 3 && !i && timeout >= 9000) {
        await sleep(delay * 1000);
        continue;
      }
      throw Object.assign(new Error('Telegram API'), {
        code: 'TG_' + (reply.error_code || res.status),
        retry: delay,
        unchanged: /message is not modified/i.test(reply.description || ''),
      });
    }
  }
  send(uid, text, rows = [], more = {}) {
    return this.call('sendMessage', {
      chat_id: uid,
      text,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: keyboard(rows),
      ...more,
    });
  }
  async screen(uid, old, text, rows = [], image = '') {
    const message_id = old?.message_id;
    const canEdit = Boolean(message_id && old?.chat?.id === uid && !old?.has_protected_content);
    const markup = keyboard(rows);
    if (image && text.length <= 1024) {
      const cached = this.images.get(image);
      const media = cached || image;
      try {
        let sent;
        if (canEdit) {
          sent = await this.call(
            'editMessageMedia',
            {
              chat_id: uid,
              message_id,
              media: { type: 'photo', media, caption: text, parse_mode: 'HTML' },
              reply_markup: markup,
            },
            4800,
          );
        } else
          sent = await this.call(
            'sendPhoto',
            { chat_id: uid, photo: media, caption: text, parse_mode: 'HTML', reply_markup: markup },
            4800,
          );
        const id = sent?.photo?.at(-1)?.file_id;
        if (id) {
          if (this.images.size >= 400) this.images.delete(this.images.keys().next().value);
          this.images.set(image, id);
        }
        return sent;
      } catch (e) {
        if (e.unchanged) return;
        if (e.code !== 'TG_400' && e.name !== 'TimeoutError') throw e;
        this.images.delete(image);
      }
    }
    if (canEdit && old.text) {
      try {
        return await this.call('editMessageText', {
          chat_id: uid,
          message_id,
          text,
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          reply_markup: markup,
        });
      } catch (e) {
        if (e.unchanged) return;
        if (e.code !== 'TG_400') throw e;
      }
    }
    const result = await this.send(uid, text, rows);
    if (canEdit && old.photo) await this.remove(uid, message_id);
    return result;
  }
  async poster(uid, f, rows, old) {
    return this.screen(uid, old, bodyText(f), rows, f.image || f.cover);
  }
  async buttons(uid, old, rows) {
    try {
      return await this.call('editMessageReplyMarkup', {
        chat_id: uid,
        message_id: old.message_id,
        reply_markup: keyboard(rows),
      });
    } catch (e) {
      if (!e.unchanged) throw e;
    }
  }
  async document(uid, filename, content, caption, rows) {
    const form = new FormData();
    form.set('chat_id', String(uid));
    form.set('document', new Blob([content], { type: 'application/json' }), filename);
    if (caption) {
      form.set('caption', caption);
      form.set('parse_mode', 'HTML');
    }
    if (rows) form.set('reply_markup', JSON.stringify(keyboard(rows)));
    return this.call('sendDocument', form, 20000);
  }
  async fileBytes(fileId, maxBytes) {
    const file = await this.call('getFile', { file_id: fileId }, 8000);
    ensure(file?.file_path, 'فایل پیدا نشد.');
    const res = await fetch(
      'https://api.telegram.org/file/bot' + this.token + '/' + file.file_path,
      { signal: AbortSignal.timeout(20000) },
    );
    ensure(res.ok, 'دریافت فایل انجام نشد.');
    const buf = Buffer.from(await res.arrayBuffer());
    ensure(buf.length <= maxBytes, 'حجم فایل زیاد است.');
    return buf;
  }
  async receipt(uid, b, caption, rows) {
    const form = new FormData();
    const mime = receiptType(b);
    form.set('chat_id', String(uid));
    form.set('parse_mode', 'HTML');
    form.set('caption', caption);
    form.set('reply_markup', JSON.stringify(keyboard(rows)));
    form.set(
      'photo',
      new Blob([b], { type: mime }),
      mime === 'image/png' ? 'receipt.png' : mime === 'image/webp' ? 'receipt.webp' : 'receipt.jpg',
    );
    return this.call('sendPhoto', form, 14000);
  }
  async receiptFile(uid, b, caption, rows) {
    const form = new FormData();
    const mime = receiptType(b);
    form.set('chat_id', String(uid));
    form.set('parse_mode', 'HTML');
    form.set('caption', caption);
    form.set('reply_markup', JSON.stringify(keyboard(rows)));
    form.set(
      'document',
      new Blob([b], { type: mime }),
      mime === 'image/png' ? 'receipt.png' : mime === 'image/webp' ? 'receipt.webp' : 'receipt.jpg',
    );
    return this.call('sendDocument', form, 14000);
  }
  remove(chat_id, message_id) {
    return this.call('deleteMessage', { chat_id, message_id }).catch(() => {});
  }
}
export const commands = [
  ['start', 'خانه و منوی اصلی'],
  ['search', 'جست‌وجو در فیلم و سریال'],
  ['buy', 'خرید اشتراک'],
  ['code', 'کد یک‌بارمصرف ورود به سایت'],
  ['top', 'برترین فیلم‌ها و سریال‌ها بر اساس IMDb'],
  ['popular', 'پردانلودهای سی‌کلاد'],
  ['movies', 'تازه‌ترین فیلم‌ها'],
  ['series', 'تازه‌ترین سریال‌ها'],
  ['favorites', 'علاقه‌مندی‌ها'],
  ['history', 'آخرین دریافت‌ها'],
  ['account', 'حساب و سهمیه'],
  ['support', 'گفت‌وگو با پشتیبانی'],
  ['paysupport', 'پیگیری واریز'],
  ['terms', 'شرایط استفاده'],
].map(([command, description]) => ({ command, description }));
