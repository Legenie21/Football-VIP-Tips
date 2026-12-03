import { CheckCircle2, Clock3, MinusCircle, XCircle } from 'lucide-react';
import type { Prediction } from '@workspace/api-client-react';

export const resultLabels: Record<Prediction['status'], string> = {
  upcoming: 'En attente', won: 'Gagnant', lost: 'Perdant', void: 'Annulé',
};

export function resultSurface(status: Prediction['status']) {
  return status === 'won' ? '!border-green-600 !bg-green-50'
    : status === 'lost' ? '!border-red-600 !bg-red-50' : '';
}

export function PredictionResult({ status }: { status: Prediction['status'] }) {
  const Icon = status === 'won' ? CheckCircle2 : status === 'lost' ? XCircle : status === 'void' ? MinusCircle : Clock3;
  const color = status === 'won' ? 'bg-green-100 text-green-800'
    : status === 'lost' ? 'bg-red-100 text-red-800'
      : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]';
  return <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${color}`}>
    <Icon size={14} aria-hidden="true" />{resultLabels[status]}
  </span>;
}
