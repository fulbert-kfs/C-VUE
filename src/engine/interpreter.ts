import { CScopeError } from './lexer';
import { parse } from './parser';
import type { CType, Expr, Program, Stmt } from './types';

export type RValue =
  | { kind: 'number'; value: number }
  | { kind: 'char'; value: string }
  | { kind: 'string'; value: string }
  | { kind: 'pointer'; cellId: string | null; offset: number }
  | { kind: 'list'; items: RValue[] }
  | { kind: 'sizeof'; bytes: number; typeHint?: CType }
  | { kind: 'void' };

export interface Cell {
  id: string;
  address: string;
  region: 'stack' | 'heap';
  type: CType;
  structName?: string;
  slots: Record<string, RValue>;
  size: number;
  freed: boolean;
  label?: string;
  frameId?: string;
}

export interface Variable {
  name: string;
  cellId: string;
  type: CType;
}

export interface Frame {
  id: string;
  name: string;
  vars: Record<string, Variable>;
  parentId?: string;
}

export type StepKind = 'start' | 'decl' | 'assign' | 'branch' | 'call' | 'alloc' | 'free' | 'return' | 'error';

export interface StepSnapshot {
  index: number;
  line: number | null;
  explanation: string;
  kind: StepKind;
  cells: Cell[];
  frames: Frame[];
  activeFrameId: string | null;
  variables: Variable[];
  output: string[];
  warnings: string[];
  changedCellIds: string[];
}

export interface RunResult {
  steps: StepSnapshot[];
  error?: { line: number; message: string };
}

interface PendingEvent {
  line: number | null;
  explanation: string;
  kind: StepKind;
  changedCellIds: string[];
  cells: Cell[];
  frames: Frame[];
  activeFrameId: string | null;
  variables: Variable[];
  output: string[];
  warnings: string[];
}

interface LValue {
  cellId: string;
  slot: string;
  offset: number;
}

type Flow =
  | { type: 'normal' }
  | { type: 'return'; value: RValue }
  | { type: 'break' }
  | { type: 'continue' };

interface Context {
  program: Program;
  cells: Map<string, Cell>;
  frames: Frame[];
  output: string[];
  warnings: string[];
  events: PendingEvent[];
  cellCounter: number;
  heapAddress: number;
  stackAddress: number;
  frameCounter: number;
  stepCount: number;
  maxSteps: number;
}

const MAX_STEPS = 600;
const MAX_LOOP_ITERATIONS = 200;

function clone<T>(value: T): T {
  return structuredClone(value);
}

function typeSize(type: CType, program: Program, line = 1): number {
  switch (type.kind) {
    case 'primitive':
      return type.name === 'char' ? 1 : type.name === 'double' ? 8 : 4;
    case 'pointer':
      return 8;
    case 'array':
      return type.length * typeSize(type.of, program, line);
    case 'struct': {
      const def = program.structs[type.name];
      if (!def) throw new CScopeError(`Structure « ${type.name} » inconnue.`, line, 'execution');
      return def.fields.reduce((sum, field) => sum + typeSize(field.type, program, line), 0);
    }
  }
}

function typeName(type: CType): string {
  switch (type.kind) {
    case 'primitive':
      return type.name;
    case 'pointer':
      return `${typeName(type.to)}*`;
    case 'array':
      return `${typeName(type.of)}[${type.length}]`;
    case 'struct':
      return type.name;
  }
}

function defaultValue(type: CType, program: Program, line = 1): RValue {
  switch (type.kind) {
    case 'pointer':
      return { kind: 'pointer', cellId: null, offset: 0 };
    case 'primitive':
      return type.name === 'char' ? { kind: 'char', value: '\0' } : { kind: 'number', value: 0 };
    case 'array': {
      const slots: Record<string, RValue> = {};
      for (let i = 0; i < type.length; i += 1) slots[String(i)] = defaultValue(type.of, program, line);
      return { kind: 'list', items: Object.values(slots) };
    }
    case 'struct': {
      const def = program.structs[type.name];
      if (!def) throw new CScopeError(`Structure « ${type.name} » inconnue.`, line, 'execution');
      const slots: Record<string, RValue> = {};
      for (const field of def.fields) slots[field.name] = defaultValue(field.type, program, line);
      return { kind: 'list', items: Object.values(slots) };
    }
  }
}

function emptySlots(type: CType, program: Program, line = 1): Record<string, RValue> {
  const slots: Record<string, RValue> = {};
  if (type.kind === 'primitive') slots.value = defaultValue(type, program, line);
  if (type.kind === 'pointer') slots.value = { kind: 'pointer', cellId: null, offset: 0 };
  if (type.kind === 'array') {
    for (let i = 0; i < type.length; i += 1) slots[String(i)] = defaultValue(type.of, program, line);
  }
  if (type.kind === 'struct') {
    const def = program.structs[type.name];
    if (!def) throw new CScopeError(`Structure « ${type.name} » inconnue.`, line, 'execution');
    for (const field of def.fields) slots[field.name] = defaultValue(field.type, program, line);
  }
  return slots;
}

function currentFrame(ctx: Context): Frame {
  return ctx.frames[ctx.frames.length - 1];
}

function findVariable(ctx: Context, name: string): Variable | undefined {
  for (let i = ctx.frames.length - 1; i >= 0; i -= 1) {
    const variable = ctx.frames[i].vars[name];
    if (variable) return variable;
  }
  return undefined;
}

function visibleVariables(ctx: Context): Variable[] {
  const seen = new Set<string>();
  const result: Variable[] = [];
  for (let i = ctx.frames.length - 1; i >= 0; i -= 1) {
    for (const variable of Object.values(ctx.frames[i].vars)) {
      if (!seen.has(variable.name)) {
        seen.add(variable.name);
        result.push(variable);
      }
    }
  }
  return result;
}

function snapshot(ctx: Context): PendingEvent {
  return {
    line: null,
    explanation: '',
    kind: 'decl',
    changedCellIds: [],
    cells: Array.from(ctx.cells.values()).map((cell) => clone(cell)),
    frames: clone(ctx.frames),
    activeFrameId: currentFrame(ctx)?.id ?? null,
    variables: visibleVariables(ctx).map((v) => clone(v)),
    output: [...ctx.output],
    warnings: [...ctx.warnings],
  };
}

function emit(ctx: Context, line: number | null, explanation: string, kind: StepKind, changedCellIds: string[] = []): void {
  ctx.stepCount += 1;
  if (ctx.stepCount > ctx.maxSteps) {
    throw new CScopeError('Trop d’étapes exécutées. La boucle est-elle infinie ?', line ?? 1, 'execution');
  }
  ctx.events.push({ ...snapshot(ctx), line, explanation, kind, changedCellIds });
}

function* flush(ctx: Context): Generator<PendingEvent, void> {
  while (ctx.events.length > 0) {
    yield ctx.events.shift()!;
  }
}

function allocateCell(
  ctx: Context,
  type: CType,
  region: 'stack' | 'heap',
  label?: string,
  line = 1,
): Cell {
  const id = `c${ctx.cellCounter++}`;
  const address =
    region === 'heap'
      ? `0x${(ctx.heapAddress += 16).toString(16).toUpperCase().padStart(4, '0')}`
      : `0x${(ctx.stackAddress -= 16).toString(16).toUpperCase().padStart(4, '0')}`;
  const cell: Cell = {
    id,
    address,
    region,
    type: clone(type),
    structName: type.kind === 'struct' ? type.name : undefined,
    slots: emptySlots(type, ctx.program, line),
    size: typeSize(type, ctx.program, line),
    freed: false,
    label,
    frameId: region === 'stack' ? currentFrame(ctx)?.id : undefined,
  };
  ctx.cells.set(id, cell);
  return cell;
}

function readSlot(cell: Cell, slot: string, line = 1): RValue {
  const value = cell.slots[slot];
  if (!value) {
    throw new CScopeError(`Le champ « ${slot} » n’existe pas sur ${cell.structName ?? cell.type.kind}.`, line, 'execution');
  }
  return value;
}

function writeSlot(cell: Cell, slot: string, value: RValue): void {
  cell.slots[slot] = value;
}

function numeric(value: RValue): number {
  switch (value.kind) {
    case 'number':
      return value.value;
    case 'char':
      return value.value.charCodeAt(0) || 0;
    case 'pointer':
      return value.cellId ? 1 : 0;
    case 'sizeof':
      return value.bytes;
    default:
      return 0;
  }
}

function divideNumbers(a: number, b: number, op: '/' | '%', line: number): number {
  if (b === 0) {
    throw new CScopeError(op === '/' ? 'Division par zéro.' : 'Modulo par zéro.', line, 'execution');
  }
  return op === '/' ? Math.trunc(a / b) : a % b;
}

function truthy(value: RValue): boolean {
  if (value.kind === 'pointer') return value.cellId !== null;
  if (value.kind === 'string') return value.value.length > 0;
  return numeric(value) !== 0;
}

function formatValue(value: RValue, cells: Map<string, Cell>): string {
  switch (value.kind) {
    case 'number':
      return String(Number.isInteger(value.value) ? value.value : Math.round(value.value * 100) / 100);
    case 'char':
      return value.value === '\0' ? "'\\0'" : `'${value.value}'`;
    case 'string':
      return value.value;
    case 'pointer': {
      if (value.cellId === null) return 'NULL';
      const cell = cells.get(value.cellId);
      return cell ? `${cell.address}${value.offset ? `+${value.offset}` : ''}` : 'NULL';
    }
    case 'sizeof':
      return String(value.bytes);
    case 'list':
      return '{ ... }';
    case 'void':
      return '(void)';
  }
}

function resolveLValue(expr: Expr, ctx: Context): LValue {
  switch (expr.kind) {
    case 'ident': {
      const variable = findVariable(ctx, expr.name);
      if (!variable) throw new CScopeError(`Variable « ${expr.name} » inconnue.`, expr.line, 'execution');
      const cell = ctx.cells.get(variable.cellId);
      if (!cell) throw new CScopeError(`Cellule introuvable pour « ${expr.name} ».`, expr.line, 'execution');
      return { cellId: variable.cellId, slot: cell.type.kind === 'primitive' || cell.type.kind === 'pointer' ? 'value' : '0', offset: 0 };
    }
    case 'member': {
      const object = evalExpr(expr.object, ctx);
      if (object.kind !== 'pointer' || object.cellId === null) {
        throw new CScopeError(`Accès membre « ${expr.name} » sur un pointeur NULL.`, expr.line, 'execution');
      }
      const cell = ctx.cells.get(object.cellId);
      if (!cell || cell.freed) throw new CScopeError(`Accès à un bloc libéré ou invalide.`, expr.line, 'execution');
      return { cellId: object.cellId, slot: expr.name, offset: 0 };
    }
    case 'index': {
      const object = evalExpr(expr.object, ctx);
      if (object.kind !== 'pointer' || object.cellId === null) {
        throw new CScopeError('Indexation sur un pointeur NULL.', expr.line, 'execution');
      }
      const index = Math.trunc(numeric(evalExpr(expr.index, ctx)));
      return { cellId: object.cellId, slot: String(object.offset + index), offset: object.offset + index };
    }
    case 'unary': {
      if (expr.op !== '*') throw new CScopeError('Expression non modifiable.', expr.line, 'execution');
      const pointer = evalExpr(expr.expr, ctx);
      if (pointer.kind !== 'pointer' || pointer.cellId === null) {
        throw new CScopeError('Déréférencement d’un pointeur NULL.', expr.line, 'execution');
      }
      const cell = ctx.cells.get(pointer.cellId);
      if (!cell || cell.freed) throw new CScopeError('Déréférencement d’un bloc libéré.', expr.line, 'execution');
      const slot = cell.type.kind === 'array' ? String(pointer.offset) : pointer.offset === 0 ? 'value' : String(pointer.offset);
      return { cellId: pointer.cellId, slot, offset: pointer.offset };
    }
    default:
      throw new CScopeError('Expression non modifiable.', expr.line, 'execution');
  }
}

function evaluateCall(name: string, args: Expr[], line: number, ctx: Context): RValue {
  const values = args.map((arg) => evalExpr(arg, ctx));

  if (name === 'printf' || name === 'puts') {
    if (values.length === 0 || values[0].kind !== 'string') {
      throw new CScopeError('printf attend une chaîne de format.', line, 'execution');
    }
    const format = values[0].value;
    let argIndex = 1;
    let text = '';
    for (let i = 0; i < format.length; i += 1) {
      if (format[i] !== '%') {
        text += format[i];
        continue;
      }
      if (format[i + 1] === '%') {
        text += '%';
        i += 1;
        continue;
      }
      const spec = format[i + 1];
      const value = values[argIndex++];
      if (value === undefined) {
        text += `%${spec}`;
        continue;
      }
      if (spec === 'c' && value.kind === 'char') text += value.value;
      else if (spec === 's') text += value.kind === 'string' ? value.value : formatValue(value, ctx.cells);
      else text += formatValue(value, ctx.cells);
      i += 1;
    }
    ctx.output.push(text);
    return { kind: 'number', value: text.length };
  }

  if (name === 'malloc' || name === 'calloc') {
    const sizeArg = values[0];
    if (!sizeArg || sizeArg.kind !== 'sizeof') {
      throw new CScopeError('malloc attend sizeof(Type) dans cette version de C Scope.', line, 'execution');
    }
    const type = sizeArg.typeHint ?? { kind: 'primitive', name: 'int' };
    const cell = allocateCell(ctx, type, 'heap', undefined, line);
    if (name === 'calloc') cell.slots = emptySlots(type, ctx.program, line);
    return { kind: 'pointer', cellId: cell.id, offset: 0 };
  }

  if (name === 'free') {
    const pointer = values[0];
    if (!pointer || pointer.kind !== 'pointer') throw new CScopeError('free attend un pointeur.', line, 'execution');
    if (pointer.cellId === null) return { kind: 'void' };
    const cell = ctx.cells.get(pointer.cellId);
    if (!cell) throw new CScopeError('Pointeur invalide passé à free.', line, 'execution');
    if (cell.freed) ctx.warnings.push(`Double free sur ${cell.address}.`);
    else cell.freed = true;
    return { kind: 'void' };
  }

  const fn = ctx.program.functions[name];
  if (!fn) {
    throw new CScopeError(
      `Fonction « ${name} » non prise en charge. Utilisez printf, malloc, free ou une fonction définie dans le fichier.`,
      line,
      'execution',
    );
  }

  const parent = currentFrame(ctx);
  const frame: Frame = {
    id: `f${ctx.frameCounter++}`,
    name,
    vars: {},
    parentId: parent?.id,
  };
  ctx.frames.push(frame);
  fn.params.forEach((param, index) => {
    const cell = allocateCell(ctx, param.type, 'stack', param.name, fn.line);
    writeSlot(cell, 'value', values[index] ?? defaultValue(param.type, ctx.program, fn.line));
    frame.vars[param.name] = { name: param.name, cellId: cell.id, type: param.type };
  });

  let flow: Flow = { type: 'normal' };
  const iterator = execBlock(fn.body, ctx);
  while (true) {
    const result = iterator.next();
    if (result.done) {
      flow = result.value;
      break;
    }
  }

  ctx.frames.pop();
  for (const cell of ctx.cells.values()) {
    if (cell.frameId === frame.id) ctx.cells.delete(cell.id);
  }

  return flow.type === 'return' ? flow.value : { kind: 'void' };
}

function evalExpr(expr: Expr, ctx: Context): RValue {
  switch (expr.kind) {
    case 'number':
      return { kind: 'number', value: expr.value };
    case 'char':
      return { kind: 'char', value: expr.value };
    case 'string':
      return { kind: 'string', value: expr.value };
    case 'null':
      return { kind: 'pointer', cellId: null, offset: 0 };
    case 'ident': {
      if (expr.name === 'NULL') return { kind: 'pointer', cellId: null, offset: 0 };
      const variable = findVariable(ctx, expr.name);
      if (!variable) throw new CScopeError(`Variable « ${expr.name} » inconnue.`, expr.line, 'execution');
      const cell = ctx.cells.get(variable.cellId);
      if (!cell) throw new CScopeError(`Cellule introuvable pour « ${expr.name} ».`, expr.line, 'execution');
      if (cell.freed) throw new CScopeError(`« ${expr.name} » référence un bloc libéré.`, expr.line, 'execution');
      if (cell.type.kind === 'struct' || cell.type.kind === 'array') {
        return { kind: 'pointer', cellId: cell.id, offset: 0 };
      }
      return readSlot(cell, 'value', expr.line);
    }
    case 'sizeof': {
      const type = expr.type ?? inferExprType(expr.expr!, ctx);
      return { kind: 'sizeof', bytes: typeSize(type, ctx.program, expr.line), typeHint: type };
    }
    case 'initList':
      return { kind: 'list', items: expr.items.map((item) => evalExpr(item, ctx)) };
    case 'unary': {
      if (expr.op === '&') {
        const lvalue = resolveLValue(expr.expr, ctx);
        return { kind: 'pointer', cellId: lvalue.cellId, offset: lvalue.offset };
      }
      if (expr.op === '*') {
        const pointer = evalExpr(expr.expr, ctx);
        if (pointer.kind !== 'pointer' || pointer.cellId === null) {
          throw new CScopeError('Déréférencement d’un pointeur NULL.', expr.line, 'execution');
        }
        const cell = ctx.cells.get(pointer.cellId);
        if (!cell || cell.freed) throw new CScopeError('Déréférencement d’un bloc libéré.', expr.line, 'execution');
        const slot = cell.type.kind === 'array' ? String(pointer.offset) : pointer.offset === 0 ? 'value' : String(pointer.offset);
        return readSlot(cell, slot, expr.line);
      }
      const value = evalExpr(expr.expr, ctx);
      if (expr.op === '!') return { kind: 'number', value: truthy(value) ? 0 : 1 };
      return { kind: 'number', value: expr.op === '-' ? -numeric(value) : numeric(value) };
    }
    case 'binary': {
      const left = evalExpr(expr.left, ctx);
      if (expr.op === '&&') return truthy(left) ? (truthy(evalExpr(expr.right, ctx)) ? { kind: 'number', value: 1 } : { kind: 'number', value: 0 }) : { kind: 'number', value: 0 };
      if (expr.op === '||') return truthy(left) ? { kind: 'number', value: 1 } : (truthy(evalExpr(expr.right, ctx)) ? { kind: 'number', value: 1 } : { kind: 'number', value: 0 });
      const right = evalExpr(expr.right, ctx);
      if (left.kind === 'pointer' && (expr.op === '+' || expr.op === '-')) {
        const delta = numeric(right) * (expr.op === '-' ? -1 : 1);
        return { kind: 'pointer', cellId: left.cellId, offset: left.offset + delta };
      }
      const a = numeric(left);
      const b = numeric(right);
      switch (expr.op) {
        case '+': return { kind: 'number', value: a + b };
        case '-': return { kind: 'number', value: a - b };
        case '*': return { kind: 'number', value: a * b };
        case '/': return { kind: 'number', value: divideNumbers(a, b, '/', expr.line) };
        case '%': return { kind: 'number', value: divideNumbers(a, b, '%', expr.line) };
        case '==': return { kind: 'number', value: equalValues(left, right) ? 1 : 0 };
        case '!=': return { kind: 'number', value: equalValues(left, right) ? 0 : 1 };
        case '<': return { kind: 'number', value: a < b ? 1 : 0 };
        case '>': return { kind: 'number', value: a > b ? 1 : 0 };
        case '<=': return { kind: 'number', value: a <= b ? 1 : 0 };
        case '>=': return { kind: 'number', value: a >= b ? 1 : 0 };
        default: throw new CScopeError(`Opérateur « ${expr.op} » non pris en charge.`, expr.line, 'execution');
      }
    }
    case 'assign': {
      const lvalue = resolveLValue(expr.left, ctx);
      const cell = ctx.cells.get(lvalue.cellId)!;
      const previous = readSlot(cell, lvalue.slot, expr.line);
      const right = evalExpr(expr.right, ctx);
      let value = right;
      if (expr.op !== '=') {
        const binaryOp = expr.op.slice(0, 1);
        const a = numeric(previous);
        const b = numeric(right);
        const result = binaryOp === '+'
          ? a + b
          : binaryOp === '-'
            ? a - b
            : binaryOp === '*'
              ? a * b
              : divideNumbers(a, b, binaryOp as '/' | '%', expr.line);
        value = { kind: 'number', value: result };
      }
      writeSlot(cell, lvalue.slot, value);
      return value;
    }
    case 'member': {
      const object = evalExpr(expr.object, ctx);
      if (object.kind !== 'pointer' || object.cellId === null) {
        throw new CScopeError(`Accès à « ${expr.name} » sur un pointeur NULL.`, expr.line, 'execution');
      }
      const cell = ctx.cells.get(object.cellId);
      if (!cell || cell.freed) throw new CScopeError('Accès à un bloc libéré.', expr.line, 'execution');
      if (!(expr.name in cell.slots)) {
        throw new CScopeError(`Le membre « ${expr.name} » n’existe pas dans ${cell.structName ?? 'cette structure'}.`, expr.line, 'execution');
      }
      return readSlot(cell, expr.name, expr.line);
    }
    case 'index': {
      const object = evalExpr(expr.object, ctx);
      if (object.kind !== 'pointer' || object.cellId === null) {
        throw new CScopeError('Indexation sur un pointeur NULL.', expr.line, 'execution');
      }
      const index = Math.trunc(numeric(evalExpr(expr.index, ctx)));
      const cell = ctx.cells.get(object.cellId);
      if (!cell || cell.freed) throw new CScopeError('Accès à un bloc libéré.', expr.line, 'execution');
      return readSlot(cell, String(object.offset + index), expr.line);
    }
    case 'postfix': {
      const lvalue = resolveLValue(expr.expr, ctx);
      const cell = ctx.cells.get(lvalue.cellId)!;
      const previous = numeric(readSlot(cell, lvalue.slot, expr.line));
      const next = expr.op === '++' ? previous + 1 : previous - 1;
      writeSlot(cell, lvalue.slot, { kind: 'number', value: next });
      return { kind: 'number', value: previous };
    }
    case 'call':
      return evaluateCall(expr.name, expr.args, expr.line, ctx);
  }
}

function equalValues(a: RValue, b: RValue): boolean {
  if (a.kind === 'pointer' || b.kind === 'pointer') {
    const ap = a.kind === 'pointer' ? a : { kind: 'pointer' as const, cellId: null, offset: 0 };
    const bp = b.kind === 'pointer' ? b : { kind: 'pointer' as const, cellId: null, offset: 0 };
    return ap.cellId === bp.cellId && ap.offset === bp.offset;
  }
  return numeric(a) === numeric(b);
}

function inferExprType(expr: Expr, ctx: Context): CType {
  if (expr.kind === 'ident') {
    const variable = findVariable(ctx, expr.name);
    if (variable) return variable.type;
  }
  const value = evalExpr(expr, ctx);
  if (value.kind === 'sizeof' && value.typeHint) return value.typeHint;
  if (value.kind === 'pointer') return { kind: 'pointer', to: { kind: 'primitive', name: 'void' } };
  return { kind: 'primitive', name: 'int' };
}

function exprText(expr: Expr): string {
  switch (expr.kind) {
    case 'ident': return expr.name;
    case 'number': return String(expr.value);
    case 'null': return 'NULL';
    case 'string': return `"${expr.value.replace(/\n/g, '\\n')}"`;
    case 'char': return `'${expr.value}'`;
    case 'member': return `${exprText(expr.object)}${expr.arrow ? '->' : '.'}${expr.name}`;
    case 'index': return `${exprText(expr.object)}[${exprText(expr.index)}]`;
    case 'unary': return `${expr.op}${exprText(expr.expr)}`;
    case 'assign': return `${exprText(expr.left)} ${expr.op} ${exprText(expr.right)}`;
    case 'call': return `${expr.name}(${expr.args.map(exprText).join(', ')})`;
    default: return '...';
  }
}

function describeDecl(stmt: Extract<Stmt, { kind: 'decl' }>, ctx: Context, cell: Cell, value?: RValue): string {
  const name = stmt.name;
  if (stmt.init?.kind === 'call' && (stmt.init.name === 'malloc' || stmt.init.name === 'calloc') && stmt.type.kind === 'pointer') {
    return `Allocation de ${typeName(stmt.type.to)} sur le tas. ${name} pointe vers ${formatValue(value ?? readSlot(cell, 'value'), ctx.cells)}.`;
  }
  if (stmt.init?.kind === 'initList') {
    return `Création de ${name} (${typeName(stmt.type)}) avec ${stmt.init.items.length} valeurs initiales.`;
  }
  if (cell.type.kind === 'pointer') {
    return `Création du pointeur ${name} : ${formatValue(value ?? readSlot(cell, 'value'), ctx.cells)}.`;
  }
  if (stmt.init && value) {
    return `Création de ${name} = ${formatValue(value, ctx.cells)}.`;
  }
  return `Création de ${name} (${typeName(stmt.type)}), non initialisé.`;
}

function describeAssignment(expr: Extract<Expr, { kind: 'assign' }>, ctx: Context, value: RValue): string {
  const target = exprText(expr.left);
  if (value.kind === 'pointer') {
    const cell = value.cellId ? ctx.cells.get(value.cellId) : undefined;
    const label = value.cellId === null
      ? 'NULL'
      : `${cell?.label ? `${cell.label} (${cell.address})` : cell?.address ?? 'bloc'}`;
    return `${target} pointe maintenant vers ${label}.`;
  }
  return `${target} reçoit la valeur ${formatValue(value, ctx.cells)}.`;
}

function* execStmt(stmt: Stmt, ctx: Context): Generator<PendingEvent, Flow> {
  switch (stmt.kind) {
    case 'empty':
      return { type: 'normal' };

    case 'decl': {
      const type = stmt.type;
      let cell: Cell;
      if (stmt.arraySize || type.kind === 'array') {
        const length = stmt.arraySize
          ? Math.trunc(numeric(evalExpr(stmt.arraySize, ctx)))
          : type.kind === 'array' ? type.length : 0;
        const elementType = type.kind === 'array' ? type.of : type;
        const arrayType: CType = { kind: 'array', of: elementType, length };
        cell = allocateCell(ctx, arrayType, 'stack', stmt.name, stmt.line);
      } else {
        cell = allocateCell(ctx, type, 'stack', stmt.name, stmt.line);
      }

      let initValue: RValue | undefined;
      if (stmt.init) {
        const value = evalExpr(stmt.init, ctx);
        initValue = value;
        if (value.kind === 'list') {
          value.items.forEach((item, index) => writeSlot(cell, String(index), item));
        } else {
          writeSlot(cell, cell.type.kind === 'array' ? '0' : 'value', value);
        }
      }

      currentFrame(ctx).vars[stmt.name] = { name: stmt.name, cellId: cell.id, type: cell.type };
      const explanation = describeDecl(stmt, ctx, cell, initValue);
      emit(ctx, stmt.line, explanation, cell.type.kind === 'pointer' && stmt.init?.kind === 'call' ? 'alloc' : 'decl', [cell.id]);
      yield* flush(ctx);
      return { type: 'normal' };
    }

    case 'exprStmt': {
      const expr = stmt.expr;
      const before = ctx.output.length;
      const value = evalExpr(expr, ctx);
      let explanation: string;
      let kind: StepKind = 'assign';
      if (expr.kind === 'call' && expr.name === 'malloc') {
        kind = 'alloc';
        explanation = `Allocation d’un bloc sur le tas (${formatValue(value, ctx.cells)}).`;
      } else if (expr.kind === 'call' && expr.name === 'free') {
        kind = 'free';
        explanation = 'Bloc libéré sur le tas.';
      } else if (expr.kind === 'call' && expr.name === 'printf' && ctx.output.length > before) {
        kind = 'call';
        explanation = `Affichage : « ${ctx.output[ctx.output.length - 1].replace(/\n/g, '\\n')} ».`;
      } else if (expr.kind === 'assign') {
        explanation = describeAssignment(expr, ctx, value);
      } else {
        explanation = `Évaluation de ${exprText(expr)}.`;
      }
      emit(ctx, stmt.line, explanation, kind);
      yield* flush(ctx);
      return { type: 'normal' };
    }

    case 'block':
      return yield* execBlock(stmt, ctx);

    case 'if': {
      const condition = truthy(evalExpr(stmt.cond, ctx));
      emit(ctx, stmt.line, `Condition ${exprText(stmt.cond)} : ${condition ? 'vraie' : 'fausse'}.`, 'branch');
      yield* flush(ctx);
      if (condition) return yield* execStmt(stmt.then, ctx);
      if (stmt.otherwise) return yield* execStmt(stmt.otherwise, ctx);
      return { type: 'normal' };
    }

    case 'while': {
      let iterations = 0;
      while (true) {
        if (iterations++ > MAX_LOOP_ITERATIONS) {
          throw new CScopeError('Boucle while trop longue, exécution arrêtée.', stmt.line, 'execution');
        }
        const condition = truthy(evalExpr(stmt.cond, ctx));
        emit(ctx, stmt.line, `Boucle : ${exprText(stmt.cond)} est ${condition ? 'vraie' : 'fausse'}.`, 'branch');
        yield* flush(ctx);
        if (!condition) break;
        const flow = yield* execStmt(stmt.body, ctx);
        if (flow.type === 'break') break;
        if (flow.type === 'return') return flow;
      }
      return { type: 'normal' };
    }

    case 'for': {
      if (stmt.init) yield* execStmt(stmt.init, ctx);
      let iterations = 0;
      while (true) {
        if (iterations++ > MAX_LOOP_ITERATIONS) {
          throw new CScopeError('Boucle for trop longue, exécution arrêtée.', stmt.line, 'execution');
        }
        if (stmt.cond) {
          const condition = truthy(evalExpr(stmt.cond, ctx));
          emit(ctx, stmt.line, `Boucle : ${exprText(stmt.cond)} est ${condition ? 'vraie' : 'fausse'}.`, 'branch');
          yield* flush(ctx);
          if (!condition) break;
        }
        const flow = yield* execStmt(stmt.body, ctx);
        if (flow.type === 'break') break;
        if (flow.type === 'return') return flow;
        if (stmt.update) {
          evalExpr(stmt.update, ctx);
          emit(ctx, stmt.line, `Incrément : ${exprText(stmt.update)}.`, 'assign');
          yield* flush(ctx);
        }
      }
      return { type: 'normal' };
    }

    case 'return': {
      const value = stmt.expr ? evalExpr(stmt.expr, ctx) : { kind: 'void' as const };
      emit(ctx, stmt.line, stmt.expr ? `Retour de ${formatValue(value, ctx.cells)}.` : 'Retour.', 'return');
      yield* flush(ctx);
      return { type: 'return', value };
    }

    case 'break':
      emit(ctx, stmt.line, 'Sortie de la boucle.', 'branch');
      yield* flush(ctx);
      return { type: 'break' };

    case 'continue':
      emit(ctx, stmt.line, 'Passage à l’itération suivante.', 'branch');
      yield* flush(ctx);
      return { type: 'continue' };
  }
}

function* execBlock(block: import('./types').BlockStmt, ctx: Context): Generator<PendingEvent, Flow> {
  for (const statement of block.statements) {
    const flow = yield* execStmt(statement, ctx);
    if (flow.type !== 'normal') return flow;
  }
  return { type: 'normal' };
}

function detectLeaks(ctx: Context): void {
  const referenced = new Set<string>();
  for (const variable of visibleVariables(ctx)) {
    const cell = ctx.cells.get(variable.cellId);
    if (!cell) continue;
    for (const value of Object.values(cell.slots)) {
      if (value.kind === 'pointer' && value.cellId) referenced.add(value.cellId);
    }
  }
  for (const cell of ctx.cells.values()) {
    for (const value of Object.values(cell.slots)) {
      if (value.kind === 'pointer' && value.cellId) referenced.add(value.cellId);
    }
  }
  for (const cell of ctx.cells.values()) {
    if (cell.region === 'heap' && !cell.freed && !referenced.has(cell.id)) {
      ctx.warnings.push(`Fuite possible : le bloc ${cell.address} n’est plus référencé.`);
    }
  }
}

export function runProgram(source: string): RunResult {
  const program = parse(source);
  const ctx: Context = {
    program,
    cells: new Map(),
    frames: [],
    output: [],
    warnings: [],
    events: [],
    cellCounter: 0,
    heapAddress: 0x1000,
    stackAddress: 0x7f00,
    frameCounter: 0,
    stepCount: 0,
    maxSteps: MAX_STEPS,
  };

  const rootFrame: Frame = { id: 'root', name: 'global', vars: {} };
  ctx.frames.push(rootFrame);

  const initial = snapshot(ctx);
  const steps: StepSnapshot[] = [
    {
      ...initial,
      index: 0,
      line: null,
      explanation: 'Programme chargé. Appuyez sur « Pas à pas » pour commencer.',
      kind: 'start',
      cells: initial.cells,
      frames: initial.frames,
      variables: initial.variables,
      output: initial.output,
      warnings: initial.warnings,
      changedCellIds: [],
    },
  ];

  const collected: PendingEvent[] = [];
  const drain = (iterator: Generator<PendingEvent, Flow>) => {
    while (true) {
      const result = iterator.next();
      if (result.done) break;
      collected.push(result.value);
    }
  };

  try {
    drain(execBlock({ kind: 'block', statements: program.globals, line: 1 }, ctx));

    const main = program.functions.main;
    if (main) drain(execBlock(main.body, ctx));

    detectLeaks(ctx);
    const finished = snapshot(ctx);
    finished.explanation = ctx.warnings.length > 0
      ? `Exécution terminée. ${ctx.warnings.length} avertissement(s).`
      : 'Exécution terminée.';
    finished.kind = 'return';
    finished.line = null;
    collected.push(finished);

    for (const pending of collected) {
      steps.push({
        ...pending,
        index: steps.length,
        cells: pending.cells,
        frames: pending.frames,
        variables: pending.variables,
        output: pending.output,
        warnings: pending.warnings,
      });
    }
  } catch (error) {
    for (const pending of collected) {
      steps.push({
        ...pending,
        index: steps.length,
        cells: pending.cells,
        frames: pending.frames,
        variables: pending.variables,
        output: pending.output,
        warnings: pending.warnings,
      });
    }
    if (error instanceof CScopeError) {
      const current = snapshot(ctx);
      steps.push({
        ...current,
        index: steps.length,
        line: error.line,
        explanation: `Erreur : ${error.message}`,
        kind: 'error',
        cells: current.cells,
        frames: current.frames,
        variables: current.variables,
        output: current.output,
        warnings: [...current.warnings, error.message],
        changedCellIds: [],
      });
      return { steps, error: { line: error.line, message: error.message } };
    }
    throw error;
  }

  return { steps };
}

export { typeName, formatValue };
