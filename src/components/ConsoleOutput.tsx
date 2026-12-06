import { useEffect, useRef } from 'react';

interface ConsoleOutputProps {
  output: string[];
  input: string;
  onInputChange: (value: string) => void;
  needsInput?: boolean;
}

export function ConsoleOutput({ output, input, onInputChange, needsInput = false }: ConsoleOutputProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lines = output.flatMap((chunk) => chunk.replace(/\n$/, '').split('\n'));

  useEffect(() => {
    if (needsInput) inputRef.current?.focus();
  }, [needsInput]);

  return (
    <div className="console">
      <div className={`console-input ${needsInput ? 'is-waiting' : ''}`}>
        {needsInput ? (
          <p className="console-waiting" role="status">
            <span aria-hidden="true">›</span> Le programme attend une valeur pour <code>scanf</code>.
            L’exécution reprend automatiquement après la saisie.
          </p>
        ) : null}
        <label htmlFor="program-input">{needsInput ? 'Entrée attendue' : 'Entrée simulée'}</label>
        <textarea
          id="program-input"
          ref={inputRef}
          value={input}
          rows={2}
          placeholder="Ex. : 12 4.5 Alice"
          spellCheck={false}
          onChange={(event) => onInputChange(event.target.value)}
        />
        <p>Utilisée par scanf. Les valeurs sont séparées par des espaces ou des retours à la ligne.</p>
      </div>

      {lines.length === 0 ? (
        <div className="console-empty">
          <span aria-hidden="true">›</span> Aucune sortie. Utilisez printf pour afficher une valeur.
        </div>
      ) : (
        <ol className="console-lines">
          {lines.map((line, index) => (
            <li key={`${line}-${index}`}><span className="console-prompt" aria-hidden="true">›</span>{line}</li>
          ))}
        </ol>
      )}
    </div>
  );
}
