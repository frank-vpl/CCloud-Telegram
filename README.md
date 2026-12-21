<div align="center">

<img src="assets/logo.png" width="140" alt="CCloud logo">

# 🎬 CCloud Telegram Bot

### The Persian movie & series bot for Telegram

Latest movies and series with Persian subtitles, stream & direct download links,
a full button-driven admin panel, and automatic payments by bank card and TON

[![Live bot](https://img.shields.io/badge/live-%40CCloudTV__bot-fa1031?style=for-the-badge&logo=telegram&logoColor=white)](https://t.me/CCloudTV_bot)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D24-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![MariaDB](https://img.shields.io/badge/MariaDB-003545?logo=mariadb&logoColor=white)](https://mariadb.org)
[![Telegram Bot](https://img.shields.io/badge/Telegram-Bot-26A5E4?logo=telegram&logoColor=white)](https://core.telegram.org/bots)
[![TON](https://img.shields.io/badge/TON-Payment-0098EA?logo=ton&logoColor=white)](https://ton.org)
[![Version](https://img.shields.io/badge/version-2.0.0-blue)](#)

**[🤖 Live Bot](https://t.me/CCloudTV_bot)** ·
**[🌐 Web App](https://pwa.ccloudtvapp.com)** ·
**[📱 Android App](https://github.com/frank-vpl/CCloud-Android)** ·
**[💻 Windows, Linux & macOS App](https://github.com/frank-vpl/CCloud-GUI)**


</div>

---

## ✨ Features

### 🎥 For users

- 🎬 **Latest movies & series** with the original poster, story, director, cast, genres, country and rating
- 🔎 **Fast search** by Persian or English title, including Telegram inline mode
- 🎭 **Full discovery**: genres, countries, top rated, most downloaded, and sorting by newest, year or rating
- ▶️ **Stream & direct download links** in multiple qualities, plus an "Open with VLC" button
- ♡ **Favorites** with free and VIP capacity, paid capacity packs, and **import/export compatible with the Android app** (`CCloud-favorites.json`)
- 🕘 **Download history** and a daily quota for free users
- ⭐ **VIP subscription** with no daily limit and stacking renewals (new plan days are added to the current subscription)

### 💳 Payments

- 💳 **Bank card-to-card** through a dedicated payment website with the Vazirmatn font, one-time login codes and receipt upload (JPEG/PNG/WebP)
- 🧾 Receipts arrive to admins as a photo card; approve or reject with a single tap
- 💎 **Automatic TON payments** via Telegram Wallet and Tonkeeper
  - A unique micro-amount identifies every payment automatically, even without a transaction comment
  - The bot watches the TON network and activates the subscription instantly
  - Per-plan TON prices and the destination wallet are configurable in the admin panel
- 🔒 Receipt images are deleted from the bot database immediately after approval or rejection

### ⚙️ Admin panel (fully button-driven)

- 📊 Dashboard: users, active subscribers, 24h activity, downloads and pending receipts
- 👤 **User management** with search by numeric ID or username, pagination, add/reduce subscription, ban and unban
- ⭐ Subscription plans with Toman and TON prices
- 💳 Destination bank cards management
- 📢 Mandatory channel membership
- 🛠 Settings: daily quota, maintenance mode, favorites capacity pricing, TON wallet
- 📈 Sales and new-user statistics

### 🔐 Security & privacy

- Sensitive data encrypted with AES-256-GCM (receipts, card details, search terms)
- Secure payment-site sessions: HttpOnly, HTTPS-only cookies, CSRF tokens and origin checks
- Automatic cleanup of expired orders, old download history and decided receipts
- No user or admin event logging in the database
- Rate limiting and a per-user ordered processing queue

---

## 🚀 Installation

### Requirements

- Node.js 24 or newer
- MariaDB or MySQL
- A Telegram bot from [@BotFather](https://t.me/BotFather)
- For the payment website: a domain with HTTPS (see `nginx.example`)

### Steps

```bash
git clone https://github.com/frank-vpl/CCloud-Telegram.git
cd CCloud-Telegram
npm install
cp .env.example .env   # edit the values
npm run migrate
npm start
```

Generate a data encryption key:

```bash
npm run key
```

### Environment variables

| Variable | Description |
|---|---|
| `BOT_TOKEN` | Bot token from BotFather |
| `ADMIN_IDS` | Numeric admin IDs, comma separated |
| `DATA_KEY` | 64-character hex key for data encryption |
| `DB_NAME` / `DB_USER` / `DB_PASSWORD` | Database credentials |
| `SHOP_ORIGIN` | HTTPS address of the payment website |
| `SUPPORT` | Support username, e.g. `@h3dev` |
| `DAILY_LIMIT` | Daily quota for free users |
| `MODE` | Run mode: `polling` or `webhook` |

See [`.env.example`](.env.example) for the full list.

### 🌐 Payment website: domain, SSL and Nginx

The card-to-card payment website needs its own HTTPS domain (for example `pay.example.com`):

1. **DNS** — create an `A` record for your payment domain pointing to your server's IP address.
2. **Install Nginx and Certbot**:

   ```bash
   sudo apt update
   sudo apt install nginx certbot python3-certbot-nginx
   ```

3. **Get a free Let's Encrypt SSL certificate** (automatic renewal is enabled by Certbot):

   ```bash
   sudo certbot --nginx -d pay.example.com
   ```

4. **Configure the virtual host** — copy [`nginx.example`](nginx.example) to `/etc/nginx/sites-available/pay.example.com`, replace the domain, project path and port with your own, then enable it:

   ```bash
   sudo ln -s /etc/nginx/sites-available/pay.example.com /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   ```

   The sample config serves the Vazirmatn font and the VLC page as static files and proxies only the payment routes (`/login`, `/order`, `/receipt`, `/cancel`, `/logout`) to the bot.

5. **Point the bot to the domain** — set `SHOP_ORIGIN=https://pay.example.com` in `.env` and restart the bot.

### 🛠 Running as a systemd service

```ini
# /etc/systemd/system/ccloud-bot.service
[Unit]
Description=CCloud Telegram Bot
After=network.target mariadb.service

[Service]
Type=simple
User=ccloudbot
WorkingDirectory=/opt/ccloud-bot
EnvironmentFile=/etc/ccloud-bot/bot.env
ExecStart=/usr/bin/node src/main.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now ccloud-bot
```

### 🔄 Running with PM2

If you prefer [PM2](https://pm2.keymetrics.io) instead of systemd:

```bash
npm install -g pm2
pm2 start src/main.js --name ccloud-bot --env production
pm2 save
pm2 startup   # follow the printed command to start on boot
```

Useful PM2 commands:

```bash
pm2 status            # process status
pm2 logs ccloud-bot   # live logs
pm2 restart ccloud-bot
pm2 stop ccloud-bot
```

> The bot already runs its own cluster workers, so a single PM2 process is enough — do not use PM2 cluster mode (`-i`) for it.

---

## 🧩 Architecture

```text
CCloud-Telegram/
├── src/
│   ├── main.js       # Entry point, cluster and scheduler
│   ├── bot.js        # Message and button routing
│   ├── discover.js   # Main menu, lists, genres, countries, sorting
│   ├── catalog.js    # Movie & series catalog and cache
│   ├── admin.js      # Button-driven admin panel
│   ├── billing.js    # Orders, receipts, TON payments, auto-cleanup
│   ├── shop.js       # Card-to-card payment website (template included)
│   ├── telegram.js   # Telegram client
│   ├── db.js         # Database and message queue
│   ├── queue.js      # Queued message delivery
│   ├── server.js     # Payment website HTTP server
│   ├── config.js     # Configuration and encryption
│   └── cli.js        # Command line tools
├── sql/schema.sql    # Database schema
├── www/vlc.html      # Open-with-VLC landing page
├── fonts/            # Vazirmatn font for the payment website
├── assets/           # Logo and intro image
└── nginx.example     # Sample Nginx configuration
```

The bot runs as a cluster: the primary process receives updates into a queue and workers process them while preserving per-user order. The only dependency is `mariadb`.

> The payment website template lives in `src/shop.js` (server-rendered HTML/CSS with the Vazirmatn font from `fonts/`), so it ships with the code — no separate template folder is needed.

---

## 🌐 Sync with the web app (CCloud PWA)

The bot is the account server for the [CCloud PWA](https://github.com/frank-vpl/CCloud-PWA)
web app. To sync the two, run **both on the same server**:

1. Install and start this bot first. Besides the payment website, it serves a
   small **internal API on loopback** (`127.0.0.1:48081`) with the endpoints
   `/internal/login`, `/internal/session`, `/internal/history`,
   `/internal/favorites`, `/internal/record` and `/internal/popular`.
2. Install the PWA on the same machine following its README
   (`127.0.0.1:48082` behind Nginx + HTTPS). It finds the bot at
   `http://127.0.0.1:48081` by default; if your bot listens elsewhere, set
   `CCLOUD_BOT_URL` in the PWA's `.env.local`.
3. **Never expose the internal API to the internet** and never proxy
   `/internal/*` in Nginx — those endpoints reject non-loopback requests and
   must stay that way.

Once both are running, sync is automatic and two-way, with the bot database
as the single source of truth:

- 🔐 Users log in on the web with the bot's one-time «کد ورود» code; the web
  session lasts 30 days.
- 🕘 Playback history is shared: watching on the web appears in the bot's
  «دریافت‌ها» and vice versa; users can delete their history from either side.
- ♥ Favorites sync in both directions, respecting the bot's capacity rules.
- 🎟️ The free daily title limit is shared between bot and web (all links and
  episodes of a title count once; teasers are free).
- 👑 Subscription status and the most-downloaded chart come from the bot.

---

## 📱 The CCloud family

| Project | Description |
|---|---|
| [CCloud-Android](https://github.com/frank-vpl/CCloud-Android) | Android app |
| [CCloud-GUI](https://github.com/frank-vpl/CCloud-GUI) | Windows, Linux & macOS app |
| **CCloud-Telegram** | Telegram bot (this repository) |
| [CCloud-PWA](https://github.com/frank-vpl/CCloud-PWA) | Web app, synced with this bot |

Favorites move between the bot and the Android app through the `CCloud-favorites.json` file.

---

## 👨‍💻 Developers

| Developer | Contact |
|---|---|
| **Hossein** | Telegram: [@h3dev](https://t.me/h3dev) · GitHub: [@frank-vpl](https://github.com/frank-vpl) · Email: [h3dev.pira@gmail.com](mailto:h3dev.pira@gmail.com) |

---

<div align="center">

## 📄 License

Released under the [MIT License](LICENSE) © 2026 Hossein Pira.
The Vazirmatn font is licensed separately under the [SIL Open Font License 1.1](fonts/OFL.txt).

---

Made with ❤️ for Persian speakers

**CCloud** · Movies & series, wherever you are 🍿

</div>
