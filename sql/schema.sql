-- MariaDB 10.11+ | Run in the selected database. All timestamps are Unix seconds.
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED PRIMARY KEY,
  joined_at BIGINT NOT NULL, seen_at BIGINT NOT NULL,
  until_at BIGINT NOT NULL DEFAULT 0,
  banned BOOLEAN NOT NULL DEFAULT 0,
  username VARCHAR(64), name VARCHAR(128), fav_extra INT NOT NULL DEFAULT 0,
  KEY vip (until_at), KEY recent (seen_at), KEY username_idx (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS settings (
  k VARCHAR(64) PRIMARY KEY,
  val VARCHAR(512) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS channels (
  id BIGINT PRIMARY KEY, title VARCHAR(240) NOT NULL, join_url VARCHAR(400) NOT NULL,
  state ENUM('pending','active','off') NOT NULL DEFAULT 'pending',
  approved_by BIGINT UNSIGNED, KEY channel_state (state)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS catalog (
  film VARCHAR(24) PRIMARY KEY, title VARCHAR(250) NOT NULL,
  body MEDIUMBLOB NOT NULL, updated BIGINT NOT NULL, KEY recent (updated)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS favorites (
  uid BIGINT UNSIGNED NOT NULL, film VARCHAR(24) NOT NULL, added BIGINT NOT NULL,
  PRIMARY KEY(uid,film), KEY recent(uid,added),
  FOREIGN KEY(uid) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS downloads (
  uid BIGINT UNSIGNED NOT NULL, day_key DATE NOT NULL, film VARCHAR(24) NOT NULL,
  reserved CHAR(32), created BIGINT NOT NULL,
  PRIMARY KEY(uid,day_key,film), KEY cleanup (day_key), KEY history (uid,created),
  FOREIGN KEY(uid) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS plans (
  id INT UNSIGNED PRIMARY KEY AUTO_INCREMENT, days INT UNSIGNED NOT NULL,
  toman BIGINT UNSIGNED NOT NULL, active BOOLEAN DEFAULT 1, ton_nano BIGINT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS cards (
  id INT UNSIGNED PRIMARY KEY AUTO_INCREMENT, last4 CHAR(4) NOT NULL,
  details BLOB NOT NULL, fingerprint CHAR(64) UNIQUE NOT NULL, active BOOLEAN DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS orders (
  id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  uid BIGINT UNSIGNED NOT NULL,
  plan_id INT UNSIGNED NULL, days INT UNSIGNED NOT NULL, amount BIGINT UNSIGNED NOT NULL,
  card_id INT UNSIGNED NULL, status ENUM('open','review','approved','rejected','expired') NOT NULL,
  created BIGINT NOT NULL, expires BIGINT NOT NULL, received BIGINT, decided BIGINT, next_alert BIGINT,
  reviewer BIGINT UNSIGNED, bank_ref CHAR(64) UNIQUE, kind VARCHAR(8) NOT NULL DEFAULT 'sub', pay VARCHAR(8) NOT NULL DEFAULT 'card', ton_nano BIGINT NULL,
  receipt_hash CHAR(64) UNIQUE, receipt MEDIUMBLOB,
  KEY by_user(uid,created), KEY checkout(status,expires), KEY reminders(status,next_alert),
  FOREIGN KEY(uid) REFERENCES users(id), FOREIGN KEY(plan_id) REFERENCES plans(id),
  FOREIGN KEY(card_id) REFERENCES cards(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS tickets (
  digest CHAR(64) PRIMARY KEY, uid BIGINT UNSIGNED NOT NULL, kind ENUM('code','session') NOT NULL,
  expires BIGINT NOT NULL, KEY by_user(uid,kind), KEY cleanup(expires),
  FOREIGN KEY(uid) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS limits (
  bucket CHAR(64) PRIMARY KEY, hits INT UNSIGNED NOT NULL, expires BIGINT NOT NULL, KEY cleanup(expires)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS inbox (
  seq BIGINT UNSIGNED PRIMARY KEY, actor BIGINT UNSIGNED NOT NULL, priority TINYINT NOT NULL DEFAULT 0,
  payload MEDIUMBLOB, ready BIGINT NOT NULL, tries INT NOT NULL DEFAULT 0, finished BIGINT,
  KEY pending(finished,ready,priority), KEY ordered(actor,finished,seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS notices (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT, uid BIGINT UNSIGNED NOT NULL,
  body TEXT NOT NULL, ready BIGINT NOT NULL, attempts INT NOT NULL DEFAULT 0, KEY due(ready)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS audit (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT, actor BIGINT UNSIGNED NOT NULL,
  action_name VARCHAR(50) NOT NULL, target VARCHAR(120) NOT NULL, at_time BIGINT NOT NULL,
  KEY recent(at_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS searches (
  id CHAR(16) PRIMARY KEY, uid BIGINT UNSIGNED NOT NULL,
  term BLOB NOT NULL, expires BIGINT NOT NULL, KEY cleanup(expires)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Unique link deliveries are kept separately from free-quota reservations.
CREATE TABLE IF NOT EXISTS received_titles (
  uid BIGINT UNSIGNED NOT NULL, day_key DATE NOT NULL, film VARCHAR(24) NOT NULL,
  received BIGINT NOT NULL, PRIMARY KEY(uid,day_key,film),
  KEY history(uid,received), KEY cleanup(day_key),
  FOREIGN KEY(uid) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS title_daily (
  film VARCHAR(24) NOT NULL, day_key DATE NOT NULL, hits INT UNSIGNED NOT NULL,
  PRIMARY KEY(film,day_key), KEY period(day_key,film,hits)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS page_cache (
  digest CHAR(64) PRIMARY KEY, expires BIGINT NOT NULL, payload MEDIUMBLOB NOT NULL,
  KEY cleanup(expires)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS referrals (
  invitee BIGINT PRIMARY KEY, inviter BIGINT NOT NULL,
  created INT NOT NULL, rewarded INT NOT NULL DEFAULT 0,
  INDEX inviter_idx (inviter)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
