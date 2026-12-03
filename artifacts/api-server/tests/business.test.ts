import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import type { AccountUser } from "@workspace/api-zod";
import { createBusinessRouter } from "../src/routes/business";
import type { AccountStore } from "../src/lib/account-store";
import { digest, newSessionToken } from "../src/lib/account-security";
import { EmailCodes } from "../src/lib/email-codes";
import {
  extendedPeriod, type AdminUserRecord, type BusinessStore, type MembershipRecord, type PaymentRequestRecord,
  type PaymentSettings, type PredictionRecord,
} from "../src/lib/business-store";

// In-memory test doubles only. Never imported by the application.
class Accounts implements AccountStore {
  sessions = new Map<string, AccountUser>();
  async consumeLimit() { return true; }
  async findByEmail() { return null; }
  async createAccount() {}
  async openSession() { return true; }
  async readSession(hash: string) { return this.sessions.get(hash) ?? null; }
  async revokeSession() {}
}

class Business implements BusinessStore {
  predictions: PredictionRecord[] = [];
  memberships = new Map<string, MembershipRecord>();
  payments: PaymentRequestRecord[] = [];
  users: { id: string; email: string; username: string; role: "member" | "admin"; createdAt: Date; emailVerified: boolean }[] = [];
  settings: PaymentSettings = { operator: null, walletNumber: null, walletName: null, instructions: null, monthlyPrice: 1000, currency: "XAF" };
  calls = 0;
  async listPredictions(f: Parameters<BusinessStore["listPredictions"]>[0]) {
    this.calls++;
    return this.predictions.filter((p) => (!f.tier || p.tier === f.tier) && (!f.status || p.status === f.status));
  }
  async createPrediction(d: Parameters<BusinessStore["createPrediction"]>[0]) {
    const p = { ...d, id: this.predictions.length + 1, status: "upcoming" as const, createdAt: new Date() };
    this.predictions.push(p);
    return p;
  }
  async updatePrediction(id: number, d: Parameters<BusinessStore["updatePrediction"]>[1]) {
    const p = this.predictions.find((x) => x.id === id);
    if (!p) return null;
    for (const [k, v] of Object.entries(d)) if (v !== undefined) (p as any)[k] = v;
    return p;
  }
  async deletePrediction(id: number) {
    const before = this.predictions.length;
    this.predictions = this.predictions.filter((p) => p.id !== id);
    return before !== this.predictions.length;
  }
  async getSettings() { return this.settings; }
  async updateSettings(d: Parameters<BusinessStore["updateSettings"]>[0]) {
    this.settings = { ...this.settings, ...d, monthlyPrice: d.monthlyPrice ?? this.settings.monthlyPrice };
    return this.settings;
  }
  async getMembership(id: string) { return this.memberships.get(id) ?? null; }
  async listMemberships() { return [...this.memberships.values()]; }
  async manageMembership(userId: string, action: Parameters<BusinessStore["manageMembership"]>[1], now: Date) {
    if (!this.users.some((u) => u.id === userId)) return null;
    const current = this.memberships.get(userId) ?? null;
    if (action.action === "extend") {
      const period = extendedPeriod(current, action.months, now);
      this.memberships.set(userId, { userId, ...period, suspendedAt: current?.suspendedAt ?? null, updatedAt: now, username: null, email: null });
    } else {
      if (!current) return null;
      current.suspendedAt = action.action === "suspend" ? now : null;
    }
    return this.memberships.get(userId)!;
  }
  async listPaymentRequests(f: { userId?: string; status?: string }) {
    return this.payments.filter((p) => (!f.userId || p.userId === f.userId) && (!f.status || p.status === f.status));
  }
  async createPaymentRequest(d: Parameters<BusinessStore["createPaymentRequest"]>[0]) {
    if (this.payments.some((p) => p.operator === d.operator && p.transactionReference === d.transactionReference)) return null;
    const p: PaymentRequestRecord = { ...d, id: this.payments.length + 1, status: "pending", adminNote: null, createdAt: new Date(), reviewedAt: null, reviewedBy: null, username: null, email: null };
    this.payments.push(p);
    return p;
  }
  async reviewPaymentRequest(id: number, status: "approved" | "rejected", note: string | null, reviewer: string, now: Date) {
    const p = this.payments.find((x) => x.id === id);
    if (!p) return { kind: "missing" as const };
    if (p.status !== "pending") return { kind: "already-reviewed" as const };
    Object.assign(p, { status, adminNote: note, reviewedAt: now, reviewedBy: reviewer });
    if (status === "approved") await this.manageMembership(p.userId, { action: "extend", months: 1 }, now);
    return { kind: "ok" as const, request: p };
  }
  async listUsers(): Promise<AdminUserRecord[]> {
    return this.users.map((u) => ({ ...u, membership: this.memberships.get(u.id) ?? null }));
  }
  async updateUserRole(id: string, role: "member" | "admin") {
    const u = this.users.find((x) => x.id === id);
    if (!u) return { kind: "missing" as const };
    if (u.role === "admin" && role === "member" && this.users.filter((x) => x.role === "admin").length <= 1) return { kind: "last-admin" as const };
    u.role = role;
    return { kind: "ok" as const, user: (await this.listUsers()).find((x) => x.id === id)! };
  }
}

function account(id: string, role: "member" | "admin"): AccountUser {
  return { id, email: `${id}@example.test`, username: id, role, emailVerified: false, createdAt: new Date() };
}

async function fixture(run: (ctx: {
  call: (route: string, o?: { method?: string; data?: unknown; as?: "admin" | "member"; noAction?: boolean }) => Promise<globalThis.Response>;
  business: Business;
  emailRequests: string[];
}) => Promise<void>) {
  const accounts = new Accounts();
  const business = new Business();
  const tokens: Record<string, string> = { admin: newSessionToken(), member: newSessionToken() };
  accounts.sessions.set(digest(tokens.admin), account("admin-1", "admin"));
  accounts.sessions.set(digest(tokens.member), account("member-1", "member"));
  business.users.push({ ...account("admin-1", "admin") }, { ...account("member-1", "member") });
  const app = express();
  app.use(express.json());
  const emailRequests: string[] = [];
  const codes = {
    async issue(id: string) { emailRequests.push(id); },
  } as unknown as EmailCodes;
  app.use("/api", createBusinessRouter(business, accounts, codes));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.on("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await run({
      business,
      emailRequests,
      call: (route, o = {}) => fetch(`${base}/api${route}`, {
        method: o.method ?? (o.data === undefined ? "GET" : "POST"),
        headers: {
          ...(o.data === undefined ? {} : { "Content-Type": "application/json" }),
          Origin: base, ...(o.noAction ? {} : { "X-Maestro-Action": "1" }),
          ...(o.as ? { Cookie: `__Host-maestro_session=${tokens[o.as]}` } : {}),
        },
        ...(o.data === undefined ? {} : { body: JSON.stringify(o.data) }),
      }),
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r, j) => server.close((e) => (e ? j(e) : r())));
  }
}

test("seul l'administrateur renvoie la vérification sans confirmer l'adresse lui-même", () => fixture(async ({ call, business, emailRequests }) => {
  const route = "/admin/users/member-1/email-verification";
  assert.equal((await call(route, { method: "POST" })).status, 401);
  assert.equal((await call(route, { method: "POST", as: "member" })).status, 403);
  assert.equal((await call(route, { method: "POST", as: "admin", noAction: true })).status, 403);
  assert.equal((await call(route, { method: "POST", as: "admin" })).status, 200);
  assert.deepEqual(emailRequests, ["member-1"]);
  assert.equal(business.users.find(u => u.id === "member-1")!.emailVerified, false);
  const users = await call("/admin/users", { as: "admin" });
  assert.equal((await users.json()).find((u: { id: string }) => u.id === "member-1").emailVerified, false);
  assert.equal((await call("/admin/users/unknown/email-verification", { method: "POST", as: "admin" })).status, 404);
}));

const pick = { homeTeam: "Coton Sport", awayTeam: "Canon", league: "Elite One", kickoffAt: "2026-12-05T15:00:00.000Z", tier: "vip", market: "1X2", selection: "1" };

test("l'administration refuse les visiteurs et les membres sans lire les données", () => fixture(async ({ call, business }) => {
  assert.equal((await call("/admin/summary")).status, 401);
  assert.equal((await call("/admin/users", { as: "member" })).status, 403);
  assert.equal((await call("/admin/predictions", { as: "member", data: pick })).status, 403);
  assert.equal(business.calls, 0);
}));

test("les écritures sans en-tête d'action sont refusées (protection CSRF)", () => fixture(async ({ call, business }) => {
  assert.equal((await call("/admin/predictions", { as: "admin", data: pick, noAction: true })).status, 403);
  assert.equal(business.predictions.length, 0);
}));

test("l'administrateur publie, modifie, règle et supprime un pronostic", () => fixture(async ({ call, business }) => {
  const created = await call("/admin/predictions", { as: "admin", data: pick });
  assert.equal(created.status, 201);
  const { id } = await created.json() as { id: number };
  const settled = await call(`/admin/predictions/${id}`, { as: "admin", method: "PATCH", data: { status: "won" } });
  assert.equal((await settled.json() as { status: string }).status, "won");
  assert.equal((await call(`/admin/predictions/${id}`, { as: "admin", method: "DELETE" })).status, 204);
  assert.equal(business.predictions.length, 0);
}));

test("un pronostic VIP reste invisible sans abonnement actif", () => fixture(async ({ call, business }) => {
  await business.createPrediction({ ...pick, tier: "vip", kickoffAt: new Date(pick.kickoffAt), odds: null, confidence: null, analysis: null } as any);
  assert.deepEqual(await (await call("/predictions", { as: "member" })).json(), []);
  assert.equal((await call("/predictions?tier=vip")).status, 403);
  await business.manageMembership("member-1", { action: "extend", months: 1 }, new Date());
  assert.equal((await (await call("/predictions", { as: "member" })).json() as unknown[]).length, 1);
}));

test("les résultats sont publiés, corrigés et comptabilisés sans autoriser les membres à les changer", () => fixture(async ({ call }) => {
  const created = await call("/admin/predictions", { as: "admin", data: { ...pick, tier: "free" } });
  const { id } = await created.json() as { id: number };
  assert.equal((await call(`/admin/predictions/${id}`, { as: "member", method: "PATCH", data: { status: "won" } })).status, 403);
  assert.equal((await call(`/admin/predictions/${id}`, { as: "admin", method: "PATCH", noAction: true, data: { status: "won" } })).status, 403);
  assert.equal((await call(`/admin/predictions/${id}`, { as: "admin", method: "PATCH", data: { status: "invalid" } })).status, 400);
  for (const [status, rate] of [["won", 100], ["lost", 0], ["void", 0], ["upcoming", 0]] as const) {
    const saved = await call(`/admin/predictions/${id}`, { as: "admin", method: "PATCH", data: { status } });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json() as { status: string }).status, status);
    const visible = await (await call("/predictions")).json() as { id: number; status: string }[];
    assert.equal(visible.find(p => p.id === id)?.status, status);
    const summary = await (await call("/admin/summary", { as: "admin" })).json() as { hitRate: number };
    assert.equal(summary.hitRate, rate);
  }
}));

test("les gagnants gratuits restent publics et les gagnants VIP restent réservés aux accès autorisés", () => fixture(async ({ call, business }) => {
  const ids: number[] = [];
  for (const tier of ["free", "vip"]) {
    const created = await call("/admin/predictions", { as: "admin", data: { ...pick, tier } });
    const { id } = await created.json() as { id: number };
    ids.push(id);
    assert.equal((await call(`/admin/predictions/${id}`, { as: "admin", method: "PATCH", data: { status: "won" } })).status, 200);
  }
  const rows = async (as?: "member" | "admin") =>
    await (await call("/predictions", { as })).json() as { id: number; status: string }[];
  assert.deepEqual((await rows()).map(p => p.id), [ids[0]]);
  assert.deepEqual((await rows("member")).map(p => p.id), [ids[0]]);
  assert.equal((await rows("admin")).length, 2);
  await business.manageMembership("member-1", { action: "extend", months: 1 }, new Date());
  const vipRows = await rows("member");
  assert.equal(vipRows.length, 2);
  assert.ok(vipRows.every(p => p.status === "won"));
  await business.manageMembership("member-1", { action: "suspend" }, new Date());
  assert.deepEqual((await rows("member")).map(p => p.id), [ids[0]]);
  assert.equal((await call(`/admin/predictions/${ids[0]}`, { as: "admin", method: "PATCH", data: { status: "upcoming" } })).status, 200);
  assert.equal((await rows()).find(p => p.id === ids[0])?.status, "upcoming");
}));

test("une demande de paiement approuvée active l'abonnement du membre", () => fixture(async ({ call, business }) => {
  await call("/admin/payment-instructions", { as: "admin", method: "PATCH", data: { operator: "MTN", walletNumber: "670000000", walletName: "Maestro", instructions: "Envoyez puis notez la référence.", monthlyPrice: 1500 } });
  const sent = await call("/payment-requests", { as: "member", data: { operator: "MTN", transactionReference: "TX-12345" } });
  assert.equal(sent.status, 201);
  assert.equal((await sent.json() as { amount: number }).amount, 1500);
  assert.equal((await call("/payment-requests", { as: "member", data: { operator: "MTN", transactionReference: "TX-12345" } })).status, 409);
  assert.equal((await call("/admin/payment-requests/1", { as: "admin", method: "PATCH", data: { status: "approved" } })).status, 200);
  assert.equal((await call("/admin/payment-requests/1", { as: "admin", method: "PATCH", data: { status: "rejected" } })).status, 409);
  const membership = await (await call("/membership", { as: "member" })).json() as { active: boolean };
  assert.equal(membership.active, true);
  assert.equal(business.payments[0].reviewedBy, "admin-1");
}));

test("gestion des rôles : promotion, pas d'auto-rétrogradation, rôle inconnu refusé", () => fixture(async ({ call }) => {
  assert.equal((await call("/admin/users/admin-1", { as: "admin", method: "PATCH", data: { role: "member" } })).status, 400);
  assert.equal((await call("/admin/users/member-1", { as: "admin", method: "PATCH", data: { role: "owner" } })).status, 400);
  const promoted = await call("/admin/users/member-1", { as: "admin", method: "PATCH", data: { role: "admin" } });
  assert.equal((await promoted.json() as { role: string }).role, "admin");
  const users = await (await call("/admin/users", { as: "admin" })).json() as { id: string }[];
  assert.equal(users.length, 2);
}));
