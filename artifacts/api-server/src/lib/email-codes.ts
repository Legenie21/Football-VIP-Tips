import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type { RowDataPacket } from "mysql2/promise";
import { accountPool } from "./account-store";
import { MailDeliveryError, mailtrapConfig, sendCodeEmail, type EmailPurpose, type SendCodeEmail } from "./mailtrap";

export function codeHash(nonce: string, code: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.trim().length < 32) throw new MailDeliveryError();
  return createHmac("sha256", secret).update(`teamprono:email-otp:v1:${nonce}:${code}`).digest("hex");
}

export interface EmailCodeStore {
  issue(userId: string, purpose: EmailPurpose, nonce: string, hash: string): Promise<boolean>;
  discard(userId: string, purpose: EmailPurpose, nonce: string): Promise<void>;
  redeem(userId: string, purpose: EmailPurpose, code: string, passwordHash?: string): Promise<boolean>;
}

export const emailCodeStore: EmailCodeStore = {
  async issue(userId, purpose, nonce, hash) {
    const c = await accountPool().getConnection();
    try {
      await c.beginTransaction();
      // All writes for a user lock in the same order, including both purposes.
      const [users] = await c.execute<RowDataPacket[]>("SELECT id FROM maestro_users WHERE id = ? FOR UPDATE", [userId]);
      if (!users.length) { await c.commit(); return false; }
      const [codes] = await c.execute<RowDataPacket[]>(
        "SELECT created_at > TIMESTAMPADD(SECOND, -60, UTC_TIMESTAMP(3)) AS recent FROM maestro_email_codes WHERE user_id = ? AND purpose = ? FOR UPDATE",
        [userId, purpose],
      );
      if (codes[0]?.recent) { await c.commit(); return false; }
      await c.execute(
        `INSERT INTO maestro_email_codes (user_id, purpose, nonce, code_hash, attempts, created_at, expires_at)
         VALUES (?, ?, ?, ?, 0, UTC_TIMESTAMP(3), TIMESTAMPADD(SECOND, 600, UTC_TIMESTAMP(3)))
         ON DUPLICATE KEY UPDATE nonce = VALUES(nonce), code_hash = VALUES(code_hash), attempts = 0,
           created_at = VALUES(created_at), expires_at = VALUES(expires_at)`,
        [userId, purpose, nonce, hash],
      );
      await c.commit();
      return true;
    } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
  },
  async discard(userId, purpose, nonce) {
    await accountPool().execute("DELETE FROM maestro_email_codes WHERE user_id = ? AND purpose = ? AND nonce = ?", [userId, purpose, nonce]);
  },
  async redeem(userId, purpose, code, passwordHash) {
    const c = await accountPool().getConnection();
    try {
      await c.beginTransaction();
      const [users] = await c.execute<RowDataPacket[]>("SELECT id FROM maestro_users WHERE id = ? FOR UPDATE", [userId]);
      if (!users.length) { await c.commit(); return false; }
      const [rows] = await c.execute<RowDataPacket[]>(
        `SELECT nonce, code_hash, attempts, expires_at > UTC_TIMESTAMP(3) AS valid
         FROM maestro_email_codes WHERE user_id = ? AND purpose = ? FOR UPDATE`, [userId, purpose],
      );
      const row = rows[0];
      if (!row || !row.valid || Number(row.attempts) >= 5) { await c.commit(); return false; }
      const actual = Buffer.from(codeHash(row.nonce, code), "hex");
      const expected = Buffer.from(row.code_hash, "hex");
      const matches = actual.length === expected.length && timingSafeEqual(actual, expected);
      if (!matches) {
        await c.execute("UPDATE maestro_email_codes SET attempts = attempts + 1 WHERE user_id = ? AND purpose = ?", [userId, purpose]);
        await c.commit(); return false;
      }
      if (purpose === "reset_password") {
        if (!passwordHash) throw new Error("Password hash required");
        await c.execute("UPDATE maestro_users SET password_hash = ? WHERE id = ?", [passwordHash, userId]);
        await c.execute("DELETE FROM maestro_sessions WHERE user_id = ?", [userId]);
        // Password recovery proves mailbox access but does not skip the explicit
        // email verification step for an unverified account.
        await c.execute("DELETE FROM maestro_email_codes WHERE user_id = ?", [userId]);
      } else {
        await c.execute("UPDATE maestro_users SET email_verified = 1 WHERE id = ?", [userId]);
        // Legacy sessions must not become active again just because the
        // address is now verified. Require a fresh password-authenticated login.
        await c.execute("DELETE FROM maestro_sessions WHERE user_id = ?", [userId]);
        await c.execute("DELETE FROM maestro_email_codes WHERE user_id = ? AND purpose = ?", [userId, purpose]);
      }
      await c.commit();
      return true;
    } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
  },
};

export const emailCodeStatus = {
  message: "Si cette adresse correspond à un compte concerné, un code vous a été envoyé. Vérifiez aussi vos courriers indésirables.",
  retryAfterSeconds: 60,
  expiresInSeconds: 600,
};

export class EmailCodes {
  constructor(public store: EmailCodeStore = emailCodeStore, public send: SendCodeEmail = sendCodeEmail) {}
  checkConfiguration() {
    codeHash("configuration", "000000");
    if (this.send === sendCodeEmail) mailtrapConfig();
  }
  async issue(userId: string, email: string, purpose: EmailPurpose) {
    this.checkConfiguration();
    const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
    const nonce = randomUUID();
    if (!await this.store.issue(userId, purpose, nonce, codeHash(nonce, code))) return;
    try { await this.send(email, code, purpose); }
    catch (error) { await this.store.discard(userId, purpose, nonce); throw error; }
  }
}
