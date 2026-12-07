import { useEffect, useRef } from 'react';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { cpp } from '@codemirror/lang-cpp';
import { linter, setDiagnostics, type Diagnostic } from '@codemirror/lint';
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
  hoverTooltip,
  keymap,
  lineNumbers,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';

export interface VariableHoverInfo {
  type: string;
  value: string;
  address: string;
}

interface CodeEditorProps {
  code: string;
  onChange: (code: string) => void;
  activeLine: number | null;
  errorLine: number | null;
  errorMessage: string | null;
  hoverInfo: Record<string, VariableHoverInfo>;
  breakpoints: Set<number> | Map<number, string>;
  onToggleBreakpoint: (line: number) => void;
  onCursorLineChange: (line: number) => void;
  onRun: () => void;
  onStep: () => void;
  onStepBack: () => void;
  onReset: () => void;
}

const KEYWORDS = [
  'int', 'char', 'float', 'double', 'void', 'struct', 'typedef', 'const',
  'short', 'long', 'signed', 'unsigned',
  'if', 'else', 'while', 'for', 'return', 'break', 'continue', 'sizeof', 'NULL',
  'printf', 'scanf', 'puts', 'putchar', 'malloc', 'calloc', 'free', 'abs', 'labs',
  'strlen', 'strcmp', 'strcpy', 'strcat',
  'sqrt', 'pow', 'fabs', 'floor', 'ceil', 'round', 'log', 'exp',
  'isalpha', 'isdigit', 'isalnum', 'isspace', 'tolower', 'toupper',
  'EOF', 'EXIT_SUCCESS', 'EXIT_FAILURE', 'INT_MAX', 'UINT_MAX', 'M_PI', 'M_E',
];

const SNIPPETS = [
  { label: 'for', apply: 'for (int i = 0; i < 10; i++) {\n  \n}', detail: 'boucle for', type: 'keyword' },
  { label: 'while', apply: 'while (condition) {\n  \n}', detail: 'boucle while', type: 'keyword' },
  { label: 'if', apply: 'if (condition) {\n  \n}', detail: 'condition', type: 'keyword' },
  { label: 'include', apply: '#include <stdio.h>\n', detail: 'en-tête de bibliothèque', type: 'keyword' },
  { label: 'define', apply: '#define TAILLE 10\n', detail: 'macro objet', type: 'keyword' },
  { label: 'malloc', apply: 'malloc(sizeof(Type))', detail: 'allocation sur le tas', type: 'function' },
  { label: 'printf', apply: 'printf("%d\\n", valeur);', detail: 'affichage', type: 'function' },
  { label: 'scanf', apply: 'scanf("%d", &valeur);', detail: 'lecture depuis l’entrée simulée', type: 'function' },
  { label: 'strlen', apply: 'strlen(texte)', detail: 'longueur de chaîne', type: 'function' },
  { label: 'sqrt', apply: 'sqrt(valeur)', detail: 'racine carrée (math.h)', type: 'function' },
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

function hoverTooltipSource(info: Record<string, VariableHoverInfo>) {
  return hoverTooltip((view, pos) => {
    const word = view.state.wordAt(pos);
    if (!word) return null;
    const name = view.state.sliceDoc(word.from, word.to);
    const details = info[name];
    if (!details) return null;
    return {
      pos: word.from,
      end: word.to,
      above: true,
      create() {
        const dom = document.createElement('div');
        dom.className = 'cm-hoverCard';
        const title = document.createElement('strong');
        title.textContent = name;
        const type = document.createElement('span');
        type.className = 'hover-type';
        type.textContent = details.type;
        const value = document.createElement('code');
        value.textContent = details.value;
        const address = document.createElement('span');
        address.className = 'hover-address';
        address.textContent = details.address;
        dom.append(title, type, value, address);
        return { dom };
      },
    };
  });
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

type BreakpointListener = [type: string, listener: EventListener];
const breakpointListeners = new WeakMap<HTMLElement, BreakpointListener[]>();

class BreakpointMarker extends GutterMarker {
  constructor(
    readonly line: number,
    readonly enabled: boolean,
    readonly onToggle: (line: number) => void,
  ) {
    super();
  }

  eq(other: BreakpointMarker) {
    return other.line === this.line && other.enabled === this.enabled;
  }

  toDOM() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `breakpoint-mark${this.enabled ? ' is-set' : ''}`;
    button.dataset.line = String(this.line);
    button.setAttribute('aria-pressed', String(this.enabled));
    const label = `${this.enabled ? 'Retirer' : 'Poser'} le point d’arrêt ligne ${this.line}`;
    button.setAttribute('aria-label', label);
    button.title = label;

    const enter = () => button.classList.add('is-hovered');
    const leave = () => button.classList.remove('is-hovered');
    const activate = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      this.onToggle(this.line);
    };
    const listeners: BreakpointListener[] = [
      ['mouseenter', enter],
      ['mouseleave', leave],
      ['focus', enter],
      ['blur', leave],
      ['click', activate],
      ['keydown', (event) => {
        if (event instanceof KeyboardEvent && (event.key === 'Enter' || event.key === ' ')) activate(event);
      }],
    ];
    for (const [type, listener] of listeners) button.addEventListener(type, listener);
    breakpointListeners.set(button, listeners);
    return button;
  }

  destroy(dom: HTMLElement) {
    const listeners = breakpointListeners.get(dom);
    if (!listeners) return;
    for (const [type, listener] of listeners) dom.removeEventListener(type, listener);
    breakpointListeners.delete(dom);
  }
}

function hasLine(set: Set<number> | Map<number, string>, line: number): boolean {
  return set instanceof Map ? set.has(line) : set.has(line);
}

function breakpointGutter(set: Set<number> | Map<number, string>, onToggle: (line: number) => void): Extension {
  return gutter({
    class: 'cm-breakpointGutter',
    lineMarker: (view, line) => {
      const number = view.state.doc.lineAt(line.from).number;
      return new BreakpointMarker(number, hasLine(set, number), onToggle);
    },
  });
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
  '.cm-lintRange-error': { backgroundImage: 'none', borderBottom: '2px wavy var(--error)' },
  '.cm-diagnostic': { padding: '6px 8px', fontFamily: '"Manrope", sans-serif', fontSize: '12px' },
  '.cm-diagnostic-error': { borderLeft: '3px solid var(--error)' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': { backgroundColor: 'var(--selection) !important' },
  '.cm-content ::selection': { backgroundColor: 'var(--selection)' },
  '&.cm-focused .cm-cursor': { borderLeftColor: 'var(--accent)' },
  '.cm-breakpointGutter': { width: '22px' },
  '.cm-breakpointGutter .cm-gutterElement': { padding: '0' },
  '.breakpoint-mark': {
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    width: '100%', height: '100%', padding: 0, border: 0, background: 'transparent', cursor: 'pointer',
  },
  '.breakpoint-mark::before': {
    content: '""', display: 'block', width: '10px', height: '10px',
    border: '1px solid var(--border-strong)', borderRadius: '50%', background: 'transparent',
    transition: 'background-color 160ms ease, border-color 160ms ease, box-shadow 160ms ease',
  },
  '.breakpoint-mark:hover::before, .breakpoint-mark.is-hovered::before, .breakpoint-mark:focus-visible::before': {
    borderColor: 'var(--error)', backgroundColor: 'var(--error-bg)',
  },
  '.breakpoint-mark:focus-visible': { outline: '2px solid var(--accent)', outlineOffset: '-2px' },
  '.breakpoint-mark.is-set::before': {
    backgroundColor: 'var(--error)', borderColor: 'var(--error)', boxShadow: '0 0 0 2px var(--error-bg)',
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--paper)', border: '1px solid var(--border-strong)', color: 'var(--ink)',
    fontFamily: '"Manrope", sans-serif', fontSize: '12px', borderRadius: '8px',
    boxShadow: '0 8px 24px var(--shadow)',
  },
  '.cm-tooltip.cm-tooltip-hover': { padding: '0', maxWidth: '280px' },
  '.cm-hoverCard': {
    display: 'grid', gap: '3px', padding: '8px 10px',
    fontFamily: '"JetBrains Mono", monospace', fontSize: '11px', lineHeight: '1.5',
  },
  '.cm-hoverCard strong': { color: 'var(--accent)', fontSize: '12px' },
  '.cm-hoverCard .hover-type': { color: 'var(--code-type)', fontWeight: '600' },
  '.cm-hoverCard .hover-address': { color: 'var(--ink-muted)' },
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
  code, onChange, activeLine, errorLine, errorMessage, hoverInfo, breakpoints, onToggleBreakpoint, onCursorLineChange, onRun, onStep, onStepBack, onReset,
}: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const breakpointsCompartment = useRef(new Compartment());
  const hoverCompartment = useRef(new Compartment());
  const currentHoverInfo = useRef(hoverInfo);
  currentHoverInfo.current = hoverInfo;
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
      hoverCompartment.current.of(hoverTooltipSource(currentHoverInfo.current)),
      cpp(),
      linter(null),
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
    editor.dispatch({ effects: hoverCompartment.current.reconfigure(hoverTooltipSource(hoverInfo)) });
  }, [hoverInfo]);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    editor.dispatch({ effects: setHighlight.of({ line: errorLine ?? activeLine, error: errorLine !== null }) });
  }, [activeLine, errorLine]);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const diagnostics: Diagnostic[] = [];
    if (errorLine !== null && errorMessage) {
      const line = editor.state.doc.line(Math.min(Math.max(errorLine, 1), editor.state.doc.lines));
      diagnostics.push({
        from: line.from,
        to: line.to,
        severity: 'error',
        source: 'C-VUE',
        message: errorMessage,
      });
    }
    editor.dispatch(setDiagnostics(editor.state, diagnostics));
  }, [errorLine, errorMessage]);

  return <div className="code-editor" ref={host} />;
}
