import { Router, type IRouter, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import cookieParser from "cookie-parser";
import type { AccountUser } from "@workspace/api-zod";
import {
  CreatePaymentRequestBody, CreatePaymentRequestResponse, CreatePredictionBody, CreatePredictionResponse,
  DeletePredictionParams, GetAdminMembershipsResponse, GetAdminPaymentRequestsQueryParams,
  GetAdminPaymentRequestsResponse, GetAdminPredictionsResponse, GetAdminSummaryResponse, GetAdminUsersResponse,
  GetMembershipResponse, GetMyPaymentRequestsResponse, GetPaymentInstructionsResponse, GetPredictionsQueryParams,
  GetPredictionsResponse, GetSummaryResponse, ManageAdminMembershipBody, ManageAdminMembershipParams,
  ManageAdminMembershipResponse, ReviewPaymentRequestBody, ReviewPaymentRequestParams, ReviewPaymentRequestResponse,
  UpdateAdminUserBody, UpdateAdminUserParams, UpdateAdminUserResponse, UpdatePaymentInstructionsBody,
  UpdatePaymentInstructionsResponse, UpdatePredictionBody, UpdatePredictionParams, UpdatePredictionResponse,
  SendAdminEmailVerificationParams, SendAdminEmailVerificationResponse,
} from "@workspace/api-zod";
import { accountStore, type AccountStore } from "../lib/account-store";
import { digest, validSessionToken } from "../lib/account-security";
import { trustedAccountOrigin } from "./accounts";
import { EmailCodes, emailCodeStatus } from "../lib/email-codes";
import { MailDeliveryError } from "../lib/mailtrap";
import {
  businessStore, membershipIsActive, type AdminUserRecord, type BusinessStore, type MembershipRecord,
  type PaymentRequestRecord, type PaymentSettings, type PredictionRecord,
} from "../lib/business-store";

const cookieName = "__Host-maestro_session";

export function cameroonDayBounds(now = new Date()): [Date, Date] {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Douala", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const start = new Date(`${day}T00:00:00+01:00`);
  return [start, new Date(start.getTime() + 24 * 60 * 60 * 1000)];
}

const publicPrediction = (p: PredictionRecord) => ({ ...p, locked: false });

function membershipStatus(m: MembershipRecord | null, now = new Date()) {
  if (!m) return "inactive" as const;
  if (m.suspendedAt) return "suspended" as const;
  return membershipIsActive(m, now) ? ("active" as const) : ("expired" as const);
}
function adminMembership(m: MembershipRecord) {
  const status = membershipStatus(m);
  return { ...m, status: status === "inactive" ? "expired" as const : status };
}
function adminUser(u: AdminUserRecord) {
  return {
    id: u.id, email: u.email, username: u.username, role: u.role, createdAt: u.createdAt, emailVerified: u.emailVerified,
    membershipStatus: membershipStatus(u.membership), membershipExpiresAt: u.membership?.expiresAt ?? null,
  };
}
function adminPayment(p: PaymentRequestRecord) {
  const { reviewedBy: _reviewedBy, ...rest } = p;
  return rest;
}
function memberPayment(p: PaymentRequestRecord) {
  const { reviewedBy: _r, userId: _u, username: _n, email: _e, ...rest } = p;
  return rest;
}
function instructions(s: PaymentSettings) {
  return {
    ...s,
    configured: Boolean(s.operator && s.walletNumber && s.walletName && s.instructions),
  };
}

const wrap = (handler: (req: Request, res: Response, next: NextFunction) => Promise<void>): RequestHandler =>
  (req, res, next) => { handler(req, res, next).catch(next); };

export function createBusinessRouter(store: BusinessStore = businessStore, accounts: AccountStore = accountStore, codes = new EmailCodes()): IRouter {
  const router: IRouter = Router();
  router.use(cookieParser());

  async function currentUser(req: Request, res: Response): Promise<AccountUser | null> {
    if (res.locals.accountUser !== undefined) return res.locals.accountUser as AccountUser | null;
    const token: unknown = req.cookies?.[cookieName];
    const user = validSessionToken(token) ? await accounts.readSession(digest(token)) : null;
    res.locals.accountUser = user;
    return user;
  }

  const needUser: RequestHandler = wrap(async (req, res, next) => {
    if (!await currentUser(req, res)) { res.status(401).json({ error: "Connectez-vous pour continuer." }); return; }
    next();
  });

  const needAdmin: RequestHandler = wrap(async (req, res, next) => {
    const user = await currentUser(req, res);
    if (!user) { res.status(401).json({ error: "Connectez-vous pour continuer." }); return; }
    if (user.role !== "admin") { res.status(403).json({ error: "Accès réservé à l’administration." }); return; }
    next();
  });

  router.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    // State-changing calls require the same anti-CSRF proof as the account forms.
    if (["POST", "PATCH", "PUT", "DELETE"].includes(req.method) && !trustedAccountOrigin(req)) {
      res.status(403).json({ error: "Cette demande n’est pas autorisée. Rechargez la page puis réessayez." }); return;
    }
    next();
  });

  // ----- Public and member routes -----
  router.get("/summary", wrap(async (_req, res) => {
    const [start, end] = cameroonDayBounds();
    const [today, settled] = await Promise.all([
      store.listPredictions({ from: start, to: end }),
      store.listPredictions({ settledOnly: true }),
    ]);
    const decided = settled.filter((p) => p.status === "won" || p.status === "lost");
    const wins = decided.filter((p) => p.status === "won").length;
    res.json(GetSummaryResponse.parse({
      todayCount: today.length,
      freeTodayCount: today.filter((p) => p.tier === "free").length,
      vipTodayCount: today.filter((p) => p.tier === "vip").length,
      settledCount: decided.length,
      hitRate: decided.length ? Math.round((wins / decided.length) * 1000) / 10 : 0,
      latestResults: settled.filter((p) => p.tier === "free").slice(0, 5).map(publicPrediction),
    }));
  }));

  router.get("/predictions", wrap(async (req, res) => {
    const query = GetPredictionsQueryParams.safeParse(req.query);
    if (!query.success) { res.status(400).json({ error: "Filtre invalide." }); return; }
    const user = await currentUser(req, res);
    const vip = Boolean(user && (user.role === "admin" || membershipIsActive(await store.getMembership(user.id))));
    if (query.data.tier === "vip" && !vip) { res.status(403).json({ error: "Un abonnement VIP actif est nécessaire." }); return; }
    const rows = await store.listPredictions({ tier: vip ? query.data.tier : "free", status: query.data.status });
    res.json(GetPredictionsResponse.parse(rows.map(publicPrediction)));
  }));

  router.get("/payment-instructions", wrap(async (_req, res) => {
    res.json(GetPaymentInstructionsResponse.parse(instructions(await store.getSettings())));
  }));

  router.get("/membership", needUser, wrap(async (req, res) => {
    const user = (await currentUser(req, res))!;
    const [m, settings] = await Promise.all([store.getMembership(user.id), store.getSettings()]);
    res.json(GetMembershipResponse.parse({
      active: membershipIsActive(m), status: membershipStatus(m),
      startsAt: m?.startsAt ?? null, expiresAt: m?.expiresAt ?? null, suspendedAt: m?.suspendedAt ?? null,
      monthlyPrice: settings.monthlyPrice, currency: settings.currency,
    }));
  }));

  router.get("/payment-requests", needUser, wrap(async (req, res) => {
    const user = (await currentUser(req, res))!;
    const rows = await store.listPaymentRequests({ userId: user.id });
    res.json(GetMyPaymentRequestsResponse.parse(rows.map(memberPayment)));
  }));

  router.post("/payment-requests", needUser, wrap(async (req, res) => {
    const parsed = CreatePaymentRequestBody.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Indiquez l’opérateur et une référence de 4 à 120 caractères." }); return; }
    const settings = instructions(await store.getSettings());
    if (!settings.configured || settings.operator !== parsed.data.operator) {
      res.status(400).json({ error: "Ce moyen de paiement n’est pas configuré." }); return;
    }
    const user = (await currentUser(req, res))!;
    const created = await store.createPaymentRequest({
      userId: user.id, operator: parsed.data.operator, transactionReference: parsed.data.transactionReference.trim(),
      amount: settings.monthlyPrice, currency: settings.currency,
    });
    if (!created) { res.status(409).json({ error: "Cette référence de transaction a déjà été soumise." }); return; }
    res.status(201).json(CreatePaymentRequestResponse.parse(memberPayment(created)));
  }));

  // ----- Administration (role = admin, checked on every request) -----
  const admin = Router();
  admin.use(needAdmin);

  admin.get("/summary", wrap(async (_req, res) => {
    const [start, end] = cameroonDayBounds();
    const [all, users, pending] = await Promise.all([
      store.listPredictions({}), store.listUsers(), store.listPaymentRequests({ status: "pending" }),
    ]);
    const decided = all.filter((p) => p.status === "won" || p.status === "lost");
    const wins = decided.filter((p) => p.status === "won").length;
    res.json(GetAdminSummaryResponse.parse({
      totalPredictions: all.length,
      todayPredictions: all.filter((p) => p.kickoffAt >= start && p.kickoffAt < end).length,
      activeMembers: users.filter((u) => membershipIsActive(u.membership)).length,
      pendingPayments: pending.length,
      hitRate: decided.length ? Math.round((wins / decided.length) * 1000) / 10 : 0,
      totalMembers: users.length,
    }));
  }));

  admin.get("/predictions", wrap(async (_req, res) => {
    res.json(GetAdminPredictionsResponse.parse((await store.listPredictions({})).map(publicPrediction)));
  }));

  admin.post("/predictions", wrap(async (req, res) => {
    const parsed = CreatePredictionBody.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Vérifiez les champs du pronostic." }); return; }
    const d = parsed.data;
    const created = await store.createPrediction({
      homeTeam: d.homeTeam.trim(), awayTeam: d.awayTeam.trim(), league: d.league.trim(), kickoffAt: new Date(d.kickoffAt),
      tier: d.tier, market: d.market.trim(), selection: d.selection.trim(), odds: d.odds ?? null,
      confidence: d.confidence ?? null, analysis: d.analysis?.trim() || null,
    });
    res.status(201).json(CreatePredictionResponse.parse(publicPrediction(created)));
  }));

  admin.patch("/predictions/:id", wrap(async (req, res) => {
    const params = UpdatePredictionParams.safeParse(req.params);
    const parsed = UpdatePredictionBody.safeParse(req.body);
    if (!params.success || !parsed.success) { res.status(400).json({ error: "Modification invalide." }); return; }
    const d = parsed.data;
    const updated = await store.updatePrediction(params.data.id, {
      ...d,
      kickoffAt: d.kickoffAt ? new Date(d.kickoffAt) : undefined,
      homeTeam: d.homeTeam?.trim(), awayTeam: d.awayTeam?.trim(), league: d.league?.trim(),
      market: d.market?.trim(), selection: d.selection?.trim(),
      analysis: d.analysis === undefined ? undefined : d.analysis?.trim() || null,
    });
    if (!updated) { res.status(404).json({ error: "Pronostic introuvable." }); return; }
    res.json(UpdatePredictionResponse.parse(publicPrediction(updated)));
  }));

  admin.delete("/predictions/:id", wrap(async (req, res) => {
    const params = DeletePredictionParams.safeParse(req.params);
    if (!params.success) { res.status(400).json({ error: "Identifiant invalide." }); return; }
    if (!await store.deletePrediction(params.data.id)) { res.status(404).json({ error: "Pronostic introuvable." }); return; }
    res.status(204).end();
  }));

  admin.get("/payment-requests", wrap(async (req, res) => {
    const query = GetAdminPaymentRequestsQueryParams.safeParse(req.query);
    if (!query.success) { res.status(400).json({ error: "Filtre invalide." }); return; }
    const rows = await store.listPaymentRequests({ status: query.data.status });
    res.json(GetAdminPaymentRequestsResponse.parse(rows.map(adminPayment)));
  }));

  admin.patch("/payment-requests/:id", wrap(async (req, res) => {
    const params = ReviewPaymentRequestParams.safeParse(req.params);
    const parsed = ReviewPaymentRequestBody.safeParse(req.body);
    if (!params.success || !parsed.success) { res.status(400).json({ error: "Décision invalide." }); return; }
    const reviewer = (await currentUser(req, res))!;
    const result = await store.reviewPaymentRequest(
      params.data.id, parsed.data.status, parsed.data.adminNote?.trim() || null, reviewer.id, new Date(),
    );
    if (result.kind === "missing") { res.status(404).json({ error: "Demande introuvable." }); return; }
    if (result.kind === "already-reviewed") { res.status(409).json({ error: "Cette demande a déjà été traitée." }); return; }
    res.json(ReviewPaymentRequestResponse.parse(adminPayment(result.request)));
  }));

  admin.patch("/payment-instructions", wrap(async (req, res) => {
    const parsed = UpdatePaymentInstructionsBody.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Vérifiez les coordonnées de paiement." }); return; }
    const d = parsed.data;
    const saved = await store.updateSettings({
      operator: d.operator, walletNumber: d.walletNumber.trim(), walletName: d.walletName.trim(),
      instructions: d.instructions.trim(), monthlyPrice: d.monthlyPrice,
    });
    res.json(UpdatePaymentInstructionsResponse.parse(instructions(saved)));
  }));

  admin.get("/memberships", wrap(async (_req, res) => {
    res.json(GetAdminMembershipsResponse.parse((await store.listMemberships()).map(adminMembership)));
  }));

  admin.patch("/memberships/:userId", wrap(async (req, res) => {
    const params = ManageAdminMembershipParams.safeParse(req.params);
    const parsed = ManageAdminMembershipBody.safeParse(req.body);
    if (!params.success || !parsed.success) { res.status(400).json({ error: "Action invalide." }); return; }
    const action = parsed.data.action === "extend"
      ? { action: "extend" as const, months: parsed.data.months ?? 1 }
      : { action: parsed.data.action };
    const updated = await store.manageMembership(params.data.userId, action, new Date());
    if (!updated) { res.status(404).json({ error: "Membre ou abonnement introuvable." }); return; }
    res.json(ManageAdminMembershipResponse.parse(adminMembership(updated)));
  }));

  admin.get("/users", wrap(async (_req, res) => {
    res.json(GetAdminUsersResponse.parse((await store.listUsers()).map(adminUser)));
  }));

  admin.patch("/users/:userId", wrap(async (req, res) => {
    const params = UpdateAdminUserParams.safeParse(req.params);
    const parsed = UpdateAdminUserBody.strict().safeParse(req.body);
    if (!params.success || !parsed.success) { res.status(400).json({ error: "Rôle invalide." }); return; }
    const me = (await currentUser(req, res))!;
    if (me.id === params.data.userId && parsed.data.role !== "admin") {
      res.status(400).json({ error: "Vous ne pouvez pas retirer vos propres droits d’administration." }); return;
    }
    const result = await store.updateUserRole(params.data.userId, parsed.data.role);
    if (result.kind === "missing") { res.status(404).json({ error: "Compte introuvable." }); return; }
    if (result.kind === "last-admin") { res.status(400).json({ error: "Le site doit garder au moins un administrateur." }); return; }
    res.json(UpdateAdminUserResponse.parse(adminUser(result.user)));
  }));

  admin.post("/users/:userId/email-verification", wrap(async (req, res) => {
    const params = SendAdminEmailVerificationParams.safeParse(req.params);
    if (!params.success) { res.status(400).json({ error: "Compte invalide." }); return; }
    const target = (await store.listUsers()).find(u => u.id === params.data.userId);
    if (!target) { res.status(404).json({ error: "Compte introuvable." }); return; }
    const actor = await currentUser(req, res);
    if (!await accounts.consumeLimit(digest(`admin-email:${actor!.id}`), 20, 3600) ||
        !await accounts.consumeLimit(digest(`email-send:verify_email:${target.email}`), 5, 3600)) {
      res.setHeader("Retry-After", "3600");
      res.status(429).json({ error: "Trop de demandes. Réessayez dans une heure." }); return;
    }
    if (!target.emailVerified) await codes.issue(target.id, target.email, "verify_email");
    res.json(SendAdminEmailVerificationResponse.parse(emailCodeStatus));
  }));
  router.use("/admin", admin);

  router.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof MailDeliveryError) {
      res.status(503).json({ error: "L’envoi Mailtrap a échoué. Vérifiez la configuration d’envoi dans Plesk.", code: "EMAIL_DELIVERY_UNAVAILABLE" }); return;
    }
    // Never log SQL, parameters, cookies or raw database errors.
    const code = (error as { code?: string })?.code;
    const safe = ["ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND", "ER_ACCESS_DENIED_ERROR", "ER_BAD_DB_ERROR", "ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"];
    req.log?.warn({ code: code && safe.includes(code) ? code : "BUSINESS_STORAGE_ERROR" }, "Stockage des pronostics indisponible");
    res.status(503).json({
      error: code === "ER_NO_SUCH_TABLE"
        ? "Les tables des pronostics et abonnements n’existent pas encore. Exécutez le script SQL 002 dans phpMyAdmin."
        : "Le service des pronostics est temporairement indisponible.",
      code: "BUSINESS_STORAGE_UNAVAILABLE",
    });
  });
  return router;
}

export default createBusinessRouter();
