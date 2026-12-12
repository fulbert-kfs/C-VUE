import { useEffect, useRef } from 'react';

interface CompilerFeedback {
  status: 'idle' | 'running' | 'ok' | 'error';
  message: string;
}

interface ConsoleOutputProps {
  output: string[];
  input: string;
  onInputChange: (value: string) => void;
  needsInput?: boolean;
  compiler?: CompilerFeedback;
  onCheckGcc?: () => void;
  onCheckClang?: () => void;
  clangStatus?: 'idle' | 'running' | 'ok' | 'error';
  clangMessage?: string;
  expectedOutput?: string;
  onExpectedOutputChange?: (value: string) => void;
  onCompare?: () => void;
  compareMessage?: string;
}

export function ConsoleOutput({ output, input, onInputChange, needsInput = false, compiler, onCheckGcc, onCheckClang, clangStatus = 'idle', clangMessage, expectedOutput = '', onExpectedOutputChange, onCompare, compareMessage }: ConsoleOutputProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lines = output.flatMap((chunk) => chunk.replace(/\n$/, '').split('\n'));

  useEffect(() => {
    if (needsInput) inputRef.current?.focus();
  }, [needsInput]);

  return (
    <div className="console">
      <div className="console-toolbar">
        <div>
          <span className="console-toolbar-title">Vérification compilateur (côté client)</span>
          <span className="console-toolbar-hint">Local instantané, ou Clang/LLVM WASM réel (téléchargé à la demande, puis mis en cache).</span>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="pixel-button"
            onClick={onCheckGcc}
            disabled={!onCheckGcc || compiler?.status === 'running'}
          >
            {compiler?.status === 'running' ? 'Vérification…' : 'Vérifier (local)'}
          </button>
          <button
            type="button"
            className="pixel-button"
            onClick={onCheckClang}
            disabled={!onCheckClang || clangStatus === 'running'}
            title="Compile avec Clang/LLVM WebAssembly (téléchargement ~60 Mo la première fois, mis en cache navigateur)"
          >
            {clangStatus === 'running' ? 'Clang WASM…' : 'Compiler avec Clang WASM'}
          </button>
        </div>
      </div>

      {compiler && compiler.status !== 'idle' ? (
        <div className={`compiler-result is-${compiler.status}`} role="status" aria-live="polite">
          <p className="compiler-result-title">
            {compiler.status === 'running' ? 'Vérification en cours…'
              : compiler.status === 'ok' ? 'Vérification locale : OK'
              : 'Vérification locale : problème détecté'}
          </p>
          {compiler.message ? <pre className="compiler-result-message">{compiler.message}</pre> : null}
        </div>
      ) : null}

      {clangStatus !== 'idle' ? (
        <div className={`compiler-result is-${clangStatus}`} role="status" aria-live="polite">
          <p className="compiler-result-title">
            {clangStatus === 'running' ? 'Clang/LLVM WASM : en cours…'
              : clangStatus === 'ok' ? 'Clang/LLVM WASM : compilation/exécution OK'
              : 'Clang/LLVM WASM : problème'}
          </p>
          {clangMessage ? <pre className="compiler-result-message">{clangMessage}</pre> : null}
        </div>
      ) : null}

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

      {onExpectedOutputChange ? (
        <div className="console-input" style={{ borderTop: '1px solid var(--border)' }}>
          <label htmlFor="expected-output">Sortie attendue (comparaison)</label>
          <textarea
            id="expected-output"
            value={expectedOutput}
            rows={2}
            placeholder="Collez la sortie attendue pour comparer (côté client)"
            spellCheck={false}
            onChange={(event) => onExpectedOutputChange(event.target.value)}
          />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button type="button" className="pixel-button" onClick={onCompare} disabled={!onCompare}>Comparer la sortie</button>
            <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Compare la sortie de l’interpréteur à la sortie attendue (sans serveur).</span>
          </div>
          {compareMessage ? <pre className="compiler-result-message" style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>{compareMessage}</pre> : null}
        </div>
      ) : null}
    </div>
  );
}
