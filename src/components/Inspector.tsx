import { useState } from 'react';
import { Warning } from '@phosphor-icons/react';
import { formatValue, typeName, type StepSnapshot } from '../engine/interpreter';
import { Timeline } from './Timeline';

interface InspectorProps {
  step: StepSnapshot;
  steps: StepSnapshot[];
  currentIndex: number;
  onSeek: (index: number) => void;
  analyzing?: boolean;
}

export const KIND_LABELS: Record<StepSnapshot['kind'], string> = {
  start: 'départ',
  decl: 'déclaration',
  assign: 'affectation',
  branch: 'branche',
  call: 'appel',
  alloc: 'allocation',
  free: 'libération',
  return: 'fin',
  error: 'erreur',
};

export function Inspector({ step, steps, currentIndex, onSeek, analyzing = false }: InspectorProps) {
  const [tab, setTab] = useState<'state' | 'timeline'>('state');
  const cells = new Map(step.cells.map((cell) => [cell.id, cell]));
  const changed = new Set(step.changedCellIds);

  return (
    <div className="inspector">
      <div className="inspector-tabs" role="tablist" aria-label="Panneau d’inspection">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'state'}
          className={tab === 'state' ? 'is-active' : ''}
          onClick={() => setTab('state')}
        >
          État courant
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'timeline'}
          className={tab === 'timeline' ? 'is-active' : ''}
          onClick={() => setTab('timeline')}
        >
          Parcours <span className="tab-count">{steps.length}</span>
        </button>
      </div>

      {tab === 'timeline' ? (
        <Timeline steps={steps} currentIndex={currentIndex} onSeek={onSeek} />
      ) : (
        <>
          {analyzing ? <p className="analysis-status" role="status">Analyse du programme…</p> : null}
          <div className={`step-explanation kind-${step.kind}`}>
            <div className="explanation-meta">
              <span className="kind-badge">{KIND_LABELS[step.kind]}</span>
              {step.line !== null ? <span className="line-badge">ligne {step.line}</span> : null}
            </div>
            <p>{step.explanation}</p>
          </div>

          <div className="inspector-section">
            <h3>Variables visibles</h3>
            {step.variables.length === 0 ? (
              <p className="inspector-empty">Aucune variable pour le moment.</p>
            ) : (
              <ul className="watch-list">
                {step.variables.map((variable) => {
                  const cell = cells.get(variable.cellId);
                  if (!cell) return null;
                  const value = cell.type.kind === 'struct' || cell.type.kind === 'array'
                    ? cell.address
                    : formatValue(cell.slots.value ?? { kind: 'void' }, cells);
                  return (
                    <li key={`${variable.name}-${variable.cellId}`} className={changed.has(cell.id) ? 'is-changed' : ''}>
                      <span className="watch-name">{variable.name}</span>
                      <span className="watch-type">{typeName(variable.type)}</span>
                      <code className="watch-value">{value}</code>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {step.warnings.length > 0 ? (
            <div className="inspector-section warnings" role="status">
              <h3><Warning size={13} weight="bold" aria-hidden="true" /> Avertissements</h3>
              <ul>
                {step.warnings.map((warning, index) => <li key={`${warning}-${index}`}>{warning}</li>)}
              </ul>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
