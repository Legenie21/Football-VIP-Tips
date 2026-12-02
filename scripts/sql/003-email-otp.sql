-- teamprono : Mailtrap / OTP. Sélectionner la base du site dans phpMyAdmin.
-- Appliquer après 001-member-accounts.sql. Aucun compte ni abonnement supprimé.
-- Les adresses existantes non vérifiées seront confirmées à la prochaine connexion.
CREATE TABLE IF NOT EXISTS maestro_email_codes (
  user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  purpose ENUM('verify_email', 'reset_password') NOT NULL,
  nonce CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  code_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expires_at DATETIME(3) NOT NULL,
  PRIMARY KEY (user_id, purpose),
  KEY maestro_email_codes_expiry (expires_at),
  CONSTRAINT maestro_email_codes_user_fk FOREIGN KEY (user_id)
    REFERENCES maestro_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
