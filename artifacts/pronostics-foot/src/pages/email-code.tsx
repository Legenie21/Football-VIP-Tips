import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { useRequestEmailCode, useVerifyAccountEmail, useResetAccountPassword } from '@workspace/api-client-react';
import { BrandLogo } from '@/components/brand-logo';
import { apiErrorCode, maestroActionRequest } from '@/lib/auth-provider';
import { usePageMeta } from './page-meta';

type Purpose = 'verify_email' | 'reset_password';
const emailKey = 'teamprono-pending-email';
export function rememberPendingEmail(email: string) {
  try { sessionStorage.setItem(emailKey, email.trim()); } catch { /* Browser storage can be disabled. */ }
}
function rememberedEmail() {
  try { return sessionStorage.getItem(emailKey) ?? ''; } catch { return ''; }
}
function lastSend(purpose: Purpose, email: string) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(`teamprono-code-${purpose}`) ?? 'null');
    return saved?.email === email.trim().toLowerCase() && typeof saved?.time === 'number' ? saved.time : 0;
  } catch { return 0; }
}
export function rememberCodeSent(purpose: Purpose, email: string) {
  rememberPendingEmail(email);
  try { sessionStorage.setItem(`teamprono-code-${purpose}`, JSON.stringify({ email: email.trim().toLowerCase(), time: Date.now() })); } catch { /* No dependency on storage. */ }
}

export function EmailCodePage({ purpose }: { purpose: Purpose }) {
  const verify = purpose === 'verify_email';
  const title = verify ? 'Confirmer mon adresse e-mail' : 'Mot de passe oublié';
  usePageMeta(`${title} · teamprono`, verify ? 'Confirmez votre adresse avec le code reçu par e-mail.' : 'Réinitialisez votre mot de passe avec un code envoyé par e-mail.');
  const search = useSearch();
  const redirect = new URLSearchParams(search).get('redirect');
  const nextQuery = redirect && ['/', '/dashboard', '/vip', '/admin'].includes(redirect) ? `&redirect=${encodeURIComponent(redirect)}` : '';
  const [, navigate] = useLocation();
  const qc = useQueryClient();
  const [email, setEmail] = useState(rememberedEmail);
  const [sentAt, setSentAt] = useState(() => lastSend(purpose, rememberedEmail()));
  const [now, setNow] = useState(Date.now);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const send = useRequestEmailCode({ request: maestroActionRequest });
  const confirm = useVerifyAccountEmail({ request: maestroActionRequest });
  const reset = useResetAccountPassword({ request: maestroActionRequest });
  const busy = send.isPending || confirm.isPending || reset.isPending;
  const wait = Math.max(0, Math.ceil((sentAt + 60_000 - now) / 1000));
  const codeVisible = verify || sentAt > 0;
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  async function sendCode() {
    setError(''); setNotice('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError('Indiquez une adresse e-mail valide.'); return; }
    try {
      const result = await send.mutateAsync({ data: { email: email.trim(), purpose } });
      rememberCodeSent(purpose, email);
      setSentAt(Date.now()); setNow(Date.now()); setCode('');
      setNotice(result.message);
    } catch (e) { setError(apiErrorCode(e) ?? 'Impossible d’envoyer le code. Vérifiez votre connexion et réessayez.'); }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!codeVisible) { await sendCode(); return; }
    setError(''); setNotice('');
    if (!email.trim() || !/^\d{6}$/.test(code)) { setError('Indiquez votre adresse e-mail et le code à 6 chiffres reçu.'); return; }
    if (!verify && (password.length < 6 || password.length > 128 || password !== confirmation)) {
      setError('Saisissez deux mots de passe identiques, de 6 à 128 caractères.'); return;
    }
    try {
      if (verify) {
        await confirm.mutateAsync({ data: { email: email.trim(), code } });
      } else {
        await reset.mutateAsync({ data: { email: email.trim(), code, password, confirmPassword: confirmation } });
        qc.clear(); // The server revoked all sessions, including this browser.
      }
      try { sessionStorage.removeItem(`teamprono-code-${purpose}`); } catch { /* optional */ }
      setCode(''); setPassword(''); setConfirmation('');
      navigate(`/sign-in?${verify ? 'emailVerified=1' : 'passwordReset=1'}${nextQuery}`);
    } catch (e) { setError(apiErrorCode(e) ?? 'La demande a échoué. Vérifiez votre connexion et réessayez.'); }
  }
  return <div className="min-h-[100dvh] bg-[hsl(var(--background))] text-[hsl(var(--foreground))]">
    <main className="page-shell flex min-h-[100dvh] flex-col justify-center py-10">
      <Link href="/" className="mx-auto mb-6 inline-flex" aria-label="Accueil teamprono"><BrandLogo className="h-24 w-24" /></Link>
      <section className="surface mx-auto w-full max-w-[440px] p-6 sm:p-8" aria-labelledby="code-title">
        <p className="eyebrow">Sécurité du compte</p>
        <h1 id="code-title" className="display-font mt-2 text-2xl font-bold">{title}</h1>
        <p className="mt-3 text-sm leading-6 text-[hsl(var(--muted-foreground))]">{verify
          ? 'Votre adresse doit être confirmée avant la connexion. Saisissez le code reçu ou demandez-en un nouveau.'
          : 'Recevez un code par e-mail pour choisir un nouveau mot de passe.'} Les codes expirent après 10 minutes.</p>
        {(notice || (sentAt > 0 && verify)) && <p role="status" className="mt-4 rounded-xl bg-[hsl(var(--secondary))] p-3 text-sm">{notice || 'Un code a été demandé pour cette adresse. Consultez votre boîte de réception et vos courriers indésirables.'}</p>}
        {error && <p role="alert" className="mt-4 rounded-xl border border-[hsl(var(--destructive))] p-3 text-sm">{error}</p>}
        <form className="mt-6 space-y-4" onSubmit={submit} aria-busy={busy}>
          <div><label htmlFor="code-email" className="mb-1.5 block text-xs font-bold">Adresse e-mail</label>
            <input id="code-email" type="email" autoComplete="email" required maxLength={254} className="input-field" disabled={busy} value={email}
              onChange={(e) => { setEmail(e.target.value); setCode(''); setSentAt(lastSend(purpose, e.target.value)); setNotice(''); }} /></div>
          {codeVisible && <>
            <div><label htmlFor="email-code" className="mb-1.5 block text-xs font-bold">Code à 6 chiffres</label>
              <input id="email-code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required className="input-field tracking-[.3em]" disabled={busy} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} /></div>
            {!verify && <>
              <div><label htmlFor="new-password" className="mb-1.5 block text-xs font-bold">Nouveau mot de passe</label>
                <input id="new-password" type={show ? 'text' : 'password'} autoComplete="new-password" minLength={6} maxLength={128} required className="input-field" disabled={busy} value={password} onChange={(e) => setPassword(e.target.value)} />
                <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">6 à 128 caractères.</p></div>
              <div><label htmlFor="new-password-confirm" className="mb-1.5 block text-xs font-bold">Confirmer le nouveau mot de passe</label>
                <input id="new-password-confirm" type={show ? 'text' : 'password'} autoComplete="new-password" minLength={6} maxLength={128} required className="input-field" disabled={busy} value={confirmation} onChange={(e) => setConfirmation(e.target.value)} /></div>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />Afficher les mots de passe</label>
            </>}
          </>}
          <button className="btn-primary w-full" type="submit" disabled={busy}>{busy ? 'Veuillez patienter…' : !codeVisible ? 'Recevoir un code' : verify ? 'Confirmer mon adresse' : 'Enregistrer le nouveau mot de passe'}</button>
        </form>
        {codeVisible && <button type="button" className="btn-quiet mt-4 w-full text-xs" disabled={busy || wait > 0} onClick={() => void sendCode()}>{wait > 0 ? `Renvoyer dans ${wait} s` : sentAt ? 'Renvoyer un code' : 'Envoyer un code'}</button>}
        <p className="mt-5 border-t border-[hsl(var(--border))] pt-4 text-center text-xs"><Link href="/sign-in" className="font-bold text-[hsl(var(--primary))]">Retour à la connexion</Link></p>
      </section>
    </main>
  </div>;
}
