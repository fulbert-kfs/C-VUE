import type { StepSnapshot } from '../engine/interpreter';
import { buildMemoryModel, type MemoryEntry } from './memoryModel';

interface MemoryMapProps {
  step: StepSnapshot;
  history: StepSnapshot[];
}

const STATE_LABELS: Record<MemoryEntry['state'], string> = {
  changed: 'modifié !',
  freed: 'libéré',
  stable: 'stable',
};

export function MemoryMap({ step, history }: MemoryMapProps) {
  const model = buildMemoryModel(step, history);

  if (model.total === 0) {
    return (
      <div className="empty-state">
        <p>La mémoire est vide. Lancez l’exécution pour créer des variables.</p>
      </div>
    );
  }

  return (
    <section
      className="memory-map"
      aria-label="Carte des cellules de mémoire à cette étape"
      tabIndex={0}
    >
      {model.regions.map((region) => (
        <section
          key={region.id}
          className={`memory-region region-${region.id}`}
          aria-labelledby={`memory-region-${region.id}`}
        >
          <header className="memory-region-header">
            <span className="region-marker" aria-hidden="true" />
            <h3 id={`memory-region-${region.id}`}>{region.title}</h3>
            <span className="region-caption">{region.caption}</span>
            <span className="region-count">
              {region.entries.length} bloc{region.entries.length > 1 ? 's' : ''}
            </span>
          </header>

          {region.entries.length === 0 ? (
            <p className="region-empty">Aucun bloc dans cette région pour le moment.</p>
          ) : (
            <ul className="memory-cell-grid">
              {region.entries.map((entry) => (
                <li key={entry.id}>
                  <article className={`memory-cell is-${entry.state}`} aria-labelledby={`memory-cell-${entry.id}`}>
                    <header className="memory-cell-header">
                      <div className="memory-cell-title">
                        <code id={`memory-cell-${entry.id}`}>{entry.address}</code>
                        {entry.names.map((name) => (
                          <span key={name} className="cell-name">{name}</span>
                        ))}
                      </div>
                      <p className="memory-cell-type">
                        {entry.typeName} <span aria-hidden="true">·</span> {entry.size} o
                      </p>
                    </header>

                    <dl className="memory-fields">
                      {entry.fields.map((field) => (
                        <div className="memory-field" key={field.key}>
                          <dt>{field.label}</dt>
                          <dd>
                            <code>{field.value}</code>
                            {field.target ? (
                              <span className={`pointer-target ${field.isNull ? 'is-null' : ''}`}>
                                {field.target}
                              </span>
                            ) : null}
                          </dd>
                        </div>
                      ))}
                    </dl>

                    <footer className="memory-cell-state">
                      <span>État</span>
                      <strong className="state-badge">{STATE_LABELS[entry.state]}</strong>
                    </footer>
                  </article>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </section>
  );
}
