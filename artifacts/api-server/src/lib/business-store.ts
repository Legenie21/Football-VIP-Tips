import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { accountPool } from "./account-store";

// Business data (predictions, VIP memberships, Mobile Money) lives in the same
// MariaDB database as the member accounts. Tables come from
// scripts/sql/002-admin-pronostics-vip.sql; no DDL is ever run at runtime.

export type Tier = "free" | "vip";
export type PredictionStatus = "upcoming" | "won" | "lost" | "void";
export type Operator = "MTN" | "ORANGE";
export type PaymentStatus = "pending" | "approved" | "rejected";
export type Role = "member" | "admin";

export interface PredictionRecord {
  id: number; homeTeam: string; awayTeam: string; league: string; kickoffAt: Date;
  tier: Tier; market: string; selection: string; odds: number | null; confidence: number | null;
  analysis: string | null; status: PredictionStatus; createdAt: Date;
}
export type PredictionWrite = Omit<PredictionRecord, "id" | "createdAt" | "status">;
export type PredictionPatch = Partial<PredictionWrite & { status: PredictionStatus }>;

export interface MembershipRecord {
  userId: string; startsAt: Date | null; expiresAt: Date | null; suspendedAt: Date | null;
  updatedAt: Date; username: string | null; email: string | null;
}
export interface PaymentRequestRecord {
  id: number; userId: string; operator: Operator; transactionReference: string; amount: number;
  currency: string; status: PaymentStatus; adminNote: string | null; createdAt: Date;
  reviewedAt: Date | null; reviewedBy: string | null; username: string | null; email: string | null;
}
export interface PaymentSettings {
  operator: Operator | null; walletNumber: string | null; walletName: string | null;
  instructions: string | null; monthlyPrice: number; currency: string;
}
export interface AdminUserRecord {
  id: string; email: string; username: string; role: Role; createdAt: Date; emailVerified: boolean;
  membership: MembershipRecord | null;
}
export type MembershipAction = { action: "extend"; months: number } | { action: "suspend" | "resume" };
export type ReviewResult =
  | { kind: "missing" } | { kind: "already-reviewed" } | { kind: "ok"; request: PaymentRequestRecord };
export type RoleResult = { kind: "missing" } | { kind: "last-admin" } | { kind: "ok"; user: AdminUserRecord };

export interface BusinessStore {
  listPredictions(filter: { tier?: Tier; status?: PredictionStatus; from?: Date; to?: Date; settledOnly?: boolean; limit?: number }): Promise<PredictionRecord[]>;
  createPrediction(data: PredictionWrite): Promise<PredictionRecord>;
  updatePrediction(id: number, data: PredictionPatch): Promise<PredictionRecord | null>;
  deletePrediction(id: number): Promise<boolean>;
  getSettings(): Promise<PaymentSettings>;
  updateSettings(data: Omit<PaymentSettings, "currency" | "monthlyPrice"> & { monthlyPrice?: number }): Promise<PaymentSettings>;
  getMembership(userId: string): Promise<MembershipRecord | null>;
  listMemberships(): Promise<MembershipRecord[]>;
  manageMembership(userId: string, action: MembershipAction, now: Date): Promise<MembershipRecord | null>;
  listPaymentRequests(filter: { userId?: string; status?: PaymentStatus }): Promise<PaymentRequestRecord[]>;
  createPaymentRequest(data: { userId: string; operator: Operator; transactionReference: string; amount: number; currency: string }): Promise<PaymentRequestRecord | null>;
  reviewPaymentRequest(id: number, status: "approved" | "rejected", note: string | null, reviewerId: string, now: Date): Promise<ReviewResult>;
  listUsers(): Promise<AdminUserRecord[]>;
  updateUserRole(userId: string, role: Role): Promise<RoleResult>;
}

export function addCalendarMonths(date: Date, months: number): Date {
  const next = new Date(date);
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
}

export function membershipIsActive(m: Pick<MembershipRecord, "startsAt" | "expiresAt" | "suspendedAt"> | null, now = new Date()): boolean {
  return Boolean(m?.startsAt && m.expiresAt && !m.suspendedAt && m.startsAt <= now && m.expiresAt > now);
}

/** New period after a payment approval or an admin extension. */
export function extendedPeriod(m: MembershipRecord | null, months: number, now: Date) {
  const running = Boolean(m?.startsAt && m.expiresAt && m.startsAt <= now && m.expiresAt > now);
  return {
    startsAt: running ? m!.startsAt! : now,
    expiresAt: addCalendarMonths(running ? m!.expiresAt! : now, months),
  };
}

const toSql = (date: Date) => date.toISOString().slice(0, 23).replace("T", " ");
const fromSql = (value: string) => new Date(`${value.replace(" ", "T")}Z`);
const fromSqlNullable = (value: string | null) => (value ? fromSql(value) : null);

type Row = RowDataPacket & Record<string, any>;

function prediction(row: Row): PredictionRecord {
  return {
    id: Number(row.id), homeTeam: row.home_team, awayTeam: row.away_team, league: row.league,
    kickoffAt: fromSql(row.kickoff_at), tier: row.tier, market: row.market, selection: row.selection,
    odds: row.odds === null ? null : Number(row.odds), confidence: row.confidence === null ? null : Number(row.confidence),
    analysis: row.analysis, status: row.status, createdAt: fromSql(row.created_at),
  };
}
function membership(row: Row): MembershipRecord {
  return {
    userId: row.user_id, startsAt: fromSqlNullable(row.starts_at), expiresAt: fromSqlNullable(row.expires_at),
    suspendedAt: fromSqlNullable(row.suspended_at), updatedAt: fromSql(row.updated_at),
    username: row.username ?? null, email: row.email ?? null,
  };
}
function paymentRequest(row: Row): PaymentRequestRecord {
  return {
    id: Number(row.id), userId: row.user_id, operator: row.operator, transactionReference: row.transaction_reference,
    amount: Number(row.amount), currency: row.currency, status: row.status, adminNote: row.admin_note,
    createdAt: fromSql(row.created_at), reviewedAt: fromSqlNullable(row.reviewed_at), reviewedBy: row.reviewed_by,
    username: row.username ?? null, email: row.email ?? null,
  };
}

const predictionColumns = "id, home_team, away_team, league, kickoff_at, tier, market, selection, odds, confidence, analysis, status, created_at";
const membershipSelect = `SELECT m.user_id, m.starts_at, m.expires_at, m.suspended_at, m.updated_at, u.username, u.email
  FROM maestro_memberships m LEFT JOIN maestro_users u ON u.id = m.user_id`;
const paymentSelect = `SELECT p.id, p.user_id, p.operator, p.transaction_reference, p.amount, p.currency, p.status,
  p.admin_note, p.created_at, p.reviewed_at, p.reviewed_by, u.username, u.email
  FROM maestro_payment_requests p LEFT JOIN maestro_users u ON u.id = p.user_id`;

async function inTransaction<T>(work: (c: PoolConnection) => Promise<T>): Promise<T> {
  const connection = await accountPool().getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
}

async function readPrediction(id: number) {
  const [rows] = await accountPool().execute<Row[]>(`SELECT ${predictionColumns} FROM maestro_predictions WHERE id = ?`, [id]);
  return rows[0] ? prediction(rows[0]) : null;
}

async function readMembership(executor: Pick<PoolConnection, "execute">, userId: string) {
  const [rows] = await executor.execute<Row[]>(`${membershipSelect} WHERE m.user_id = ?`, [userId]);
  return rows[0] ? membership(rows[0]) : null;
}

async function writePeriod(c: PoolConnection, userId: string, startsAt: Date, expiresAt: Date, now: Date) {
  await c.execute(
    `INSERT INTO maestro_memberships (user_id, starts_at, expires_at, updated_at) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE starts_at = VALUES(starts_at), expires_at = VALUES(expires_at), updated_at = VALUES(updated_at)`,
    [userId, toSql(startsAt), toSql(expiresAt), toSql(now)],
  );
}

export const businessStore: BusinessStore = {
  async listPredictions(filter) {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (filter.tier) { where.push("tier = ?"); params.push(filter.tier); }
    if (filter.status) { where.push("status = ?"); params.push(filter.status); }
    if (filter.settledOnly) where.push("status IN ('won', 'lost', 'void')");
    if (filter.from) { where.push("kickoff_at >= ?"); params.push(toSql(filter.from)); }
    if (filter.to) { where.push("kickoff_at < ?"); params.push(toSql(filter.to)); }
    const limit = filter.limit ? ` LIMIT ${Math.max(1, Math.min(500, Math.trunc(filter.limit)))}` : "";
    const [rows] = await accountPool().execute<Row[]>(
      `SELECT ${predictionColumns} FROM maestro_predictions${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY kickoff_at DESC${limit}`,
      params,
    );
    return rows.map(prediction);
  },
  async createPrediction(d) {
    const [result] = await accountPool().execute<ResultSetHeader>(
      `INSERT INTO maestro_predictions (home_team, away_team, league, kickoff_at, tier, market, selection, odds, confidence, analysis, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      [d.homeTeam, d.awayTeam, d.league, toSql(d.kickoffAt), d.tier, d.market, d.selection, d.odds, d.confidence, d.analysis],
    );
    return (await readPrediction(result.insertId))!;
  },
  async updatePrediction(id, d) {
    const columns: Record<keyof PredictionPatch, string> = {
      homeTeam: "home_team", awayTeam: "away_team", league: "league", kickoffAt: "kickoff_at", tier: "tier",
      market: "market", selection: "selection", odds: "odds", confidence: "confidence", analysis: "analysis", status: "status",
    };
    const sets: string[] = [];
    const params: (string | number | null)[] = [];
    for (const [key, column] of Object.entries(columns) as [keyof PredictionPatch, string][]) {
      if (d[key] === undefined) continue;
      const value = d[key];
      sets.push(`${column} = ?`);
      params.push(value instanceof Date ? toSql(value) : (value as string | number | null));
    }
    if (sets.length) {
      const [result] = await accountPool().execute<ResultSetHeader>(
        `UPDATE maestro_predictions SET ${sets.join(", ")}, updated_at = UTC_TIMESTAMP(3) WHERE id = ?`, [...params, id],
      );
      if (!result.affectedRows) return null;
    }
    return readPrediction(id);
  },
  async deletePrediction(id) {
    const [result] = await accountPool().execute<ResultSetHeader>("DELETE FROM maestro_predictions WHERE id = ?", [id]);
    return result.affectedRows > 0;
  },
  async getSettings() {
    const [rows] = await accountPool().execute<Row[]>(
      "SELECT operator, wallet_number, wallet_name, instructions, monthly_price, currency FROM maestro_payment_settings WHERE id = 1",
    );
    const row = rows[0];
    if (!row) throw Object.assign(new Error("Payment settings row is missing"), { code: "ER_NO_SUCH_TABLE" });
    return {
      operator: row.operator, walletNumber: row.wallet_number, walletName: row.wallet_name,
      instructions: row.instructions, monthlyPrice: Number(row.monthly_price), currency: row.currency,
    };
  },
  async updateSettings(d) {
    await accountPool().execute(
      `INSERT INTO maestro_payment_settings (id, operator, wallet_number, wallet_name, instructions, monthly_price, updated_at)
       VALUES (1, ?, ?, ?, ?, COALESCE(?, 1000), UTC_TIMESTAMP(3))
       ON DUPLICATE KEY UPDATE operator = VALUES(operator), wallet_number = VALUES(wallet_number),
         wallet_name = VALUES(wallet_name), instructions = VALUES(instructions),
         monthly_price = COALESCE(?, monthly_price), updated_at = UTC_TIMESTAMP(3)`,
      [d.operator, d.walletNumber, d.walletName, d.instructions, d.monthlyPrice ?? null, d.monthlyPrice ?? null],
    );
    return this.getSettings();
  },
  async getMembership(userId) { return readMembership(accountPool(), userId); },
  async listMemberships() {
    const [rows] = await accountPool().execute<Row[]>(`${membershipSelect} ORDER BY m.updated_at DESC`);
    return rows.map(membership);
  },
  async manageMembership(userId, action, now) {
    return inTransaction(async (c) => {
      const [users] = await c.execute<Row[]>("SELECT id FROM maestro_users WHERE id = ? FOR UPDATE", [userId]);
      if (!users[0]) return null;
      await c.execute<Row[]>("SELECT user_id FROM maestro_memberships WHERE user_id = ? FOR UPDATE", [userId]);
      const current = await readMembership(c, userId);
      if (action.action === "extend") {
        const period = extendedPeriod(current, action.months, now);
        await writePeriod(c, userId, period.startsAt, period.expiresAt, now);
      } else {
        if (!current) return null;
        await c.execute("UPDATE maestro_memberships SET suspended_at = ?, updated_at = ? WHERE user_id = ?",
          [action.action === "suspend" ? toSql(now) : null, toSql(now), userId]);
      }
      return readMembership(c, userId);
    });
  },
  async listPaymentRequests(filter) {
    const where: string[] = [];
    const params: string[] = [];
    if (filter.userId) { where.push("p.user_id = ?"); params.push(filter.userId); }
    if (filter.status) { where.push("p.status = ?"); params.push(filter.status); }
    const [rows] = await accountPool().execute<Row[]>(
      `${paymentSelect}${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY p.created_at DESC LIMIT 500`, params,
    );
    return rows.map(paymentRequest);
  },
  async createPaymentRequest(d) {
    try {
      const [result] = await accountPool().execute<ResultSetHeader>(
        `INSERT INTO maestro_payment_requests (user_id, operator, transaction_reference, amount, currency, created_at)
         VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
        [d.userId, d.operator, d.transactionReference, d.amount, d.currency],
      );
      const [rows] = await accountPool().execute<Row[]>(`${paymentSelect} WHERE p.id = ?`, [result.insertId]);
      return paymentRequest(rows[0]);
    } catch (error) {
      if ((error as { code?: string }).code === "ER_DUP_ENTRY") return null;
      throw error;
    }
  },
  async reviewPaymentRequest(id, status, note, reviewerId, now) {
    return inTransaction(async (c) => {
      const [rows] = await c.execute<Row[]>("SELECT id, user_id, status FROM maestro_payment_requests WHERE id = ? FOR UPDATE", [id]);
      const request = rows[0];
      if (!request) return { kind: "missing" as const };
      if (request.status !== "pending") return { kind: "already-reviewed" as const };
      await c.execute(
        "UPDATE maestro_payment_requests SET status = ?, admin_note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?",
        [status, note, toSql(now), reviewerId, id],
      );
      if (status === "approved") {
        await c.execute<Row[]>("SELECT user_id FROM maestro_memberships WHERE user_id = ? FOR UPDATE", [request.user_id]);
        const period = extendedPeriod(await readMembership(c, request.user_id), 1, now);
        await writePeriod(c, request.user_id, period.startsAt, period.expiresAt, now);
      }
      const [updated] = await c.execute<Row[]>(`${paymentSelect} WHERE p.id = ?`, [id]);
      return { kind: "ok" as const, request: paymentRequest(updated[0]) };
    });
  },
  async listUsers() {
    const [rows] = await accountPool().execute<Row[]>(
      `SELECT u.id, u.email, u.username, u.role, u.created_at, u.email_verified,
         m.user_id, m.starts_at, m.expires_at, m.suspended_at, m.updated_at
       FROM maestro_users u LEFT JOIN maestro_memberships m ON m.user_id = u.id
       ORDER BY u.created_at DESC LIMIT 1000`,
    );
    return rows.map((row) => ({
      id: row.id, email: row.email, username: row.username, role: row.role, createdAt: fromSql(row.created_at), emailVerified: Boolean(row.email_verified),
      membership: row.user_id ? membership({ ...row, username: row.username, email: row.email } as Row) : null,
    }));
  },
  async updateUserRole(userId, role) {
    const result = await inTransaction(async (c) => {
      const [users] = await c.execute<Row[]>("SELECT id, role FROM maestro_users WHERE id = ? FOR UPDATE", [userId]);
      if (!users[0]) return { kind: "missing" as const };
      if (users[0].role === "admin" && role === "member") {
        const [admins] = await c.execute<Row[]>("SELECT COUNT(*) AS total FROM maestro_users WHERE role = 'admin' FOR UPDATE");
        if (Number(admins[0].total) <= 1) return { kind: "last-admin" as const };
      }
      await c.execute("UPDATE maestro_users SET role = ? WHERE id = ?", [role, userId]);
      return { kind: "updated" as const };
    });
    if (result.kind !== "updated") return result;
    const user = (await this.listUsers()).find((u) => u.id === userId);
    return user ? { kind: "ok", user } : { kind: "missing" };
  },
};
