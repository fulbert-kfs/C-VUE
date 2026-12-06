import { useMemo, useState } from 'react';
import type { StepKind, StepSnapshot } from '../engine/interpreter';

export const STEP_KIND_LABELS: Record<StepKind, string> = {
  start: 'départ',
  decl: 'déclaration',
  assign: 'affectation',
  branch: 'branche',
  call: 'appel / affichage',
  alloc: 'allocation',
  free: 'libération',
  return: 'fin',
  error: 'erreur',
};

export function stepKindLabel(step: StepSnapshot): string {
  if (step.operation === 'read') return 'appel / lecture';
  return STEP_KIND_LABELS[step.kind];
}

const FILTERS: { id: string; label: string; kinds: StepKind[] }[] = [
  { id: 'all', label: 'Tout', kinds: [] },
  { id: 'memory', label: 'Mémoire', kinds: ['decl', 'alloc', 'free', 'assign'] },
  { id: 'output', label: 'Appels', kinds: ['call'] },
  { id: 'control', label: 'Contrôle', kinds: ['branch', 'return'] },
  { id: 'errors', label: 'Erreurs', kinds: ['error'] },
];

interface TimelineProps {
  steps: StepSnapshot[];
  currentIndex: number;
  onSeek: (index: number) => void;
}

export function Timeline({ steps, currentIndex, onSeek }: TimelineProps) {
  const [filter, setFilter] = useState('all');

  const visible = useMemo(() => {
    const selected = FILTERS.find((item) => item.id === filter);
    if (!selected || selected.kinds.length === 0) return steps;
    return steps.filter((step) => selected.kinds.includes(step.kind));
  }, [steps, filter]);

  return (
    <div className="timeline-panel">
      <div className="timeline-filters" role="group" aria-label="Filtrer le parcours">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`timeline-filter ${filter === item.id ? 'is-active' : ''}`}
            aria-pressed={filter === item.id}
            onClick={() => setFilter(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <p className="timeline-count">
        {visible.length} étape{visible.length > 1 ? 's' : ''} sur {steps.length}
      </p>

      <ol className="timeline-list">
        {visible.map((step) => (
          <li key={step.index}>
            <button
              type="button"
              className={`timeline-step kind-${step.kind} ${step.index === currentIndex ? 'is-current' : ''}`}
              onClick={() => onSeek(step.index)}
              aria-current={step.index === currentIndex ? 'step' : undefined}
            >
              <span className="timeline-index">{step.index}</span>
              <span className="timeline-kind">{stepKindLabel(step)}</span>
              {step.line !== null ? <span className="timeline-line">l.{step.line}</span> : null}
              <span className="timeline-text">{step.explanation}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
