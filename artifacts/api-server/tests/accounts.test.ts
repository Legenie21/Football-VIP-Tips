import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { createAccountRouter } from "../src/routes/accounts";
import { accountPool, accountStore, type AccountStore, type StoredAccount } from "../src/lib/account-store";
import { digest, hashPassword, verifyPassword } from "../src/lib/account-security";
import { EmailCodes, codeHash, emailCodeStore, type EmailCodeStore } from "../src/lib/email-codes";
import { MailDeliveryError, sendCodeEmail, type EmailPurpose } from "../src/lib/mailtrap";

process.env.SESSION_SECRET = "test-only-not-a-real-secret-000000000000000000";
delete process.env.AUTH_PUBLIC_ORIGIN;

type CapturedMail = { email: string; code: string; purpose: EmailPurpose };
class FixtureCodes implements EmailCodeStore {
  rows = new Map<string, { nonce: string; hash: string; attempts: number; createdAt: number; expiresAt: number }>();
  constructor(private accounts: FixtureStore) {}
  async issue(id: string, purpose: EmailPurpose, nonce: string, hash: string) {
    const key = `${id}:${purpose}`;
    if ((this.rows.get(key)?.createdAt ?? 0) > Date.now() - 60_000) return false;
    this.rows.set(key, { nonce, hash, attempts: 0, createdAt: Date.now(), expiresAt: Date.now() + 600_000 });
    return true;
  }
  async discard(id: string, purpose: EmailPurpose, nonce: string) {
    if (this.rows.get(`${id}:${purpose}`)?.nonce === nonce) this.rows.delete(`${id}:${purpose}`);
  }
  async redeem(id: string, purpose: EmailPurpose, code: string, hash?: string) {
    const key = `${id}:${purpose}`, row = this.rows.get(key);
    if (!row || row.expiresAt <= Date.now() || row.attempts >= 5) return false;
    if (codeHash(row.nonce, code) !== row.hash) { row.attempts++; return false; }
    const user = this.accounts.users.get(id)!;
    if (purpose === "verify_email") {
      user.emailVerified = true;
      for (const [session, userId] of this.accounts.sessions) if (userId === id) this.accounts.sessions.delete(session);
    }
    else {
      user.passwordHash = hash!;
      for (const [session, userId] of this.accounts.sessions) if (userId === id) this.accounts.sessions.delete(session);
      this.rows.delete(`${id}:verify_email`);
    }
    this.rows.delete(key);
    return true;
  }
}

// Test double only. Never imported by the application or used as a DB fallback.
class FixtureStore implements AccountStore {
  users = new Map<string, StoredAccount>();
  sessions = new Map<string, string>();
  attempts = new Map<string, number>();
  sessionReads = 0;
  unavailable = false;
  mail: CapturedMail[] = [];
  failMail = false;
  codeStore = new FixtureCodes(this);
  codes = new EmailCodes(this.codeStore, async (email, code, purpose) => {
    if (this.failMail) throw new MailDeliveryError();
    this.mail.push({ email, code, purpose });
  });
  async consumeLimit(key: string, max: number) {
    if (this.unavailable) throw Object.assign(new Error("database password must never leak"), { code: "ER_ACCESS_DENIED_ERROR" });
    const attempts = (this.attempts.get(key) ?? 0) + 1;
    this.attempts.set(key, attempts);
    return attempts <= max;
  }
  async findByEmail(email: string) { return [...this.users.values()].find(u => u.email === email) ?? null; }
  async createAccount(user: StoredAccount, hash?: string, old?: string) {
    if ([...this.users.values()].some(u => u.email === user.email || u.username.toLowerCase() === user.username.toLowerCase())) {
      throw Object.assign(new Error("duplicate details must not leak"), { code: "ER_DUP_ENTRY" });
    }
    this.users.set(user.id, user);
    if (hash) this.sessions.set(hash, user.id);
    if (old) this.sessions.delete(old);
  }
  async openSession(id: string, hash: string, old?: string, expectedHash?: string) {
    const user = this.users.get(id);
    if (!user?.emailVerified || (expectedHash && user.passwordHash !== expectedHash)) return false;
    this.sessions.set(hash, id);
    if (old) this.sessions.delete(old);
    return true;
  }
  async readSession(hash: string) {
    this.sessionReads++;
    const user = this.users.get(this.sessions.get(hash) ?? "");
    if (!user?.emailVerified) return null;
    const { passwordHash: _hash, ...result } = user;
    return result;
  }
  async revokeSession(hash: string) { this.sessions.delete(hash); }
}

const valid = { email: "member@example.test", username: "Supporter_237", password: "Un-long-mot-de-passe-237" };
const cookie = (res: globalThis.Response) => res.headers.get("set-cookie")!.split(";")[0];

async function fixture<T>(callback: (request: ReturnType<typeof requests>, store: FixtureStore) => Promise<T>) {
  const store = new FixtureStore();
  return withServer(store, (request) => callback(request, store));
}

function requests(base: string) {
  return (route: string, options: { data?: unknown; cookie?: string; headers?: Record<string, string>; method?: string } = {}) =>
    fetch(base + route, {
      method: options.method ?? (options.data === undefined ? "GET" : "POST"),
      headers: {
        ...(options.data === undefined ? {} : { "Content-Type": "application/json" }),
        "Origin": base, "X-Maestro-Action": "1",
        ...(options.cookie ? { Cookie: options.cookie } : {}), ...options.headers,
      },
      ...(options.data === undefined ? {} : { body: JSON.stringify(options.data) }),
    });
}

async function withServer<T>(store: AccountStore, callback: (request: ReturnType<typeof requests>) => Promise<T>, codes?: EmailCodes) {
  const app = express();
  app.use(express.json());
  app.use("/api", createAccountRouter(store, codes ?? (store as FixtureStore).codes));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.on("listening", resolve));
  try {
    return await callback(requests(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api`.replace("/api", "")));
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

async function activate(request: ReturnType<typeof requests>, store: FixtureStore) {
  const code = store.mail.findLast(m => m.purpose === "verify_email")!.code;
  const response = await request("/api/auth/verify-email", { data: { email: valid.email, code } });
  assert.equal(response.status, 200);
  return request("/api/auth/login", { data: { email: valid.email, password: valid.password } });
}

test("scrypt sale chaque mot de passe, respecte les espaces et refuse une empreinte invalide", async () => {
  const hash = await hashPassword(" un mot de passe assez long ");
  assert.notEqual(hash, await hashPassword(" un mot de passe assez long "));
  assert.ok(await verifyPassword(" un mot de passe assez long ", hash));
  assert.equal(await verifyPassword("un mot de passe assez long", hash), false);
  assert.equal(await verifyPassword(valid.password, "scrypt-v1$bad$bad"), false);
});

test("un visiteur ne lit pas le tableau de bord et ne déclenche aucun accès SQL sans cookie", () => fixture(async (request, store) => {
  const session = await request("/api/auth/session");
  assert.equal(session.status, 200);
  assert.deepEqual(await session.json(), { user: null });
  assert.equal((await request("/api/member/dashboard")).status, 401);
  assert.equal(store.sessionReads, 0);
}));

test("l'inscription exige la vérification e-mail avant toute session sécurisée", () => fixture(async (request, store) => {
  const response = await request("/api/auth/register", { data: { ...valid, email: " MEMBER@example.test " } });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(store.sessions.size, 0);
  assert.match((await response.json()).message, /Confirmez/);
  const account = [...store.users.values()][0];
  assert.equal(account.emailVerified, false);
  const blocked = await request("/api/auth/login", { data: { email: valid.email, password: valid.password } });
  assert.equal(blocked.status, 403);
  assert.equal((await blocked.json()).code, "EMAIL_VERIFICATION_REQUIRED");
  const login = await activate(request, store);
  const { user } = await login.json();
  assert.equal(user.email, "member@example.test");
  assert.equal(user.username, valid.username);
  assert.equal(user.role, "member");
  assert.equal(user.emailVerified, true);
  assert.equal(user.passwordHash, undefined);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(login.headers.get("set-cookie")!, /__Host-maestro_session=.*; Max-Age=604800; Path=\/;.*HttpOnly; Secure; SameSite=Lax/);
  assert.equal(store.users.size, 1);
  assert.notEqual(store.users.get(user.id)!.passwordHash, valid.password);
  assert.ok(await verifyPassword(valid.password, store.users.get(user.id)!.passwordHash));
  const authCookie = cookie(login);
  assert.ok(store.sessions.has(digest(authCookie.split("=")[1])));
  const dashboard = await request("/api/member/dashboard", { cookie: authCookie });
  assert.equal(dashboard.status, 200);
  assert.deepEqual((await dashboard.json()).user, user);
  assert.equal((await (await request("/api/auth/session", { cookie: authCookie })).json()).user.id, user.id);
}));

test("un mot de passe de 6 caractères permet l'inscription puis la connexion", () => fixture(async (request, store) => {
  const data = { ...valid, password: "Abc237" };
  const registered = await request("/api/auth/register", { data });
  assert.equal(registered.status, 201);
  assert.equal(store.users.size, 1);
  await request("/api/auth/verify-email", { data: { email: data.email, code: store.mail[0].code } });
  const loggedIn = await request("/api/auth/login", { data: { email: data.email, password: data.password } });
  assert.equal(loggedIn.status, 200);
  assert.equal((await (await request("/api/member/dashboard", { cookie: cookie(loggedIn) })).json()).user.email, data.email);
}));

test("les champs invalides et l'injection du rôle administrateur sont refusés", () => fixture(async (request, store) => {
  for (const data of [
    { ...valid, password: "court" }, { ...valid, email: "invalide" },
    { ...valid, username: "<script>" }, { ...valid, role: "admin" },
    { ...valid, password: "x".repeat(129) },
  ]) assert.equal((await request("/api/auth/register", { data })).status, 400);
  assert.equal(store.users.size, 0);
}));

test("les doublons d'e-mail et de nom d'utilisateur sont refusés sans créer de session", () => fixture(async (request, store) => {
  assert.equal((await request("/api/auth/register", { data: valid })).status, 201);
  for (const data of [{ ...valid, username: "other" }, { ...valid, email: "other@example.test", username: valid.username.toLowerCase() }]) {
    const duplicate = await request("/api/auth/register", { data });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.headers.get("set-cookie"), null);
    assert.doesNotMatch(JSON.stringify(await duplicate.json()), /duplicate details/);
  }
  assert.equal(store.users.size, 1);
  assert.equal(store.sessions.size, 0);
}));

test("connexion, rotation de session, déconnexion et refus d'un cookie révoqué", () => fixture(async (request, store) => {
  await request("/api/auth/register", { data: valid });
  const oldCookie = cookie(await activate(request, store));
  const login = await request("/api/auth/login", { data: { email: "MEMBER@example.test", password: valid.password }, cookie: oldCookie });
  assert.equal(login.status, 200);
  const currentCookie = cookie(login);
  assert.notEqual(currentCookie, oldCookie);
  assert.equal((await request("/api/member/dashboard", { cookie: oldCookie })).status, 401);
  assert.equal((await request("/api/member/dashboard", { cookie: currentCookie })).status, 200);
  assert.equal((await request("/api/auth/logout", { method: "POST", cookie: currentCookie })).status, 204);
  assert.equal((await request("/api/member/dashboard", { cookie: currentCookie })).status, 401);
  assert.equal(store.sessions.size, 0);
  assert.deepEqual(await (await request("/api/auth/session", { cookie: currentCookie })).json(), { user: null });
}));

test("une mauvaise connexion donne la même erreur pour un compte absent ou un mauvais mot de passe", () => fixture(async (request) => {
  await request("/api/auth/register", { data: valid });
  const wrong = await request("/api/auth/login", { data: { email: valid.email, password: "mauvais" } });
  const absent = await request("/api/auth/login", { data: { email: "absent@example.test", password: valid.password } });
  assert.equal(wrong.status, 401);
  assert.equal(absent.status, 401);
  assert.equal(wrong.headers.get("set-cookie"), null);
  assert.deepEqual(await wrong.json(), await absent.json());
}));

test("les requêtes intersites et sans en-tête d'action sont refusées avant toute écriture", () => fixture(async (request, store) => {
  for (const headers of [
    { Origin: "https://attacker.example" }, { Origin: "null" },
    { Origin: "" }, { "X-Maestro-Action": "" },
  ]) {
    assert.equal((await request("/api/auth/register", { data: valid, headers })).status, 403);
    assert.equal((await request("/api/auth/login", { data: valid, headers })).status, 403);
    assert.equal((await request("/api/auth/logout", { method: "POST", headers })).status, 403);
    assert.equal((await request("/api/auth/email-code", { data: { email: valid.email, purpose: "verify_email" }, headers })).status, 403);
    assert.equal((await request("/api/auth/verify-email", { data: { email: valid.email, code: "123456" }, headers })).status, 403);
    assert.equal((await request("/api/auth/reset-password", { data: { email: valid.email, code: "123456", password: "Abc237", confirmPassword: "Abc237" }, headers })).status, 403);
  }
  assert.equal(store.attempts.size, 0);
}));

test("un cookie malformé ne déclenche aucune lecture de session", () => fixture(async (request, store) => {
  assert.deepEqual(await (await request("/api/auth/session", { cookie: "__Host-maestro_session=bad" })).json(), { user: null });
  assert.equal(store.sessionReads, 0);
}));

test("le service refuse explicitement une base indisponible sans divulguer ses erreurs", () => fixture(async (request, store) => {
  store.unavailable = true;
  const response = await request("/api/auth/register", { data: valid });
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.code, "AUTH_STORAGE_UNAVAILABLE");
  assert.doesNotMatch(JSON.stringify(body), /database password|ER_ACCESS_DENIED_ERROR/);
  assert.equal(response.headers.get("set-cookie"), null);
}));

test("les tentatives de connexion sont limitées avant tout hachage supplémentaire", () => fixture(async (request) => {
  for (let i = 0; i < 10; i++) {
    assert.equal((await request("/api/auth/login", { data: { email: "missing@example.test", password: "wrong" } })).status, 401);
  }
  const limited = await request("/api/auth/login", { data: { email: "missing@example.test", password: "wrong" } });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "600");
}));

test("les codes ne sont pas stockés en clair et cinq erreurs bloquent même le bon code", () => fixture(async (request, store) => {
  await request("/api/auth/register", { data: valid });
  const code = store.mail[0].code;
  const id = [...store.users.keys()][0];
  const row = store.codeStore.rows.get(`${id}:verify_email`)!;
  assert.match(code, /^\d{6}$/);
  assert.notEqual(row.hash, code);
  const wrong = code === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++) assert.equal((await request("/api/auth/verify-email", { data: { email: valid.email, code: wrong } })).status, 400);
  assert.equal((await request("/api/auth/verify-email", { data: { email: valid.email, code } })).status, 400);
  assert.equal([...store.users.values()][0].emailVerified, false);
}));

test("expiration, renvoi limité à 60 secondes et ancien code invalidé", () => fixture(async (request, store) => {
  await request("/api/auth/register", { data: valid });
  const user = [...store.users.values()][0], first = store.mail[0].code;
  const data = { email: valid.email, purpose: "verify_email" };
  assert.equal((await request("/api/auth/email-code", { data })).status, 200);
  assert.equal(store.mail.length, 1);
  const row = store.codeStore.rows.get(`${user.id}:verify_email`)!;
  row.expiresAt = 0;
  assert.equal((await request("/api/auth/verify-email", { data: { email: valid.email, code: first } })).status, 400);
  row.createdAt = 0;
  await request("/api/auth/email-code", { data });
  assert.equal(store.mail.length, 2);
  assert.notEqual(store.codeStore.rows.get(`${user.id}:verify_email`)!.nonce, row.nonce);
  const second = store.mail[1].code;
  if (first !== second) assert.equal((await request("/api/auth/verify-email", { data: { email: valid.email, code: first } })).status, 400);
  assert.equal((await request("/api/auth/verify-email", { data: { email: valid.email, code: second } })).status, 200);
  assert.equal((await request("/api/auth/verify-email", { data: { email: valid.email, code: second } })).status, 400);
}));

test("la récupération révoque toutes les sessions et n'accepte ni confirmation différente ni code réutilisé", () => fixture(async (request, store) => {
  await request("/api/auth/register", { data: valid });
  const first = cookie(await activate(request, store));
  const second = cookie(await request("/api/auth/login", { data: { email: valid.email, password: valid.password } }));
  await request("/api/auth/email-code", { data: { email: valid.email, purpose: "reset_password" } });
  const code = store.mail.findLast(m => m.purpose === "reset_password")!.code;
  const data = { email: valid.email, code, password: "Abc237", confirmPassword: "Different" };
  assert.equal((await request("/api/auth/reset-password", { data })).status, 400);
  data.confirmPassword = data.password;
  assert.equal((await request("/api/auth/reset-password", { data })).status, 200);
  assert.equal((await request("/api/auth/reset-password", { data })).status, 400);
  for (const authCookie of [first, second]) assert.equal((await request("/api/member/dashboard", { cookie: authCookie })).status, 401);
  assert.equal((await request("/api/auth/login", { data: { email: valid.email, password: valid.password } })).status, 401);
  assert.equal((await request("/api/auth/login", { data: { email: valid.email, password: data.password } })).status, 200);
}));

test("les usages des codes sont séparés et un compte inconnu reçoit la même réponse", () => fixture(async (request, store) => {
  await request("/api/auth/register", { data: valid });
  const code = store.mail[0].code;
  assert.equal((await request("/api/auth/reset-password", { data: { email: valid.email, code, password: "Abc237", confirmPassword: "Abc237" } })).status, 400);
  const known = await request("/api/auth/email-code", { data: { email: valid.email, purpose: "reset_password" } });
  const unknown = await request("/api/auth/email-code", { data: { email: "unknown@example.test", purpose: "reset_password" } });
  assert.deepEqual(await unknown.json(), await known.json());
  const sent = store.mail.length;
  for (let i = 0; i < 4; i++) await request("/api/auth/email-code", { data: { email: valid.email, purpose: "reset_password" } });
  assert.equal((await request("/api/auth/email-code", { data: { email: valid.email, purpose: "reset_password" } })).status, 429);
  assert.equal(store.mail.length, sent);
}));

test("un échec Mailtrap conserve le compte sans session et permet de redemander le code", () => fixture(async (request, store) => {
  store.failMail = true;
  const response = await request("/api/auth/register", { data: valid });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, "EMAIL_DELIVERY_UNAVAILABLE");
  assert.equal(store.users.size, 1);
  assert.equal(store.sessions.size, 0);
  assert.equal(store.codeStore.rows.size, 0);
  store.failMail = false;
  assert.equal((await request("/api/auth/email-code", { data: { email: valid.email, purpose: "verify_email" } })).status, 200);
  assert.equal(store.mail.length, 1);
}));

test("les anciennes sessions non vérifiées n'ouvrent plus le tableau de bord", () => fixture(async (request, store) => {
  await request("/api/auth/register", { data: valid });
  const id = [...store.users.keys()][0], token = "a".repeat(64);
  store.sessions.set(digest(token), id);
  assert.equal((await request("/api/member/dashboard", { cookie: `__Host-maestro_session=${token}` })).status, 401);
  await request("/api/auth/verify-email", { data: { email: valid.email, code: store.mail[0].code } });
  assert.equal((await request("/api/member/dashboard", { cookie: `__Host-maestro_session=${token}` })).status, 401);
}));

test("une connexion vérifiée avant un changement de mot de passe ne peut plus ouvrir de session", () => fixture(async (request, store) => {
  await request("/api/auth/register", { data: valid });
  await activate(request, store);
  const openSession = store.openSession.bind(store);
  store.openSession = async (...args) => {
    store.users.get(args[0])!.passwordHash = await hashPassword("Nouveau237");
    return openSession(...args);
  };
  const response = await request("/api/auth/login", { data: { email: valid.email, password: valid.password } });
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("set-cookie"), null);
}));

test("l'adaptateur Mailtrap utilise l'API réelle et masque toutes les erreurs du fournisseur", async () => {
  const previous = globalThis.fetch;
  const before = { token: process.env.MAILTRAP_API_TOKEN, from: process.env.MAILTRAP_FROM_EMAIL };
  process.env.MAILTRAP_API_TOKEN = "fake-token-for-unit-tests";
  process.env.MAILTRAP_FROM_EMAIL = "sender@example.test";
  try {
    let payload: Record<string, unknown> = {};
    globalThis.fetch = async (url, init) => {
      assert.equal(url, "https://send.api.mailtrap.io/api/send");
      payload = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ success: true, message_ids: ["fixture"] }));
    };
    await sendCodeEmail("recipient@example.test", "012345", "verify_email");
    assert.match(String(payload.text), /012345/);
    assert.equal(payload.category, "Verification email");
    assert.deepEqual(payload.to, [{ email: "recipient@example.test" }]);
    globalThis.fetch = async () => new Response("provider-secret-that-must-not-leak", { status: 403 });
    await assert.rejects(sendCodeEmail("recipient@example.test", "012345", "reset_password"), e =>
      e instanceof MailDeliveryError && !String(e).includes("provider-secret"));
    globalThis.fetch = async () => new Response(JSON.stringify({ success: false }));
    await assert.rejects(sendCodeEmail("recipient@example.test", "012345", "reset_password"), MailDeliveryError);
  } finally {
    globalThis.fetch = previous;
    if (before.token === undefined) delete process.env.MAILTRAP_API_TOKEN; else process.env.MAILTRAP_API_TOKEN = before.token;
    if (before.from === undefined) delete process.env.MAILTRAP_FROM_EMAIL; else process.env.MAILTRAP_FROM_EMAIL = before.from;
  }
});

test("MariaDB réel : SQL, inscription, unicité, sessions persistantes, limites et révocation", {
  skip: process.env.MAESTRO_SQL_TESTS !== "1",
}, async () => {
  // CI-only database. Never execute DDL/test writes against a user's database.
  assert.equal(process.env.CYBRANCEE_DB_NAME, "maestro_auth_test");
  assert.equal(process.env.CYBRANCEE_DB_HOST, "127.0.0.1");
  const db = accountPool();
  try {
    for (const file of ["001-member-accounts.sql", "003-email-otp.sql"]) {
      const ddl = (await readFile(`scripts/sql/${file}`, "utf8")).replace(/^--.*$/gm, "");
      for (const statement of ddl.split(";").map(s => s.trim()).filter(Boolean)) await db.query(statement);
    }
    const mail: CapturedMail[] = [];
    const codes = new EmailCodes(emailCodeStore, async (email, code, purpose) => { mail.push({ email, code, purpose }); });
    await withServer(accountStore, async request => {
      const signup = await request("/api/auth/register", { data: valid });
      assert.equal(signup.status, 201, await signup.clone().text());
      assert.equal(signup.headers.get("set-cookie"), null);
      const pendingAccount = (await accountStore.findByEmail(valid.email))!;
      const legacyTokenHash = digest("legacy-test-session");
      await db.execute("INSERT INTO maestro_sessions (token_hash, user_id, expires_at) VALUES (?, ?, TIMESTAMPADD(SECOND, 600, UTC_TIMESTAMP(3)))", [legacyTokenHash, pendingAccount.id]);
      assert.equal(await accountStore.readSession(legacyTokenHash), null);
      assert.equal((await request("/api/auth/login", { data: { email: valid.email, password: valid.password } })).status, 403);
      const verified = await request("/api/auth/verify-email", { data: { email: valid.email, code: mail[0].code } });
      assert.equal(verified.status, 200);
      assert.equal(await accountStore.readSession(legacyTokenHash), null);
      assert.equal((await request("/api/auth/verify-email", { data: { email: valid.email, code: mail[0].code } })).status, 400);
      const initialLogin = await request("/api/auth/login", { data: { email: valid.email, password: valid.password } });
      const sessionCookie = cookie(initialLogin);
      const user = (await initialLogin.json()).user;
      const duplicate = await request("/api/auth/register", { data: valid });
      assert.equal(duplicate.status, 409);
      const dashboard = await request("/api/member/dashboard", { cookie: sessionCookie });
      assert.equal(dashboard.status, 200);
      assert.equal((await dashboard.json()).user.id, user.id);
      const login = await request("/api/auth/login", { data: { email: valid.email, password: valid.password }, cookie: sessionCookie });
      assert.equal(login.status, 200);
      const nextCookie = cookie(login);
      assert.equal((await request("/api/member/dashboard", { cookie: sessionCookie })).status, 401);
      assert.equal((await request("/api/auth/logout", { method: "POST", cookie: nextCookie })).status, 204);
      assert.equal((await request("/api/member/dashboard", { cookie: nextCookie })).status, 401);
      const limitKey = digest("sql-test-limit");
      assert.equal(await accountStore.consumeLimit(limitKey, 1, 600), true);
      assert.equal(await accountStore.consumeLimit(limitKey, 1, 600), false);
      await db.execute("UPDATE maestro_auth_limits SET expires_at = '2000-01-01' WHERE bucket_key = ?", [limitKey]);
      assert.equal(await accountStore.consumeLimit(limitKey, 1, 600), true);
      const [rows] = await db.query<import("mysql2/promise").RowDataPacket[]>("SELECT email_verified, role, password_hash FROM maestro_users");
      assert.equal(rows[0].email_verified, 1);
      assert.equal(rows[0].role, "member");
      assert.match(rows[0].password_hash, /^scrypt-v1\$/);
      await request("/api/auth/email-code", { data: { email: valid.email, purpose: "reset_password" } });
      const resetCode = mail.findLast(m => m.purpose === "reset_password")!.code;
      for (let i = 0; i < 5; i++) assert.equal((await request("/api/auth/reset-password", {
        data: { email: valid.email, code: resetCode === "000000" ? "111111" : "000000", password: "Abc237", confirmPassword: "Abc237" },
      })).status, 400);
      assert.equal((await request("/api/auth/reset-password", {
        data: { email: valid.email, code: resetCode, password: "Abc237", confirmPassword: "Abc237" },
      })).status, 400);
      await db.execute("UPDATE maestro_email_codes SET created_at = TIMESTAMPADD(SECOND, -61, UTC_TIMESTAMP(3)) WHERE user_id = ?", [user.id]);
      await request("/api/auth/email-code", { data: { email: valid.email, purpose: "reset_password" } });
      const newCode = mail.findLast(m => m.purpose === "reset_password")!.code;
      const open = await request("/api/auth/login", { data: { email: valid.email, password: valid.password } });
      const oldCookie = cookie(open);
      const oldPasswordHash = (await accountStore.findByEmail(valid.email))!.passwordHash;
      await db.execute("UPDATE maestro_email_codes SET expires_at = '2000-01-01' WHERE user_id = ?", [user.id]);
      assert.equal(await emailCodeStore.redeem(user.id, "reset_password", newCode, "never-saved"), false);
      await db.execute("UPDATE maestro_email_codes SET expires_at = TIMESTAMPADD(SECOND, 600, UTC_TIMESTAMP(3)) WHERE user_id = ?", [user.id]);
      const attempts = await Promise.all([1, 2].map(() => request("/api/auth/reset-password", {
        data: { email: valid.email, code: newCode, password: "Abc237", confirmPassword: "Abc237" },
      })));
      assert.deepEqual(attempts.map(r => r.status).sort(), [200, 400]);
      assert.equal((await request("/api/member/dashboard", { cookie: oldCookie })).status, 401);
      assert.equal(await accountStore.openSession(user.id, digest("stale-login"), undefined, oldPasswordHash), false);
      assert.equal((await request("/api/auth/login", { data: { email: valid.email, password: "Abc237" } })).status, 200);
    }, codes);
  } finally { await db.end(); }
});
