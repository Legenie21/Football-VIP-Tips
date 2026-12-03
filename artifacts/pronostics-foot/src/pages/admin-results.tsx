import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  useGetAdminPredictions, getGetAdminPredictionsQueryKey, getGetAdminSummaryQueryKey,
  getGetPredictionsQueryKey, getGetSummaryQueryKey, useUpdatePrediction,
  type Prediction,
} from '@workspace/api-client-react';
import { PredictionResult, resultLabels, resultSurface } from '@/components/prediction-result';
import { apiErrorCode, maestroActionRequest } from '@/lib/auth-provider';

type Status = Prediction['status'];
const choices: Status[] = ['won', 'lost', 'void', 'upcoming'];
const formatDate = (date: string) => new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Africa/Douala', dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(date));

export function AdminResultsTab() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<Status | 'all'>('upcoming');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const predictions = useGetAdminPredictions({ query: {
    queryKey: getGetAdminPredictionsQueryKey(), refetchInterval: 30_000, refetchOnWindowFocus: true,
  } });
  const update = useUpdatePrediction({ request: maestroActionRequest });
  const picks = predictions.data ?? [];
  const visible = picks.filter(p => filter === 'all' || p.status === filter);

  async function publish(pick: Prediction, status: Status) {
    if (status === pick.status || update.isPending) return;
    if (!window.confirm(`${pick.homeTeam} – ${pick.awayTeam}\n${pick.market} : ${pick.selection}\n\n${pick.status === 'upcoming' ? 'Publier' : 'Corriger'} le résultat : ${resultLabels[status]} ?`)) return;
    setError(''); setMessage('');
    try {
      await update.mutateAsync({ id: pick.id, data: { status } });
      // Patch the admin list immediately, then fetch the saved server version.
      qc.setQueryData<Prediction[]>(getGetAdminPredictionsQueryKey(), old =>
        old?.map(p => p.id === pick.id ? { ...p, status } : p));
      await Promise.all([
        qc.invalidateQueries({ queryKey: getGetAdminPredictionsQueryKey() }),
        qc.invalidateQueries({ queryKey: getGetAdminSummaryQueryKey() }),
        qc.invalidateQueries({ queryKey: getGetPredictionsQueryKey() }),
        qc.invalidateQueries({ queryKey: getGetSummaryQueryKey() }),
      ]);
      setMessage(`${pick.homeTeam} – ${pick.awayTeam} : résultat enregistré (${resultLabels[status].toLowerCase()}).`);
    } catch (e) {
      setError(apiErrorCode(e) ?? 'Le résultat n’a pas été enregistré. Veuillez réessayer.');
    }
  }

  return <section className="mt-6" aria-labelledby="results-title">
    <p className="eyebrow">Validation des résultats</p>
    <h2 id="results-title" className="display-font mt-1 text-xl font-bold">Résultats des pronostics</h2>
    <p className="mt-2 max-w-2xl text-sm leading-6 text-[hsl(var(--muted-foreground))]">
      Après la fin du match, vérifiez votre sélection puis publiez son résultat.
      Gagnant s’affiche en vert et perdant en rouge, sur les pronostics gratuits comme VIP.
      Vous pouvez aussi annuler ou corriger un résultat. Aucun résultat n’est déduit automatiquement de l’heure du match.
    </p>
    <div className="my-5 flex flex-wrap gap-2" aria-label="Filtrer les résultats">
      {(['upcoming', 'won', 'lost', 'void', 'all'] as const).map(status =>
        <button key={status} type="button" aria-pressed={filter === status} onClick={() => setFilter(status)}
          className={filter === status ? 'btn-primary text-xs' : 'btn-quiet text-xs'} data-testid={`filter-result-${status}`}>
          {status === 'all' ? 'Tous' : resultLabels[status]} ({picks.filter(p => status === 'all' || p.status === status).length})
        </button>)}
    </div>
    {message && <p role="status" className="mb-4 rounded-xl bg-green-50 p-3 text-sm text-green-800">{message}</p>}
    {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {predictions.isLoading ? <p className="surface p-6 text-sm">Chargement des pronostics…</p>
      : predictions.isError ? <div className="surface p-6" role="alert"><p>Impossible de charger les pronostics.</p><button type="button" className="btn-quiet mt-3" onClick={() => void predictions.refetch()}>Réessayer</button></div>
        : !visible.length ? <p className="surface p-6 text-sm text-[hsl(var(--muted-foreground))]">Aucun pronostic dans cette catégorie.</p>
          : <div className="space-y-3">{visible.map(pick => <article key={pick.id} className={`surface p-4 ${resultSurface(pick.status)}`} data-testid={`result-pick-${pick.id}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-[hsl(var(--muted-foreground))]">{pick.tier === 'vip' ? 'VIP' : 'Gratuit'} · {pick.league} · {formatDate(pick.kickoffAt)}</p>
              <PredictionResult status={pick.status} />
            </div>
            <h3 className="mt-3 font-bold">{pick.homeTeam} – {pick.awayTeam}</h3>
            <p className="mt-1 text-sm">{pick.market} : <strong>{pick.selection}</strong> · Cote {pick.odds ?? '—'}</p>
            <div className="mt-4 flex flex-wrap gap-2" aria-label={`Résultat de ${pick.homeTeam} contre ${pick.awayTeam}`}>
              {choices.map(status => <button key={status} type="button"
                disabled={update.isPending || status === pick.status}
                className={`btn-quiet text-xs ${status === 'won' ? '!border-green-600 !text-green-800' : status === 'lost' ? '!border-red-600 !text-red-800' : ''}`}
                onClick={() => void publish(pick, status)} data-testid={`result-${status}-${pick.id}`}>
                {update.isPending && update.variables?.id === pick.id && update.variables.data.status === status ? 'Enregistrement…' : status === 'upcoming' ? 'Remettre en attente' : resultLabels[status]}
              </button>)}
            </div>
          </article>)}</div>}
  </section>;
}
