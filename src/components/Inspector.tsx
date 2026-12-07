import { useEffect, useState } from 'react';
import { Warning, X } from '@phosphor-icons/react';
import { evaluateWatch, formatValue, typeName, type StepSnapshot } from '../engine/interpreter';
import { Timeline } from './Timeline';

interface InspectorProps {
  step: StepSnapshot;
  steps: StepSnapshot[];
  currentIndex: number;
  onSeek: (index: number) => void;
  analyzing?: boolean;
  fileId?: string;
  breakpoints?: Map<number, string>;
  onSetBreakpointCondition?: (line: number, condition: string) => void;
  onRemoveBreakpoint?: (line: number) => void;
}

function readWatches(fileId: string | undefined): string[] {
  if (!fileId) return [];
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(`cvue.watch.${fileId}`) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function storeWatches(fileId: string | undefined, watches: string[]): void {
  if (!fileId) return;
  try {
    localStorage.setItem(`cvue.watch.${fileId}`, JSON.stringify(watches));
  } catch {
    // Storage can be unavailable; the list still works for this session.
  }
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

export function Inspector({ step, steps, currentIndex, onSeek, analyzing = false, fileId, breakpoints, onSetBreakpointCondition, onRemoveBreakpoint }: InspectorProps) {
  const [tab, setTab] = useState<'state' | 'timeline'>('state');
  const [watchDraft, setWatchDraft] = useState('');
  const [watches, setWatches] = useState<string[]>(() => readWatches(fileId));
  const cells = new Map(step.cells.map((cell) => [cell.id, cell]));
  const changed = new Set(step.changedCellIds);

  useEffect(() => {
    setWatches(readWatches(fileId));
  }, [fileId]);

  const addWatch = () => {
    const text = watchDraft.trim();
    if (!text) return;
    setWatches((current) => {
      if (current.includes(text)) return current;
      const next = [...current, text].slice(0, 12);
      storeWatches(fileId, next);
      return next;
    });
    setWatchDraft('');
  };

  const removeWatch = (text: string) => {
    setWatches((current) => {
      const next = current.filter((item) => item !== text);
      storeWatches(fileId, next);
      return next;
    });
  };

  const frames = [...step.frames].reverse();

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

          {step.frames.length > 1 ? (
            <div className="inspector-section">
              <h3>Pile d’appels</h3>
              <ol className="call-stack">
                {frames.map((frame) => (
                  <li key={frame.id} className={frame.id === step.activeFrameId ? 'is-active' : ''}>
                    <span className="call-frame-name">{frame.name}()</span>
                    <span className="call-frame-vars">
                      {Object.keys(frame.vars).length === 0 ? '—' : Object.keys(frame.vars).join(', ')}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}

          <div className="inspector-section">
            <h3>Espions</h3>
            <form
              className="watch-form"
              onSubmit={(event) => {
                event.preventDefault();
                addWatch();
              }}
            >
              <input
                value={watchDraft}
                onChange={(event) => setWatchDraft(event.target.value)}
                placeholder="*p, tree->valeur, i + 1"
                aria-label="Expression à espionner"
              />
              <button type="submit" className="watch-add">Ajouter</button>
            </form>
            {watches.length === 0 ? (
              <p className="inspector-empty">Suivez une expression à chaque étape.</p>
            ) : (
              <ul className="watch-expressions">
                {watches.map((text) => {
                  const evaluated = evaluateWatch(text, step);
                  return (
                    <li key={text}>
                      <code className="watch-expression">{text}</code>
                      <span
                        className={evaluated.error ? 'watch-result is-error' : 'watch-result'}
                        title={evaluated.error ?? evaluated.value}
                      >
                        {evaluated.error ?? evaluated.value}
                      </span>
                      <button
                        type="button"
                        className="watch-remove"
                        onClick={() => removeWatch(text)}
                        aria-label={`Retirer ${text}`}
                      >
                        <X size={12} weight="bold" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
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

          {breakpoints && breakpoints.size > 0 ? (
            <div className="inspector-section">
              <h3>Points d’arrêt</h3>
              <ul className="watch-expressions">
                {[...breakpoints.entries()].sort((a,b)=>a[0]-b[0]).map(([line, cond]) => (
                  <li key={line}>
                    <code>ligne {line}{cond ? ` si ${cond}` : ''}</code>
                    <span className="watch-value">
                      {onSetBreakpointCondition ? (
                        <button type="button" className="watch-remove" title="Ajouter/modifier condition" onClick={() => {
                          const next = window.prompt(`Condition d'arrêt ligne ${line} (vide = inconditionnel). Ex: i == 5`, cond);
                          if (next !== null) onSetBreakpointCondition(line, next);
                        }}>cond.</button>
                      ) : null}
                      {onRemoveBreakpoint ? (
                        <button type="button" className="watch-remove" aria-label={`Retirer le point d’arrêt ligne ${line}`} onClick={() => onRemoveBreakpoint(line)}><X size={12} weight="bold" aria-hidden="true" /></button>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
