import { useEffect } from 'react';
import { getGetPredictionsQueryKey, useGetPredictions } from '@workspace/api-client-react';
import { PredictionResult } from './prediction-result';
import { useAppAuth } from '@/lib/auth-provider';

const params = { status: 'won' as const };
const formatDate = (value: string) => new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Africa/Douala', dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(value));

// Read the authorized prediction list, never the public summary (free only).
export function PredictionResults() {
  const auth = useAppAuth();
  const results = useGetPredictions(params, { query: {
    queryKey: [...getGetPredictionsQueryKey(params), auth.user?.id ?? 'public'],
    enabled: auth.isLoaded,
    staleTime: 0,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
    refetchOnMount: 'always',
  } });
  // Recheck access with the server even if a VIP membership expires while this
  // page stays open. No cached VIP data survives an authorization failure.
  useEffect(() => {
    const refresh = () => { void results.refetch(); };
    window.addEventListener('pageshow', refresh);
    return () => window.removeEventListener('pageshow', refresh);
  }, [results.refetch]);

  return <div data-testid="user-prediction-results">
    <p className="mb-4 text-sm text-[hsl(var(--muted-foreground))]">
      Les pronostics gagnants validés par l’administrateur apparaissent ici. Les sélections VIP sont réservées aux accès VIP actifs.
    </p>
    <button type="button" className="btn-quiet mb-4 text-xs" disabled={results.isFetching}
      onClick={() => void results.refetch()} data-testid="button-refresh-results">
      {results.isFetching ? 'Actualisation…' : 'Actualiser les résultats'}
    </button>
    {results.isError ? <p role="alert" className="surface p-5 text-sm">Impossible de charger vos résultats. Utilisez « Actualiser les résultats » pour réessayer.</p>
      : !auth.isLoaded || results.isLoading ? <p role="status" className="surface p-5 text-sm">Chargement des résultats…</p>
        : !results.data?.length ? <p className="surface p-6 text-sm text-[hsl(var(--muted-foreground))]">Aucun pronostic gagnant n’a encore été publié pour votre accès.</p>
          : <div className="grid gap-3 md:grid-cols-2">
            {results.data.filter(pick => pick.status === 'won' && !pick.locked).map(pick => <article key={pick.id}
              className="surface !border-green-600 !bg-green-50 p-5" data-testid={`user-result-${pick.id}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-green-800">{pick.tier === 'vip' ? 'VIP' : 'Gratuit'}</span>
                <PredictionResult status={pick.status} />
              </div>
              <p className="mt-3 text-xs text-[hsl(var(--muted-foreground))]">{pick.league} · {formatDate(pick.kickoffAt)}</p>
              <h3 className="mt-2 text-lg font-bold">{pick.homeTeam} – {pick.awayTeam}</h3>
              <p className="mt-2 text-sm">{pick.market} : <strong>{pick.selection}</strong>{pick.odds !== null && <> · Cote {pick.odds}</>}</p>
              <p className="mt-4 rounded-xl bg-green-100 px-4 py-3 text-sm font-bold text-green-800">bravo vous etes vainqueur</p>
            </article>)}
          </div>}
  </div>;
}
