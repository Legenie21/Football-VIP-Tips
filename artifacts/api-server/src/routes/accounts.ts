import { Router, type IRouter, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import { randomUUID } from "node:crypto";
import {
  RegisterAccountBody, LoginAccountBody, LoginAccountResponse,
  RequestEmailCodeBody, VerifyAccountEmailBody, ResetAccountPasswordBody,
  RegisterAccountResponse, RequestEmailCodeResponse, VerifyAccountEmailResponse, ResetAccountPasswordResponse,
  GetAccountSessionResponse, GetMemberDashboardResponse,
} from "@workspace/api-zod";
import { accountStore, sessionLifetimeSeconds, type AccountStore } from "../lib/account-store";
import {
  digest, dummyPasswordHash, hashPassword, newSessionToken, validSessionToken, verifyPassword,
} from "../lib/account-security";
import { EmailCodes, emailCodeStatus } from "../lib/email-codes";
import { MailDeliveryError } from "../lib/mailtrap";

const cookieName = "__Host-maestro_session";
const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/" };

function tokenFrom(req: Request): string | undefined {
  const token: unknown = req.cookies?.[cookieName];
  return validSessionToken(token) ? token : undefined;
}

// A non-simple header prevents cross-site form submissions. Exact origin checks
// also protect login/signup (including when the browser has no session yet).
export function trustedAccountOrigin(req: Request): boolean {
  if (req.get("X-Maestro-Action") !== "1") return false;
  const origin = req.get("Origin");
  if (!origin || origin === "null") return false;
  const configured = process.env.AUTH_PUBLIC_ORIGIN?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      return parsed.protocol === "https:" && !parsed.username && !parsed.password &&
        parsed.pathname === "/" && !parsed.search && !parsed.hash && origin === parsed.origin;
    } catch { return false; }
  }
  // This is the owner's actual production domain, not a caller-controlled Host.
  if (process.env.NODE_ENV === "production") return origin === "https://teamprono.com";
  try {
    const parsed = new URL(origin);
    return ["http:", "https:"].includes(parsed.protocol) && parsed.host === req.get("host");
  } catch { return false; }
}

export function createAccountRouter(store: AccountStore = accountStore, codes = new EmailCodes()): IRouter {
  const router: IRouter = Router();
  router.use(cookieParser());
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  });
  router.use((req, res, next) => {
    if (!req.path.startsWith("/auth/") || req.method !== "POST" || trustedAccountOrigin(req)) { next(); return; }
    res.status(403).json({ error: "Cette demande n’est pas autorisée. Rechargez la page puis réessayez." });
  });

  async function limited(req: Request, res: Response, action: string, maximum: number, seconds: number) {
    const allowed = await store.consumeLimit(digest(`${action}:ip:${req.ip ?? "unknown"}`), maximum, seconds);
    if (!allowed) {
      res.setHeader("Retry-After", String(seconds));
      res.status(429).json({ error: "Trop de tentatives. Veuillez patienter avant de réessayer." });
    }
    return !allowed;
  }

  router.post("/auth/register", async (req, res): Promise<void> => {
    const input = typeof req.body === "object" && req.body !== null ? {
      ...req.body,
      email: typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : req.body.email,
      username: typeof req.body.username === "string" ? req.body.username.trim() : req.body.username,
    } : req.body;
    const parsed = RegisterAccountBody.strict().safeParse(input);
    if (!parsed.success) {
      res.status(400).json({ error: "Indiquez un e-mail valide, un nom d’utilisateur de 3 à 30 caractères (lettres, chiffres, . _ -) et un mot de passe de 6 à 128 caractères." });
      return;
    }
    if (!/^[\x21-\x7e]+$/.test(parsed.data.email)) {
      res.status(400).json({ error: "Utilisez une adresse e-mail sans caractères accentués." }); return;
    }
    if (await limited(req, res, "signup", 10, 3600)) return;
    codes.checkConfiguration();
    const user = {
      id: randomUUID(), email: parsed.data.email, username: parsed.data.username,
      role: "member" as const, emailVerified: false, createdAt: new Date(),
    };
    try {
      await store.createAccount(
        { ...user, passwordHash: await hashPassword(parsed.data.password) },
      );
    } catch (error) {
      if ((error as { code?: string }).code === "ER_DUP_ENTRY") {
        res.status(409).json({ error: "Cette adresse e-mail ou ce nom d’utilisateur est déjà utilisé." });
        return;
      }
      throw error;
    }
    await codes.issue(user.id, user.email, "verify_email");
    res.status(201).json(RegisterAccountResponse.parse({
      ...emailCodeStatus, message: "Compte créé. Confirmez votre adresse e-mail avec le code reçu avant de vous connecter.",
    }));
  });

  router.post("/auth/login", async (req, res): Promise<void> => {
    const parsed = LoginAccountBody.strict().safeParse(
      typeof req.body === "object" && req.body !== null
        ? { ...req.body, email: typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : req.body.email }
        : req.body,
    );
    if (!parsed.success) {
      res.status(400).json({ error: "Indiquez votre adresse e-mail et votre mot de passe." }); return;
    }
    if (await limited(req, res, "login", 30, 600)) return;
    if (!await store.consumeLimit(digest(`login:email:${parsed.data.email}`), 10, 600)) {
      res.setHeader("Retry-After", "600");
      res.status(429).json({ error: "Trop de tentatives. Veuillez patienter avant de réessayer." }); return;
    }
    const account = await store.findByEmail(parsed.data.email);
    const matches = await verifyPassword(parsed.data.password, account?.passwordHash ?? dummyPasswordHash);
    if (!account || !matches) {
      res.status(401).json({ error: "E-mail ou mot de passe incorrect." }); return;
    }
    if (!account.emailVerified) {
      res.status(403).json({
        error: "Confirmez votre adresse e-mail avant de vous connecter.",
        code: "EMAIL_VERIFICATION_REQUIRED",
      }); return;
    }
    const token = newSessionToken();
    const old = tokenFrom(req);
    if (!await store.openSession(account.id, digest(token), old ? digest(old) : undefined, account.passwordHash)) {
      res.status(401).json({ error: "Votre compte a changé. Réessayez de vous connecter avec votre mot de passe actuel." }); return;
    }
    const { passwordHash: _passwordHash, ...user } = account;
    res.cookie(cookieName, token, { ...cookieOptions, maxAge: sessionLifetimeSeconds * 1000 });
    res.json(LoginAccountResponse.parse({ user }));
  });

  const normalizeEmail = (body: unknown) => typeof body === "object" && body !== null
    ? { ...body, email: typeof (body as { email?: unknown }).email === "string"
      ? (body as { email: string }).email.trim().toLowerCase() : (body as { email?: unknown }).email }
    : body;

  router.post("/auth/email-code", async (req, res): Promise<void> => {
    const parsed = RequestEmailCodeBody.strict().safeParse(normalizeEmail(req.body));
    if (!parsed.success) { res.status(400).json({ error: "Indiquez une adresse e-mail valide." }); return; }
    if (await limited(req, res, "email-send", 20, 3600)) return;
    if (!await store.consumeLimit(digest(`email-send:${parsed.data.purpose}:${parsed.data.email}`), 5, 3600)) {
      res.setHeader("Retry-After", "3600");
      res.status(429).json({ error: "Trop de demandes de code. Réessayez dans une heure." }); return;
    }
    codes.checkConfiguration();
    const account = await store.findByEmail(parsed.data.email);
    if (account && (parsed.data.purpose === "reset_password" || !account.emailVerified)) {
      await codes.issue(account.id, account.email, parsed.data.purpose);
    }
    res.json(RequestEmailCodeResponse.parse(emailCodeStatus));
  });

  router.post("/auth/verify-email", async (req, res): Promise<void> => {
    const parsed = VerifyAccountEmailBody.strict().safeParse(normalizeEmail(req.body));
    if (!parsed.success) { res.status(400).json({ error: "Indiquez votre e-mail et le code à 6 chiffres." }); return; }
    if (await limited(req, res, "email-verify", 30, 600)) return;
    const account = await store.findByEmail(parsed.data.email);
    if (!account || account.emailVerified || !await codes.store.redeem(account.id, "verify_email", parsed.data.code)) {
      res.status(400).json({ error: "Code invalide, expiré ou déjà utilisé. Demandez un nouveau code si nécessaire." }); return;
    }
    res.json(VerifyAccountEmailResponse.parse({ message: "Adresse e-mail confirmée. Vous pouvez maintenant vous connecter." }));
  });

  router.post("/auth/reset-password", async (req, res): Promise<void> => {
    const parsed = ResetAccountPasswordBody.strict().safeParse(normalizeEmail(req.body));
    if (!parsed.success || parsed.data.password !== parsed.data.confirmPassword) {
      res.status(400).json({ error: "Indiquez un code à 6 chiffres et deux mots de passe identiques de 6 à 128 caractères." }); return;
    }
    if (await limited(req, res, "password-reset", 20, 600)) return;
    const account = await store.findByEmail(parsed.data.email);
    if (!account || !await codes.store.redeem(account.id, "reset_password", parsed.data.code, await hashPassword(parsed.data.password))) {
      res.status(400).json({ error: "Code invalide, expiré ou déjà utilisé. Demandez un nouveau code si nécessaire." }); return;
    }
    res.clearCookie(cookieName, cookieOptions);
    res.json(ResetAccountPasswordResponse.parse({ message: "Mot de passe modifié. Reconnectez-vous avec votre nouveau mot de passe." }));
  });

  router.get("/auth/session", async (req, res): Promise<void> => {
    const token = tokenFrom(req);
    const user = token ? await store.readSession(digest(token)) : null;
    if (token && !user) res.clearCookie(cookieName, cookieOptions);
    res.json(GetAccountSessionResponse.parse({ user }));
  });

  router.post("/auth/logout", async (req, res): Promise<void> => {
    const token = tokenFrom(req);
    if (token) await store.revokeSession(digest(token));
    res.clearCookie(cookieName, cookieOptions);
    res.status(204).end();
  });

  router.get("/member/dashboard", async (req, res): Promise<void> => {
    const token = tokenFrom(req);
    const user = token ? await store.readSession(digest(token)) : null;
    if (!user) {
      res.clearCookie(cookieName, cookieOptions);
      res.status(401).json({ error: "Connectez-vous pour accéder à votre tableau de bord." }); return;
    }
    res.json(GetMemberDashboardResponse.parse({ user }));
  });

  router.use((error: unknown, req: Request, res: Response, _next: (error?: unknown) => void) => {
    if (error instanceof MailDeliveryError) {
      req.log?.warn("Envoi Mailtrap indisponible");
      res.status(503).json({
        code: "EMAIL_DELIVERY_UNAVAILABLE",
        error: "L’envoi du code a échoué. Si le compte vient d’être créé, utilisez « Confirmer mon adresse e-mail » pour réessayer sans refaire l’inscription.",
      }); return;
    }
    // Never log SQL statements, parameters, passwords, cookies or raw DB errors.
    const code = (error as { code?: string })?.code;
    const safe = ["ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND", "ER_ACCESS_DENIED_ERROR", "ER_BAD_DB_ERROR", "ER_NO_SUCH_TABLE"];
    req.log?.warn({ code: code && safe.includes(code) ? code : "AUTH_STORAGE_ERROR" }, "Stockage des comptes indisponible");
    res.status(503).json({
      error: "Le service des comptes est temporairement indisponible. Vérifiez la configuration de la base et la création des tables dans Plesk.",
      code: "AUTH_STORAGE_UNAVAILABLE",
    });
  });
  return router;
}

export default createAccountRouter();
