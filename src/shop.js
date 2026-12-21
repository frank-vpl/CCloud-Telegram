/**
 * CCloud Telegram Bot - shop.js
 * Card-to-card payment website (server-rendered template, Vazirmatn font).
 */

import { ensure, now, random, hash, equal, PublicError } from './config.js';
import { one, rate, tx } from './db.js';
import { order, readCard, receive, payMethods } from './billing.js';
import { esc, num, dateText } from './telegram.js';
import { statusText } from './admin.js';

const cookie = '__Host-cc=';
export async function makeCode(db, cfg, uid) {
  ensure(cfg.shop, 'سرویس اتصال حساب تنظیم نشده است.');
  const code = random(10);
  await tx(db, async (q) => {
    await q.query("DELETE FROM tickets WHERE uid=? AND kind='code'", [uid]);
    await q.query("INSERT INTO tickets(digest,uid,kind,expires) VALUES(?,?,'code',?)", [
      hash(cfg.key, 'code:' + code),
      uid,
      now() + 600,
    ]);
  });
  return code;
}
export async function redeem(db, cfg, code, days = 7) {
  ensure(/^[0-9a-f]{20}$/.test(code), 'کد ورود معتبر نیست.');
  return tx(db, async (q) => {
    const row = await one(
      q,
      "SELECT t.uid,u.until_at,u.username,u.name FROM tickets t JOIN users u ON u.id=t.uid WHERE digest=? AND kind='code' AND expires>? AND u.banned=0 FOR UPDATE",
      [hash(cfg.key, 'code:' + code), now()],
    );
    ensure(row, 'کد ورود اشتباه است یا مهلت آن تمام شده است.');
    const sid = random(32);
    await q.query("DELETE FROM tickets WHERE uid=? AND kind='code'", [row.uid]);
    await q.query("INSERT INTO tickets(digest,uid,kind,expires) VALUES(?,?,'session',?)", [
      hash(cfg.key, 'session:' + sid),
      row.uid,
      now() + days * 86400,
    ]);
    return {
      sid,
      uid: row.uid,
      until: row.until_at,
      username: row.username,
      name: row.name,
      admin: cfg.admins.includes(row.uid),
    };
  });
}
export async function readSession(db, cfg, sid) {
  if (!/^[0-9a-f]{64}$/.test(sid || '')) return null;
  const row = await one(
    db,
    "SELECT t.uid,u.until_at,u.username,u.name FROM tickets t JOIN users u ON u.id=t.uid WHERE digest=? AND kind='session' AND expires>? AND u.banned=0",
    [hash(cfg.key, 'session:' + sid), now()],
  );
  return row
    ? {
        uid: row.uid,
        until: row.until_at,
        username: row.username,
        name: row.name,
        admin: cfg.admins.includes(row.uid),
      }
    : null;
}
export async function dropSession(db, cfg, sid) {
  if (/^[0-9a-f]{64}$/.test(sid || ''))
    await db.query("DELETE FROM tickets WHERE digest=? AND kind='session'", [
      hash(cfg.key, 'session:' + sid),
    ]);
}
export async function readBody(req, max) {
  ensure(Number(req.headers['content-length'] || 0) <= max, 'حجم فایل بیشتر از حد مجاز است.');
  let length = 0;
  const bufs = [];
  for await (const b of req) {
    length += b.length;
    ensure(length <= max, 'حجم فایل بیش از حد مجاز است.');
    bufs.push(b);
  }
  return Buffer.concat(bufs);
}
const page = (title, body, support) => `<!doctype html>
<html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} | سی‌کلاد</title>
<style>
@font-face{font-family:'Vazirmatn';src:url('/fonts/Vazirmatn-Regular.woff2') format('woff2');font-weight:400;font-display:swap}
@font-face{font-family:'Vazirmatn';src:url('/fonts/Vazirmatn-Bold.woff2') format('woff2');font-weight:700;font-display:swap}
*{box-sizing:border-box}body{margin:0;color:#f8f6fa;background:#0a0a11;font:16px/1.95 'Vazirmatn',Tahoma,Arial,sans-serif}
main{width:min(94%,510px);margin:7vh auto;padding-bottom:3rem}
header{display:flex;justify-content:space-between;align-items:center;margin:0 6px 26px;color:#c5c6cf;font-size:13px}
b[lang]{font:900 28px/1 system-ui;letter-spacing:-1px;color:#ff405a}
section{padding:clamp(20px,5vw,36px);border:1px solid #2b2c39;border-radius:22px;background:#15151f;box-shadow:0 24px 80px #0005}
h1{font-size:23px;margin:0 0 18px}p,small,footer,aside{color:#c6c6d3;font-size:14px}
label{display:block;margin:15px 0 6px}input,select,button,.btn{font:inherit;border:1px solid #424252;width:100%;border-radius:11px;padding:12px;background:#0e0e17;color:inherit}
input[type=checkbox]{width:auto;margin-inline:6px;accent-color:#ea1844}
input[type=text],code{direction:ltr;display:block;text-align:center;letter-spacing:1px;font-family:monospace;overflow-wrap:anywhere}
code{font-size:20px;margin-block:12px;color:#fff}
button,.btn{display:block;text-align:center;background:#e01c42;color:white;font-weight:bold;border:0;margin-top:22px;cursor:pointer;text-decoration:none}
button:hover,.btn:hover{background:#ff3258}button.out{color:#dfdfe9;background:#282938}a{color:#ff879c}
footer{text-align:center;margin:18px 0}article{padding:20px;background:#222337;border-radius:16px;border-right:4px solid #fa3a61}
aside{margin-block:18px;padding-top:10px;border-top:1px solid #343443}
</style><main><header><span>حساب کاربری</span><b lang="en" dir="ltr">CCloud</b></header>
<section><h1>${esc(title)}</h1>${body}</section><footer>پشتیبانی <bdi>${esc(support)}</bdi></footer></main></html>`;
const hidden = (csrf) => '<input type="hidden" name="csrf" value="' + csrf + '">';
function login(cfg) {
  const name = String(cfg.expected || '').replace(/^@/, '');
  const bot = /^[a-zA-Z0-9_]{5,32}$/.test(name)
    ? '<a class="btn" href="https://t.me/' +
      name +
      '?start=shop_code" target="_blank" rel="noopener noreferrer">دریافت کد از ربات</a>'
    : '';
  return `<p>در ربات سی‌کلاد «کد ورود» را بزن یا دستور <bdi>/code</bdi> را بفرست. کد یک‌بارمصرف ۱۰ دقیقه اعتبار دارد.</p>
<form action="/login" method="post"><label for="code">کد ورود</label>
<input id="code" name="code" type="text" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" pattern="[a-f0-9]{20}" required maxlength="20"><button>ورود به حساب</button></form>
${bot}`;
}
export async function shop(req, res, db, cfg) {
  const origin = cfg.shop;
  const show = (title, content, status = 200) => {
    res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'X-Robots-Tag': 'noindex',
    });
    res.end(page(title, content, cfg.support));
  };
  const redirect = () => {
    res.writeHead(303, { Location: '/', 'Cache-Control': 'no-store' });
    res.end();
  };
  const setCookie = (value, ttl) =>
    res.setHeader(
      'Set-Cookie',
      cookie + value + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + ttl,
    );
  try {
    ensure(origin && req.headers.host === new URL(origin).host);
    const post = req.method === 'POST',
      path = req.url;
    ensure(
      post
        ? ['/login', '/order', '/receipt', '/cancel', '/logout'].includes(path)
        : req.method === 'GET' && path === '/',
    );
    if (post) ensure(req.headers.origin === origin, 'مبدأ نامعتبر است.');
    const ip = req.socket.remoteAddress;
    if (path === '/login') {
      ensure(await rate(db, cfg, 'login:' + ip, 60, 60), 'یک دقیقه صبر کن.');
      const form = new URLSearchParams((await readBody(req, 1000)).toString());
      const { sid } = await redeem(db, cfg, (form.get('code') || '').trim());
      setCookie(sid, 7 * 86400);
      return redirect();
    }
    const sid = (req.headers.cookie || '')
      .split(/; */)
      .find((x) => x.startsWith(cookie))
      ?.slice(cookie.length);
    const digest = hash(cfg.key, 'session:' + sid);
    const ticket =
      sid &&
      (await one(
        db,
        "SELECT t.uid,t.expires FROM tickets t JOIN users u ON u.id=t.uid WHERE digest=? AND t.kind='session' AND t.expires>? AND u.banned=0",
        [digest, now()],
      ));
    if (!ticket) return show('ورود به سی‌کلاد', login(cfg), post ? 401 : 200);
    if (!post && ticket.expires < now() + 6 * 86400) {
      await db.query('UPDATE tickets SET expires=? WHERE digest=?', [now() + 7 * 86400, digest]);
      setCookie(sid, 7 * 86400);
    }
    const uid = ticket.uid,
      csrf = hash(cfg.key, 'csrf:' + sid);
    if (post) {
      ensure(
        await rate(db, cfg, 'checkout:' + uid, 15, 60),
        'تعداد درخواست زیاد است. یک دقیقه صبر کن.',
      );
      const upload = path === '/receipt';
      const buf = await readBody(req, upload ? 3 * 1024 * 1024 + 8192 : 4096);
      let form;
      if (upload) {
        const type = req.headers['content-type'] || '';
        ensure(/^multipart\/form-data; *boundary=/i.test(type));
        form = await new Request(origin, {
          method: 'POST',
          headers: { 'content-type': type },
          body: buf,
        })
          .formData()
          .catch(() => null);
      } else form = new URLSearchParams(buf.toString());
      ensure(form && equal(String(form.get('csrf') || ''), csrf));
      if (upload) {
        const file = form.get('receipt');
        ensure(
          file instanceof File && typeof form.get('id') === 'string',
          'تصویر رسید را انتخاب کن.',
        );
        await receive(db, cfg, uid, form.get('id'), Buffer.from(await file.arrayBuffer()));
      } else if (path === '/order') {
        ensure(form.get('agree') === 'yes', 'شرایط را تأیید کن.');
        await order(db, cfg, uid, Number(form.get('plan')), Number(form.get('card')));
      } else if (path === '/cancel') {
        ensure(typeof form.get('id') === 'string', 'سفارش مشخص نیست.');
        await db.query(
          "UPDATE orders SET status='expired',decided=? WHERE id=? AND uid=? AND status='open'",
          [now(), form.get('id'), uid],
        );
      } else {
        await db.query('DELETE FROM tickets WHERE digest=?', [digest]);
        setCookie('', 0);
      }
      return redirect();
    }
    const last = await one(
      db,
      'SELECT o.*,c.details,c.fingerprint,c.active FROM orders o LEFT JOIN cards c ON c.id=o.card_id WHERE o.uid=? ORDER BY o.created DESC,o.id DESC LIMIT 1',
      [uid],
    );
    const me = await one(db, 'SELECT until_at FROM users WHERE id=?', [uid]);
    let title = 'انتخاب اشتراک',
      view = '';
    if (last?.status === 'review') {
      title = 'رسید دریافت شد';
      view = `<article>در انتظار تطبیق با گردش حساب</article><p>نتیجه در ربات به تو اعلام می‌شود. دوباره واریز نکن.</p><code>${last.id}</code><a class="btn" href="/">بررسی وضعیت</a>`;
    } else if (last?.status === 'open' && last.expires > now() && last.pay === 'ton') {
      title = 'سفارش پرداخت با تون';
      view = `<article>این سفارش برای پرداخت با تون (TON) در ربات ثبت شده و بعد از پرداخت خودکار تأیید می‌شود.</article>
      <form method="post" action="/cancel">${hidden(csrf)}<input type="hidden" name="id" value="${last.id}"><button class="out">لغو سفارش</button></form>`;
    } else if (last?.status === 'open' && last.expires > now()) {
      title = 'ثبت رسید واریز';
      const card = readCard(cfg, last);
      view = `<article>${last.kind === 'fav' ? `افزایش ظرفیت علاقه‌مندی +${num(last.days)}` : `${num(last.days)} روز`} • ${num(last.amount)} تومان
      ${last.active ? `<code>${card.no.match(/.{4}/g).join(' ')}</code>به نام ${esc(card.owner)}` : '<p>این کارت غیرفعال شده است. واریز نکن.</p>'}</article>
      <p>مهلت ثبت رسید نداری؛ هر وقت خواستی ارسالش کن. شمارهٔ کامل کارت مبدأ و موجودی را بپوشان. رمز یا کد امنیتی نفرست.</p>
      <form method="post" action="/receipt" enctype="multipart/form-data">${hidden(csrf)}<input type="hidden" name="id" value="${last.id}">
      <label for="file">تصویر رسید، حداکثر ۳ مگابایت</label><input id="file" type="file" name="receipt" accept="image/png,image/jpeg,image/webp" required><button>ارسال برای بررسی</button></form>
      <form method="post" action="/cancel">${hidden(csrf)}<input type="hidden" name="id" value="${last.id}"><button class="out">لغو سفارش</button></form>`;
    } else if (!(await payMethods(db)).card) {
      title = 'پرداخت کارت‌به‌کارت غیرفعال است';
      view = `<article>پرداخت کارت‌به‌کارت در حال حاضر غیرفعال است.</article><p>برای خرید اشتراک از داخل ربات روش دیگری را انتخاب کن.</p>`;
    } else {
      const plans = await db.query('SELECT * FROM plans WHERE active=1 AND toman>0 ORDER BY days');
      const cards = await db.query('SELECT id,last4 FROM cards WHERE active=1 ORDER BY id');
      const notes = [];
      if (me?.until_at > now())
        notes.push(
          `👑 اشتراکت تا ${dateText(me.until_at, cfg)} فعال است؛ مدت طرح جدید به اشتراک فعلی‌ات اضافه می‌شود.`,
        );
      if (last)
        notes.push(
          `آخرین سفارش • ${statusText(last.status === 'open' ? 'expired' : last.status)}<br>اگر واریز کرده‌ای و رسید ثبت نشده، دوباره واریز نکن و با پشتیبانی تماس بگیر.`,
        );
      if (notes.length) view = `<aside>${notes.join('<br>')}</aside>`;
      view +=
        plans.length && cards.length
          ? `<form method="post" action="/order">${hidden(csrf)}
        <label for="plan">مدت و مبلغ</label><select name="plan" id="plan">${plans.map((p) => `<option value="${p.id}">${num(p.days)} روز • ${num(p.toman)} تومان</option>`).join('')}</select>
        <label for="card">کارت مقصد</label><select name="card" id="card">${cards.map((c) => `<option value="${c.id}">کارت با چهار رقم پایانی ${c.last4}</option>`).join('')}</select>
        <p>با تأیید واریز، محدودیت روزانه برداشته می‌شود. عضویت کانال‌های لازم همچنان برقرار است. تصویر رسید برای بررسی در اختیار مدیر قرار می‌گیرد و بلافاصله پس از تأیید یا رد، از پایگاه دادهٔ ربات حذف می‌شود.</p>
        <label><input type="checkbox" name="agree" value="yes" required>شرایط را خواندم و می‌پذیرم.</label><button>نمایش شمارهٔ کارت</button></form>`
          : '<p>فروش کارت‌به‌کارت در حال حاضر فعال نیست.</p>';
    }
    show(
      title,
      view +
        `<form method="post" action="/logout">${hidden(csrf)}<button class="out">خروج از حساب ${uid}</button></form>`,
    );
  } catch (e) {
    if (!(e instanceof PublicError)) throw e;
    show('بررسی درخواست', '<p>' + esc(e.message) + '</p><a href="/">بازگشت به حساب</a>', 400);
  }
}
