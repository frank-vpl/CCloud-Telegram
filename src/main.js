/**
 * CCloud Telegram Bot - main.js
 * Entry point: cluster primary (polling + scheduler) and workers (bot + payment site).
 */

import cluster from 'node:cluster';
import { config, report } from './config.js';
import { connect, migrate, checkKey } from './db.js';
import { Telegram } from './telegram.js';
import { Catalog } from './catalog.js';
import { createBot } from './bot.js';
import { server } from './server.js';
import { cron, poll, pump } from './queue.js';

export function verifyBot(cfg, me) {
  if (
    !me.is_bot ||
    !me.username ||
    (cfg.expected && me.username.toLowerCase() !== cfg.expected.replace(/^@/, '').toLowerCase())
  )
    throw Object.assign(Error('Bot identity mismatch'), { code: 'BOT_NAME_MISMATCH' });
}
async function main() {
  const cfg = config(),
    db = connect(cfg),
    tg = new Telegram(cfg.token);
  let live = true;
  const me = await tg.call('getMe');
  verifyBot(cfg, me);
  if (cluster.isPrimary) {
    if (cfg.migrate) await migrate(db, cfg);
    else await checkKey(db, cfg);
    const hook = await tg.call('getWebhookInfo');
    if (
      (cfg.mode === 'polling' && hook.url) ||
      (cfg.mode === 'webhook' && hook.url !== cfg.hook + '/telegram')
    )
      throw Object.assign(Error(), { code: 'CHECK_WEBHOOK_MODE' });
    const leader = await db.getConnection();
    const [lock] = await leader.query('SELECT GET_LOCK(?,0) AS ok', ['ccloud-' + me.id]);
    if (!lock.ok) throw Object.assign(Error(), { code: 'ALREADY_RUNNING' });
    const heartbeat = setInterval(
      () => leader.query('SELECT 1').catch(() => process.exit(1)),
      20000,
    );
    const start = () => {
      if (live) cluster.fork();
    };
    start();
    start();
    cluster.on('exit', () => {
      if (live) setTimeout(start, 1500);
    });
    const wake = () => {
      for (const child of Object.values(cluster.workers))
        if (child?.isConnected()) child.send('wake', () => {});
    };
    const stopCron = cron(db, cfg, tg);
    if (cfg.mode === 'polling')
      poll(db, cfg, tg, () => live, wake).catch((e) => {
        report('polling', e);
        process.exit(1);
      });
    const stop = async () => {
      if (!live) return;
      live = false;
      stopCron();
      clearInterval(heartbeat);
      for (const child of Object.values(cluster.workers)) child?.kill('SIGTERM');
      setTimeout(() => process.exit(0), 15000).unref();
      await leader.end();
      await db.end();
      process.exit(0);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    console.log('CCloud @' + me.username + ' • ' + cfg.mode + ' • 2 workers');
  } else {
    const catalog = new Catalog(db, cfg);
    const handle = createBot({ db, cfg, tg, me, catalog });
    if (cluster.worker.id % 2 === 1) {
      for (const [kind, order] of [
        ['movie', 'created'],
        ['serie', 'created'],
        ['movie', 'imdb'],
        ['serie', 'imdb'],
      ]) {
        void catalog.list(kind, order).catch(() => {});
      }
    }
    const queue = pump(db, cfg, handle);
    const http = server(db, cfg, queue.wake);
    http.listen(cfg.port, cfg.bind, () => console.log('worker ' + cluster.worker.id + ' ready'));
    process.on('message', (m) => {
      if (m === 'wake') queue.wake();
    });
    const stop = async () => {
      if (!live) return;
      live = false;
      http.close();
      setTimeout(() => process.exit(0), 12000).unref();
      await queue.stop();
      await db.end();
      process.exit(0);
    };
    process.on('disconnect', stop);
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  }
}
if (import.meta.main)
  main().catch((e) => {
    report('startup', e);
    process.exit(1);
  });
