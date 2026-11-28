import { useEffect, useRef } from 'react';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { cpp } from '@codemirror/lang-cpp';
import { HighlightStyle, bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { Compartment, EditorState, StateEffect, StateField, type Extension } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  GutterMarker,
  drawSelection,
  gutter,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';

interface CodeEditorProps {
  code: string;
  onChange: (code: string) => void;
  activeLine: number | null;
  errorLine: number | null;
  breakpoints: Set<number>;
  onToggleBreakpoint: (line: number) => void;
  onCursorLineChange: (line: number) => void;
  onRun: () => void;
  onStep: () => void;
  onStepBack: () => void;
  onReset: () => void;
}

const KEYWORDS = [
  'int', 'char', 'float', 'double', 'void', 'struct', 'typedef', 'const',
  'if', 'else', 'while', 'for', 'return', 'break', 'continue', 'sizeof', 'NULL',
  'malloc', 'calloc', 'free', 'printf',
];

const SNIPPETS = [
  { label: 'for', apply: 'for (int i = 0; i < 10; i++) {\n  \n}', detail: 'boucle for', type: 'keyword' },
  { label: 'while', apply: 'while (condition) {\n  \n}', detail: 'boucle while', type: 'keyword' },
  { label: 'if', apply: 'if (condition) {\n  \n}', detail: 'condition', type: 'keyword' },
  { label: 'malloc', apply: 'malloc(sizeof(Type))', detail: 'allocation sur le tas', type: 'function' },
  { label: 'printf', apply: 'printf("%d\\n", valeur);', detail: 'affichage', type: 'function' },
];

function cCompletions(context: CompletionContext) {
  const word = context.matchBefore(/[A-Za-z_]\w*/);
  if (!word || (word.from === word.to && !context.explicit)) return null;
  const source = context.state.doc.toString();
  const identifiers = new Set(source.match(/\b[A-Za-z_]\w*\b/g) ?? []);
  return {
    from: word.from,
    validFor: /^\w*$/,
    options: [
      ...SNIPPETS,
      ...KEYWORDS.map((label) => ({ label, type: 'keyword', detail: 'C' })),
      ...Array.from(identifiers)
        .filter((label) => !KEYWORDS.includes(label))
        .map((label) => ({ label, type: 'variable', detail: 'dans ce fichier' })),
    ],
  };
}

const setHighlight = StateEffect.define<{ line: number | null; error: boolean }>();

const highlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, transaction) {
    let next = decorations.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (!effect.is(setHighlight)) continue;
      const marks = [];
      if (effect.value.line) {
        const line = transaction.state.doc.line(Math.min(Math.max(effect.value.line, 1), transaction.state.doc.lines));
        marks.push(Decoration.line({ class: effect.value.error ? 'cm-errorLine' : 'cm-currentLine' }).range(line.from));
      }
      next = Decoration.set(marks);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

function breakpointGutter(set: Set<number>, onToggle: (line: number) => void): Extension {
  return gutter({
    class: 'cm-breakpointGutter',
    lineMarker: (view, line) => {
      const number = view.state.doc.lineAt(line.from).number;
      return new BreakpointMarker(number, set.has(number));
    },
    domEventHandlers: {
      mousedown: (view, line, event) => {
        event.preventDefault();
        onToggle(view.state.doc.lineAt(line.from).number);
        return true;
      },
    },
  });
}

class BreakpointMarker extends GutterMarker {
  constructor(readonly line: number, readonly enabled: boolean) {
    super();
  }

  eq(other: BreakpointMarker) {
    return other.line === this.line && other.enabled === this.enabled;
  }

  toDOM() {
    const element = document.createElement('span');
    element.className = `breakpoint-mark ${this.enabled ? 'is-set' : ''}`;
    element.dataset.line = String(this.line);
    element.title = this.enabled ? `Retirer le point d’arrêt ligne ${this.line}` : `Poser un point d’arrêt ligne ${this.line}`;
    return element;
  }
}

const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'var(--code-bg)',
    color: 'var(--ink)',
    fontSize: '13px',
    fontFamily: '"JetBrains Mono", monospace',
  },
  '.cm-scroller': {
    fontFamily: '"JetBrains Mono", monospace',
    lineHeight: '1.65',
    overflow: 'auto',
    scrollbarColor: 'var(--border-strong) var(--code-bg)',
  },
  '.cm-content': { padding: '12px 12px 24px 8px', caretColor: 'var(--accent)' },
  '.cm-line': { padding: '0 8px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-gutters': {
    backgroundColor: 'var(--code-gutter)',
    color: 'var(--ink-muted)',
    border: 'none',
    borderRight: '1px solid var(--border)',
    fontFamily: '"JetBrains Mono", monospace',
    fontSize: '11px',
  },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 6px', minWidth: '34px' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--code-active-gutter)', color: 'var(--ink)' },
  '.cm-currentLine': { backgroundColor: 'var(--code-active)', boxShadow: 'inset 2px 0 0 var(--accent)' },
  '.cm-errorLine': { backgroundColor: 'var(--error-bg)', boxShadow: 'inset 2px 0 0 var(--error)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'var(--selection)' },
  '.cm-breakpointGutter': { width: '22px', cursor: 'pointer' },
  '.cm-breakpointGutter .cm-gutterElement': { display: 'flex', alignItems: 'center', justifyContent: 'center' },
  '.breakpoint-mark': {
    width: '10px', height: '10px', border: '1px solid var(--border-strong)', background: 'transparent',
    display: 'block', padding: 0, cursor: 'pointer', borderRadius: '50%',
    transition: 'background-color 160ms ease, border-color 160ms ease',
  },
  '.cm-breakpointGutter:hover .breakpoint-mark': { borderColor: 'var(--error)', background: 'var(--error-bg)' },
  '.breakpoint-mark:focus-visible': { outline: '2px solid var(--accent)', outlineOffset: '2px' },
  '.breakpoint-mark.is-set': {
    background: 'var(--error)', borderColor: 'var(--error)', boxShadow: '0 0 0 2px var(--error-bg)',
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--paper)', border: '1px solid var(--border-strong)', color: 'var(--ink)',
    fontFamily: '"Manrope", sans-serif', fontSize: '12px', borderRadius: '8px',
    boxShadow: '0 8px 24px var(--shadow)',
  },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--accent)', color: 'var(--accent-ink)' },
  '.cm-completionLabel': { fontFamily: '"JetBrains Mono", monospace', fontSize: '12px' },
  '.cm-completionDetail': { fontFamily: '"Manrope", sans-serif', fontSize: '10px', color: 'var(--ink-muted)' },
});

const codeHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--code-keyword)', fontWeight: '700' },
  { tag: [tags.typeName, tags.className], color: 'var(--code-type)', fontWeight: '700' },
  { tag: [tags.number, tags.bool], color: 'var(--code-number)' },
  { tag: [tags.string, tags.character], color: 'var(--code-string)' },
  { tag: tags.comment, color: 'var(--code-comment)', fontStyle: 'italic' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--code-function)' },
  { tag: tags.operator, color: 'var(--ink)' },
]);

export function CodeEditor({
  code, onChange, activeLine, errorLine, breakpoints, onToggleBreakpoint, onCursorLineChange, onRun, onStep, onStepBack, onReset,
}: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const breakpointsCompartment = useRef(new Compartment());
  const callbacks = useRef({ onChange, onToggleBreakpoint, onCursorLineChange, onRun, onStep, onStepBack, onReset });
  const currentBreakpoints = useRef(breakpoints);
  callbacks.current = { onChange, onToggleBreakpoint, onCursorLineChange, onRun, onStep, onStepBack, onReset };
  currentBreakpoints.current = breakpoints;

  useEffect(() => {
    if (!host.current) return;

    const shortcuts = keymap.of([
      { key: 'Mod-Enter', run: () => { callbacks.current.onRun(); return true; } },
      {
        key: 'Mod-F9',
        run: (view) => {
          const line = view.state.doc.lineAt(view.state.selection.main.head).number;
          callbacks.current.onToggleBreakpoint(line);
          return true;
        },
      },
      { key: 'F10', run: () => { callbacks.current.onStep(); return true; } },
      { key: 'F9', run: () => { callbacks.current.onStepBack(); return true; } },
      { key: 'F8', run: () => { callbacks.current.onReset(); return true; } },
    ]);

    const extensions: Extension[] = [
      lineNumbers(),
      highlightActiveLineGutter(),
      history(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      autocompletion({ override: [cCompletions], activateOnTyping: true }),
      cpp(),
      syntaxHighlighting(codeHighlight),
      editorTheme,
      highlightField,
      shortcuts,
      breakpointsCompartment.current.of(breakpointGutter(currentBreakpoints.current, (line) => callbacks.current.onToggleBreakpoint(line))),
      keymap.of([...closeBracketsKeymap, ...completionKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ 'aria-label': 'Éditeur de code C' }),
      EditorView.updateListener.of((update: ViewUpdate) => {
        if (update.docChanged) callbacks.current.onChange(update.state.doc.toString());
        if (update.docChanged || update.selectionSet) {
          const line = update.state.doc.lineAt(update.state.selection.main.head).number;
          callbacks.current.onCursorLineChange(line);
        }
      }),
    ];

    const editor = new EditorView({
      state: EditorState.create({ doc: code, extensions }),
      parent: host.current,
    });
    editor.scrollDOM.tabIndex = 0;
    editor.scrollDOM.setAttribute('role', 'region');
    editor.scrollDOM.setAttribute('aria-label', 'Zone de code défilante');
    view.current = editor;

    return () => {
      editor.destroy();
      view.current = null;
    };
    // The editor is created once; prop changes are pushed through effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const editor = view.current;
    if (!editor || editor.state.doc.toString() === code) return;
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: code },
      selection: { anchor: Math.min(editor.state.selection.main.anchor, code.length) },
    });
  }, [code]);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    editor.dispatch({
      effects: breakpointsCompartment.current.reconfigure(
        breakpointGutter(breakpoints, (line) => callbacks.current.onToggleBreakpoint(line)),
      ),
    });
  }, [breakpoints]);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    editor.dispatch({ effects: setHighlight.of({ line: errorLine ?? activeLine, error: errorLine !== null }) });
  }, [activeLine, errorLine]);

  return <div className="code-editor" ref={host} />;
}
