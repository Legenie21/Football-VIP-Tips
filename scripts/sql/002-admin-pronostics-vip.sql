-- MariaDB 11.4 / MySQL 8. Select the site's database in phpMyAdmin first.
-- Requires 001-member-accounts.sql. Non-destructive: no DROP, ALTER or data deletion.
CREATE TABLE IF NOT EXISTS maestro_predictions (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  home_team VARCHAR(120) NOT NULL,
  away_team VARCHAR(120) NOT NULL,
  league VARCHAR(120) NOT NULL,
  kickoff_at DATETIME(3) NOT NULL,
  tier ENUM('free', 'vip') NOT NULL,
  market VARCHAR(120) NOT NULL,
  selection VARCHAR(160) NOT NULL,
  odds DECIMAL(8,2) NULL,
  confidence TINYINT UNSIGNED NULL,
  analysis TEXT NULL,
  status ENUM('upcoming', 'won', 'lost', 'void') NOT NULL DEFAULT 'upcoming',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY maestro_predictions_kickoff (kickoff_at),
  KEY maestro_predictions_tier_status (tier, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS maestro_memberships (
  user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  starts_at DATETIME(3) NULL,
  expires_at DATETIME(3) NULL,
  suspended_at DATETIME(3) NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id),
  CONSTRAINT maestro_memberships_user_fk FOREIGN KEY (user_id)
    REFERENCES maestro_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS maestro_payment_requests (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  operator ENUM('MTN', 'ORANGE') NOT NULL,
  transaction_reference VARCHAR(120) NOT NULL,
  amount INT UNSIGNED NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'XAF',
  status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  admin_note VARCHAR(500) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  reviewed_at DATETIME(3) NULL,
  reviewed_by CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  PRIMARY KEY (id),
  UNIQUE KEY maestro_payment_requests_reference (operator, transaction_reference),
  KEY maestro_payment_requests_user (user_id, created_at),
  KEY maestro_payment_requests_status (status, created_at),
  CONSTRAINT maestro_payment_requests_user_fk FOREIGN KEY (user_id)
    REFERENCES maestro_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS maestro_payment_settings (
  id TINYINT UNSIGNED NOT NULL,
  operator ENUM('MTN', 'ORANGE') NULL,
  wallet_number VARCHAR(40) NULL,
  wallet_name VARCHAR(120) NULL,
  instructions TEXT NULL,
  monthly_price INT UNSIGNED NOT NULL DEFAULT 1000,
  currency CHAR(3) NOT NULL DEFAULT 'XAF',
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Single settings row (current price 1000 XAF). Existing values are kept.
INSERT IGNORE INTO maestro_payment_settings (id, monthly_price, currency) VALUES (1, 1000, 'XAF');
