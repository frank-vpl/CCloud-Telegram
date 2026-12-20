/**
 * CCloud Telegram Bot - cli.js
 * Command line tools: migrate, check, setup, webhook and polling.
 */

import { config, report } from './config.js';
import { connect, migrate, checkKey } from './db.js';
import { Telegram, commands, allowed } from './telegram.js';
import { verifyBot } from './main.js';
import { Catalog } from './catalog.js';

async function run() {
  const cfg = config(),
    cmd = process.argv[2],
    db = connect(cfg),
    tg = new Telegram(cfg.token);
  try {
    if (cmd === 'migrate') {
      await migrate(db, cfg);
      console.log('ساخت جدول‌ها انجام شد.');
      return;
    }
    const me = await tg.call('getMe');
    verifyBot(cfg, me);
    console.log(
      '@' + me.username + ' • Inline ' + (me.supports_inline_queries ? 'on' : 'off — /setinline'),
    );
    if (cmd === 'check') {
      await checkKey(db, cfg);
      const hook = await tg.call('getWebhookInfo');
      console.log('Webhook', hook.url ? 'on' : 'off');
      const list = await new Catalog(db, cfg).list('movie');
      console.log('Catalog titles:', list.length);
    } else if (cmd === 'setup')
      await tg.call('setMyCommands', {
        commands: commands.filter((x) => cfg.shop || !['buy', 'code'].includes(x.command)),
      });
    else if (cmd === 'webhook' && cfg.mode === 'webhook')
      await tg.call('setWebhook', {
        url: cfg.hook + '/telegram',
        secret_token: cfg.secret,
        allowed_updates: allowed,
        drop_pending_updates: false,
      });
    else if (cmd === 'polling' && cfg.mode === 'polling')
      await tg.call('deleteWebhook', { drop_pending_updates: false });
    else throw Error('MODE');
  } finally {
    await db.end();
  }
}
run().catch((e) => {
  report('setup', e);
  if (/^[A-Z_ /]+$/.test(e.message)) console.error(e.message);
  process.exitCode = 1;
});
