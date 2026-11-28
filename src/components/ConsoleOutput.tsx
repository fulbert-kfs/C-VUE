interface ConsoleOutputProps {
  output: string[];
}

export function ConsoleOutput({ output }: ConsoleOutputProps) {
  const lines = output.flatMap((chunk) => chunk.replace(/\n$/, '').split('\n'));

  if (lines.length === 0) {
    return (
      <div className="console-empty">
        <span aria-hidden="true">›</span> Aucune sortie. Utilisez printf pour afficher une valeur.
      </div>
    );
  }

  return (
    <ol className="console-lines">
      {lines.map((line, index) => (
        <li key={`${line}-${index}`}><span className="console-prompt" aria-hidden="true">›</span>{line}</li>
      ))}
    </ol>
  );
}
