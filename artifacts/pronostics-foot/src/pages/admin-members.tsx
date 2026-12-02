import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetAdminMembershipsQueryKey, getGetAdminSummaryQueryKey, getGetAdminUsersQueryKey,
  useGetAdminUsers, useManageAdminMembership, useUpdateAdminUser, useSendAdminEmailVerification,
} from '@workspace/api-client-react';
import type { AdminUser } from '@workspace/api-client-react';
import { Crown, Search, ShieldCheck, UserRound } from 'lucide-react';
import { apiErrorCode, maestroActionRequest, useAppAuth } from '@/lib/auth-provider';

const statusLabel: Record<AdminUser['membershipStatus'], string> = {
  active: 'VIP actif', expired: 'VIP expiré', suspended: 'VIP suspendu', inactive: 'Sans VIP',
};
const fmt = (value: string) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(new Date(value));

export function AdminMembersTab({ onNotice, onError }: { onNotice: (message: string) => void; onError: (message: string) => void }) {
  const { user: me } = useAppAuth();
  const qc = useQueryClient();
  const users = useGetAdminUsers({ query: { queryKey: getGetAdminUsersQueryKey(), refetchInterval: 60_000, refetchOnWindowFocus: true, staleTime: 15_000 } });
  const sendVerification = useSendAdminEmailVerification({ request: maestroActionRequest });
  const updateUser = useUpdateAdminUser({ request: maestroActionRequest });
  const manage = useManageAdminMembership({ request: maestroActionRequest });
  const [search, setSearch] = useState('');
  const [months, setMonths] = useState(1);
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (users.data ?? []).filter((u) => !term || u.username.toLowerCase().includes(term) || u.email.toLowerCase().includes(term));
  }, [users.data, search]);

  function refresh() {
    qc.invalidateQueries({ queryKey: getGetAdminUsersQueryKey() });
    qc.invalidateQueries({ queryKey: getGetAdminMembershipsQueryKey() });
    qc.invalidateQueries({ queryKey: getGetAdminSummaryQueryKey() });
  }
  function setRole(target: AdminUser, role: 'member' | 'admin') {
    if (role === 'admin' && !window.confirm(`Donner les droits d’administration complets à ${target.username} ?`)) return;
    updateUser.mutate({ userId: target.id, data: { role } }, {
      onSuccess: () => { onNotice(role === 'admin' ? `${target.username} est maintenant administrateur.` : `${target.username} est redevenu membre.`); refresh(); },
      onError: (e) => onError(apiErrorCode(e) ?? 'Le rôle n’a pas pu être modifié.'),
    });
  }
  function vip(target: AdminUser, action: 'extend' | 'suspend' | 'resume') {
    manage.mutate({ userId: target.id, data: action === 'extend' ? { action, months } : { action } }, {
      onSuccess: () => { onNotice(action === 'extend' ? `VIP accordé ou prolongé de ${months} mois pour ${target.username}.` : action === 'suspend' ? 'Accès VIP suspendu.' : 'Suspension levée.'); refresh(); },
      onError: (e) => onError(apiErrorCode(e) ?? 'L’accès VIP n’a pas pu être modifié.'),
    });
  }

  return <section className="mt-6">
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div><p className="eyebrow">Comptes du site</p><h2 className="display-font text-xl font-bold">Membres et rôles</h2></div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative"><Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" /><input className="input-field w-56 pl-9" placeholder="Nom ou e-mail" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Rechercher un membre" data-testid="input-member-search" /></label>
        <label className="text-xs font-semibold">Durée VIP
          <select className="input-field ml-2 inline-block w-auto" value={months} onChange={(e) => setMonths(Number(e.target.value))} aria-label="Durée VIP" data-testid="select-member-months">
            {[1, 2, 3, 6, 12].map((m) => <option key={m} value={m}>{m} mois</option>)}
          </select>
        </label>
      </div>
    </div>
    {users.isLoading ? <div className="surface p-8"><div className="skeleton h-10 w-full" /></div>
      : users.isError ? <div className="surface flex items-center justify-between p-5 text-sm"><span>{apiErrorCode(users.error) ?? 'La liste des membres n’est pas accessible.'}</span><button className="btn-quiet text-xs" onClick={() => users.refetch()}>Réessayer</button></div>
        : !filtered.length ? <div className="surface p-8 text-center text-sm text-[hsl(var(--muted-foreground))]">{search ? 'Aucun membre ne correspond à cette recherche.' : 'Aucun compte inscrit pour le moment.'}</div>
          : <div className="space-y-3">{filtered.map((u) => {
            const self = u.id === me?.id;
            const busy = updateUser.isPending || manage.isPending;
            return <article className="surface flex flex-col justify-between gap-4 p-5 lg:flex-row lg:items-center" key={u.id} data-testid={`admin-user-${u.id}`}>
              <div className="flex min-w-0 items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[hsl(var(--muted))]">{u.role === 'admin' ? <ShieldCheck size={18} className="text-[hsl(var(--primary))]" /> : <UserRound size={18} />}</span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-bold">{u.username}{self && <span className="ml-1 text-xs font-normal text-[hsl(var(--muted-foreground))]">(vous)</span>}</p>
                    {u.role === 'admin' && <span className="rounded-full bg-[hsl(var(--primary)/.12)] px-2.5 py-1 text-[10px] font-bold text-[hsl(var(--primary))]">Administrateur</span>}
                    <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${u.membershipStatus === 'active' ? 'bg-[hsl(var(--accent)/.3)]' : u.membershipStatus === 'suspended' ? 'bg-[hsl(var(--destructive)/.1)] text-[hsl(var(--destructive))]' : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]'}`}>{statusLabel[u.membershipStatus]}</span>
                  </div>
                  <p className="mt-1 truncate text-xs text-[hsl(var(--muted-foreground))]">{u.email} · inscrit le {fmt(u.createdAt)}{u.membershipExpiresAt ? ` · VIP jusqu’au ${fmt(u.membershipExpiresAt)}` : ''}</p>
                  <p className="mt-1 text-xs font-semibold">{u.emailVerified ? 'Adresse e-mail confirmée' : 'Adresse e-mail à confirmer'}</p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {!u.emailVerified && <button className="btn-quiet text-xs" disabled={sendVerification.isPending} onClick={() => sendVerification.mutate({ userId: u.id }, {
                  onSuccess: () => { onNotice('Code de vérification demandé. Le membre doit confirmer lui-même son adresse sur la page « Confirmer mon adresse e-mail ».'); refresh(); },
                  onError: (e) => onError(apiErrorCode(e) ?? 'Le code n’a pas pu être envoyé.'),
                })} data-testid={`button-member-email-${u.id}`}>Renvoyer la vérification</button>}
                <button className="btn-primary text-xs" disabled={busy} onClick={() => vip(u, 'extend')} data-testid={`button-member-vip-${u.id}`}><Crown size={14} /> {u.membershipStatus === 'active' ? 'Prolonger VIP' : 'Donner VIP'}</button>
                {u.membershipStatus === 'suspended'
                  ? <button className="btn-quiet text-xs" disabled={busy} onClick={() => vip(u, 'resume')} data-testid={`button-member-resume-${u.id}`}>Lever la suspension</button>
                  : u.membershipStatus !== 'inactive' && <button className="btn-quiet text-xs" disabled={busy} onClick={() => vip(u, 'suspend')} data-testid={`button-member-suspend-${u.id}`}>Suspendre VIP</button>}
                {u.role === 'admin'
                  ? !self && <button className="btn-quiet text-xs" disabled={busy} onClick={() => setRole(u, 'member')} data-testid={`button-member-demote-${u.id}`}>Retirer admin</button>
                  : <button className="btn-quiet text-xs" disabled={busy} onClick={() => setRole(u, 'admin')} data-testid={`button-member-promote-${u.id}`}>Rendre admin</button>}
              </div>
            </article>;
          })}</div>}
  </section>;
}
