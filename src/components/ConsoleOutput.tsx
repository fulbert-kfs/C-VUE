interface ConsoleOutputProps {
  output: string[];
  input: string;
  onInputChange: (value: string) => void;
}

export function ConsoleOutput({ output, input, onInputChange }: ConsoleOutputProps) {
  const lines = output.flatMap((chunk) => chunk.replace(/\n$/, '').split('\n'));

  return (
    <div className="console">
      <div className="console-input">
        <label htmlFor="program-input">Entrée simulée</label>
        <textarea
          id="program-input"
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
