/**
 * CCloud Telegram Bot - server.js
 * HTTP server for the payment website.
 */

import { createServer } from 'node:http';
import { equal, report, PublicError } from './config.js';
import { shop, readBody } from './shop.js';
import { enqueue } from './queue.js';

export function server(db, cfg, wake) {
  return createServer(
    { requestTimeout: 25000, headersTimeout: 12000, maxHeaderSize: 16000 },
    async (req, res) => {
      try {
        if (req.method === 'GET' && req.url === '/healthz') {
          await db.query('SELECT 1');
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          return res.end('{"ok":true}');
        }
        if (req.url === '/telegram' && cfg.mode === 'webhook' && req.method === 'POST') {
          if (!equal(req.headers['x-telegram-bot-api-secret-token'], cfg.secret)) {
            res.writeHead(403);
            return res.end();
          }
          const data = JSON.parse((await readBody(req, 512000)).toString());
          if (await enqueue(db, cfg, data)) wake();
          res.writeHead(200);
          return res.end('ok');
        }
        if (
          cfg.shop &&
          ['/', '/order', '/receipt', '/cancel', '/logout', '/login'].includes(req.url)
        )
          return await shop(req, res, db, cfg);
        res.writeHead(404);
        res.end();
      } catch (e) {
        if (!(e instanceof PublicError)) report('http', e);
        if (!res.headersSent)
          res.writeHead(e instanceof PublicError || e instanceof SyntaxError ? 400 : 503);
        res.end();
      }
    },
  );
}
