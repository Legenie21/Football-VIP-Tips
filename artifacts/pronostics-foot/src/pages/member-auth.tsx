import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Redirect, useLocation, useSearch } from 'wouter';
import { ArrowRight, CircleAlert, Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { BrandLogo } from '@/components/brand-logo';
import { useLoginAccount, useRegisterAccount } from '@workspace/api-client-react';
import { apiErrorCode, apiErrorStatus, maestroActionRequest, useAppAuth } from '@/lib/auth-provider';
import { usePageMeta } from './page-meta';
import { rememberCodeSent, rememberPendingEmail } from './email-code';

type Mode = 'signin' | 'signup';
type Errors = Partial<Record<'email' | 'username' | 'password' | 'confirmPassword' | 'form', string>>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,30}$/;

function safeRedirect(search: string) {
  const value = new URLSearchParams(search).get('redirect');
  return value && ['/', '/dashboard', '/vip', '/admin'].includes(value) ? value : '/dashboard';
}

function validate(mode: Mode, email: string, username: string, password: string, confirmPassword: string): Errors {
  const e: Errors = {};
  if (!email.trim()) e.email = 'Indiquez votre adresse e-mail.';
  else if (email.trim().length > 254 || !EMAIL_RE.test(email.trim())) e.email = 'Adresse e-mail invalide.';
  if (mode === 'signup') {
    if (!username) e.username = 'Choisissez un nom d’utilisateur.';
    else if (!USERNAME_RE.test(username)) e.username = 'De 3 à 30 caractères : lettres sans accent, chiffres, point, tiret ou tiret bas.';
    if (password.length < 6) e.password = 'Au moins 6 caractères.';
    else if (password.length > 128) e.password = '128 caractères maximum.';
    if (!confirmPassword) e.confirmPassword = 'Confirmez votre mot de passe.';
    else if (confirmPassword !== password) e.confirmPassword = 'Les deux mots de passe ne correspondent pas.';
  } else if (!password) e.password = 'Indiquez votre mot de passe.';
  else if (password.length > 128) e.password = '128 caractères maximum.';
  return e;
}

function serverErrors(mode: Mode, error: unknown): Errors {
  const status = apiErrorStatus(error);
  const code = (apiErrorCode(error) ?? '').toLowerCase();
  if (status === 409) {
    if (code.includes('user')) return { username: 'Ce nom d’utilisateur est déjà pris.' };
    if (code.includes('mail')) return { email: 'Un compte existe déjà avec cette adresse. Connectez-vous plutôt.' };
    return { form: 'Cette adresse e-mail ou ce nom d’utilisateur est déjà utilisé.' };
  }
  if (status === 401) return { form: 'E-mail ou mot de passe incorrect.' };
  if (status === 400) return { form: mode === 'signup' ? 'Certaines informations ne sont pas acceptées. Vérifiez les champs puis réessayez.' : 'Les informations envoyées sont invalides.' };
  if (status === 403) return { form: 'Requête refusée par sécurité. Rechargez la page puis réessayez.' };
  if (status === 429) return { form: 'Trop de tentatives. Patientez quelques minutes avant de réessayer.' };
  if (status === 503) return { form: apiErrorCode(error) ?? 'Le service est momentanément indisponible. Réessayez plus tard.' };
  if (status === null) return { form: 'Impossible de joindre le serveur. Vérifiez votre connexion.' };
  return { form: 'Une erreur inattendue est survenue. Réessayez dans un instant.' };
}

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return <div>
    <label htmlFor={id} className="mb-1.5 block text-xs font-bold">{label}</label>
    {children}
    {error ? <p id={`${id}-error`} role="alert" className="mt-1.5 flex items-start gap-1.5 text-xs text-[hsl(var(--destructive))] arrive" data-testid={`error-${id}`}><CircleAlert size={13} className="mt-0.5 shrink-0" />{error}</p>
      : hint ? <p id={`${id}-hint`} className="mt-1.5 text-[11px] text-[hsl(var(--muted-foreground))]">{hint}</p> : null}
  </div>;
}

export function MemberAuthPage({ mode }: { mode: Mode }) {
  const signup = mode === 'signup';
  usePageMeta(
    signup ? 'Inscription · teamprono' : 'Connexion · teamprono',
    signup ? 'Créez votre compte teamprono avec un e-mail, un nom d’utilisateur et un mot de passe.' : 'Connectez-vous à votre espace membre teamprono avec votre e-mail et votre mot de passe.',
  );
  const auth = useAppAuth();
  const search = useSearch();
  const [, setLocation] = useLocation();
  const target = safeRedirect(search);
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [show, setShow] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [touched, setTouched] = useState(false);
  const [done, setDone] = useState(false);
  const register = useRegisterAccount({ request: maestroActionRequest });
  const login = useLoginAccount({ request: maestroActionRequest });
  const pending = register.isPending || login.isPending || done;
  const formErrorRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setErrors({}); setTouched(false); setPassword(''); setConfirmPassword(''); setShowConfirmation(false); }, [mode]);
  useEffect(() => { if (errors.form) formErrorRef.current?.focus(); }, [errors.form]);

  if (auth.isSignedIn && !done) return <Redirect to={target} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    const local = validate(mode, email, username, password, confirmPassword);
    setErrors(local);
    if (Object.keys(local).length) return;
    try {
      rememberPendingEmail(email);
      if (signup) {
        await register.mutateAsync({ data: { email: email.trim(), username, password } });
        rememberCodeSent('verify_email', email);
        setPassword(''); setConfirmPassword('');
        setLocation(`/verify-email?redirect=${encodeURIComponent(target)}`);
        return;
      }
      const result = await login.mutateAsync({ data: { email: email.trim(), password } });
      setDone(true);
      auth.completeAuthentication?.(result.user);
      setLocation(target);
    } catch (error) {
      const data = (error as { data?: { code?: string } })?.data;
      if (!signup && data?.code === 'EMAIL_VERIFICATION_REQUIRED') {
        setPassword('');
        setLocation(`/verify-email?redirect=${encodeURIComponent(target)}`);
        return;
      }
      setErrors(serverErrors(mode, error));
    }
  }
  const live = (next: Partial<{ email: string; username: string; password: string; confirmPassword: string }>) => {
    if (!touched) return;
    const v = validate(mode, next.email ?? email, next.username ?? username, next.password ?? password, next.confirmPassword ?? confirmPassword);
    setErrors((prev) => ({ ...v, form: prev.form }));
  };
  const pwLen = password.length;

  return <div className="min-h-[100dvh] bg-[hsl(var(--background))] text-[hsl(var(--foreground))]">
    <div className="page-shell flex min-h-[100dvh] flex-col justify-center py-10">
      <div className="mb-6 text-center"><Link href="/" className="inline-flex" data-testid="link-auth-home"><BrandLogo className="h-24 w-24" /></Link></div>
      <section className="surface arrive mx-auto w-full max-w-[440px] p-6 sm:p-8" aria-labelledby="auth-title">
        <p className="eyebrow">{signup ? 'Nouveau membre' : 'Espace membre'}</p>
        <h1 id="auth-title" className="display-font mt-2 text-2xl font-bold tracking-tight">{signup ? 'Créer votre compte' : 'Ravi de vous revoir'}</h1>
        <p className="mt-2 text-sm leading-6 text-[hsl(var(--muted-foreground))]">{signup ? 'Créez votre compte, puis confirmez votre adresse e-mail avec le code reçu avant de vous connecter.' : 'Connectez-vous avec votre e-mail et votre mot de passe.'}</p>
        {!signup && (new URLSearchParams(search).has('emailVerified') || new URLSearchParams(search).has('passwordReset')) && <p role="status" className="mt-4 rounded-xl bg-[hsl(var(--secondary))] p-3 text-sm">{new URLSearchParams(search).has('emailVerified') ? 'Adresse e-mail confirmée. Vous pouvez vous connecter.' : 'Mot de passe modifié. Reconnectez-vous avec votre nouveau mot de passe.'}</p>}

        {auth.status === 'error' && <p className="mt-4 rounded-xl bg-[hsl(var(--accent)/.18)] p-3 text-xs leading-5" data-testid="status-session-check">La vérification de session a échoué ; vous pouvez tout de même essayer de vous connecter.</p>}

        <form onSubmit={submit} noValidate className="mt-6 space-y-4" aria-busy={pending}>
          {errors.form && <div ref={formErrorRef} tabIndex={-1} role="alert" className="arrive flex items-start gap-2 rounded-xl border border-[hsl(var(--destructive)/.25)] bg-[hsl(var(--destructive)/.06)] p-3 text-sm outline-none" data-testid="error-form"><CircleAlert size={16} className="mt-0.5 shrink-0 text-[hsl(var(--destructive))]" />{errors.form}</div>}
          <Field id="email" label="Adresse e-mail" error={errors.email}>
            <input id="email" type="email" inputMode="email" autoComplete={signup ? 'email' : 'username'} className="input-field" value={email} maxLength={254} disabled={pending}
              aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'email-error' : undefined}
              onChange={(e) => { setEmail(e.target.value); live({ email: e.target.value }); }} placeholder="vous@exemple.com" data-testid="input-email" />
          </Field>
          {signup && <Field id="username" label="Nom d’utilisateur" hint="3 à 30 caractères : lettres, chiffres, point, tiret, tiret bas." error={errors.username}>
            <input id="username" type="text" autoComplete="nickname" autoCapitalize="none" spellCheck={false} className="input-field" value={username} maxLength={30} disabled={pending}
              aria-invalid={Boolean(errors.username)} aria-describedby={errors.username ? 'username-error' : 'username-hint'}
              onChange={(e) => { setUsername(e.target.value); live({ username: e.target.value }); }} placeholder="lion_indomptable" data-testid="input-username" />
          </Field>}
          <Field id="password" label="Mot de passe" hint={signup ? `6 à 128 caractères · ${pwLen} saisi${pwLen > 1 ? 's' : ''}` : undefined} error={errors.password}>
            <div className="relative">
              <input id="password" type={show ? 'text' : 'password'} autoComplete={signup ? 'new-password' : 'current-password'} className="input-field pr-12" value={password} minLength={signup ? 6 : 1} maxLength={128} disabled={pending}
                aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? 'password-error' : signup ? 'password-hint' : undefined}
                onChange={(e) => { setPassword(e.target.value); live({ password: e.target.value }); }} data-testid="input-password" />
              <button type="button" onClick={() => setShow((v) => !v)} className="absolute right-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg text-[hsl(var(--muted-foreground))] transition-colors hover:text-[hsl(var(--primary))]" aria-label={show ? 'Masquer le mot de passe' : 'Afficher le mot de passe'} aria-pressed={show} data-testid="button-toggle-password">{show ? <EyeOff size={17} /> : <Eye size={17} />}</button>
            </div>
          </Field>
          {signup && <Field id="confirm-password" label="Confirmer le mot de passe" error={errors.confirmPassword}>
            <div className="relative">
              <input id="confirm-password" type={showConfirmation ? 'text' : 'password'} autoComplete="new-password" className="input-field pr-12" value={confirmPassword} minLength={6} maxLength={128} required disabled={pending}
                aria-invalid={Boolean(errors.confirmPassword)} aria-describedby={errors.confirmPassword ? 'confirm-password-error' : undefined}
                onChange={(e) => { setConfirmPassword(e.target.value); live({ confirmPassword: e.target.value }); }} data-testid="input-confirm-password" />
              <button type="button" onClick={() => setShowConfirmation((v) => !v)} className="absolute right-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]" aria-label={showConfirmation ? 'Masquer la confirmation du mot de passe' : 'Afficher la confirmation du mot de passe'} aria-pressed={showConfirmation} data-testid="button-toggle-confirm-password">{showConfirmation ? <EyeOff size={17} /> : <Eye size={17} />}</button>
            </div>
          </Field>}
          <button type="submit" className={`btn-primary w-full ${signup ? 'btn-signup' : ''}`} disabled={pending} data-testid="button-submit-auth">
            {pending ? <><LoaderCircle size={16} className="animate-spin" /> {signup ? 'Création du compte…' : 'Connexion…'}</> : <>{signup ? 'Inscription' : 'Se connecter'} <ArrowRight size={16} /></>}
          </button>
        </form>
        <div className="mt-4 flex flex-col items-start gap-3 text-xs font-bold text-[hsl(var(--primary))]">
          {!signup && <Link href="/forgot-password" onClick={() => rememberPendingEmail(email)} data-testid="link-forgot-password">Mot de passe oublié ?</Link>}
          <Link href="/verify-email" onClick={() => rememberPendingEmail(email)} data-testid="link-verify-email">Confirmer mon adresse e-mail</Link>
        </div>
        <p className="mt-5 border-t border-[hsl(var(--border))] pt-4 text-center text-xs text-[hsl(var(--muted-foreground))]">
          {signup ? <>Déjà membre ? <Link href={`/sign-in${search ? `?${search}` : ''}`} className="font-bold text-[hsl(var(--primary))]" data-testid="link-to-sign-in">Se connecter</Link></> : <>Pas encore de compte ? <Link href={`/sign-up${search ? `?${search}` : ''}`} className="font-bold text-[hsl(var(--primary))]" data-testid="link-to-sign-up">Créer un compte</Link></>}
        </p>
      </section>
      <p className="mx-auto mt-5 max-w-md text-center text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">Les pronostics ne garantissent aucun résultat. Jouez de manière responsable.</p>
    </div>
  </div>;
}
