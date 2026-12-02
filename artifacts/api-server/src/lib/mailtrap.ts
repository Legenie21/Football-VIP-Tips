export type EmailPurpose = "verify_email" | "reset_password";
export type SendCodeEmail = (email: string, code: string, purpose: EmailPurpose) => Promise<void>;

export class MailDeliveryError extends Error {
  constructor() { super("Email delivery unavailable"); }
}

export function mailtrapConfig() {
  const token = process.env.MAILTRAP_API_TOKEN;
  const from = process.env.MAILTRAP_FROM_EMAIL?.trim();
  const name = process.env.MAILTRAP_FROM_NAME?.trim() || "teamprono";
  if (!token?.trim() || !from || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(from)) {
    throw new MailDeliveryError();
  }
  return { token, from, name };
}

// Transactional API only. Never fall back to a sandbox or log email bodies/codes.
export const sendCodeEmail: SendCodeEmail = async (email, code, purpose) => {
  const { token, from, name } = mailtrapConfig();
  const verify = purpose === "verify_email";
  const title = verify ? "Confirmez votre adresse e-mail" : "Réinitialisez votre mot de passe";
  const instruction = verify
    ? "Saisissez ce code sur teamprono pour confirmer votre adresse e-mail."
    : "Saisissez ce code sur teamprono avec votre nouveau mot de passe.";
  const warning = "Ce code est valable 10 minutes et ne peut être utilisé qu’une fois. Ne le communiquez à personne.";
  const ignore = "Si vous n’êtes pas à l’origine de cette demande, ignorez cet e-mail.";
  try {
    const response = await fetch("https://send.api.mailtrap.io/api/send", {
      method: "POST",
      signal: AbortSignal.timeout(12_000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "User-Agent": "teamprono/1.0" },
      body: JSON.stringify({
        from: { email: from, name }, to: [{ email }],
        subject: `${title} · teamprono`,
        text: `${title}\n\n${instruction}\n\n${code}\n\n${warning}\n\n${ignore}`,
        html: `<!doctype html><html lang="fr"><meta charset="utf-8"><body style="margin:0;background:#f4f7fb;font-family:Arial,sans-serif;color:#102441"><main style="max-width:480px;margin:32px auto;padding:32px;background:white"><p style="font-size:22px;font-weight:bold;color:#115dc9">teamprono</p><h1 style="font-size:24px">${title}</h1><p>${instruction}</p><p style="font-size:36px;letter-spacing:8px;font-weight:bold;color:#115dc9">${code}</p><p>${warning}</p><p style="font-size:12px;color:#536173">${ignore}</p></main></body></html>`,
        category: verify ? "Verification email" : "Mot de passe oublie",
      }),
    });
    if (!response.ok) { await response.body?.cancel(); throw new MailDeliveryError(); }
    const result = await response.json() as { success?: boolean };
    if (result.success !== true) throw new MailDeliveryError();
  } catch {
    // No provider body/error attached: it can contain the token, recipient or OTP.
    throw new MailDeliveryError();
  }
};
