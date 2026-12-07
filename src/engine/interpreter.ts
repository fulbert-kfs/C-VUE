import { HEADER_CONSTANTS, HEADER_FUNCTIONS, type SupportedHeader } from './libraries';
import { CVueError } from './lexer';
import { parse, parseExpressionSource } from './parser';
import type { CType, Expr, PrimitiveName, Program, Stmt } from './types';

export type RValue =
  | { kind: 'number'; value: number }
  | { kind: 'bigint'; value: bigint }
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
  isConst?: boolean;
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
  /** Vrai quand scanf a manqué d’entrée : l’interface doit réclamer une valeur. */
  needsInput?: boolean;
  /** Sens de l’appel : lecture d’entrée (scanf) ou écriture de sortie. */
  operation?: 'read' | 'write';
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
  needsInput?: boolean;
  operation?: 'read' | 'write';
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
  input: string;
  inputPos: number;
  inputStarved: boolean;
  events: PendingEvent[];
  deferred: PendingEvent[];
  cellCounter: number;
  heapAddress: number;
  stackAddress: number;
  frameCounter: number;
  stepCount: number;
  maxSteps: number;
}

const MAX_STEPS = 600;
const MAX_LOOP_ITERATIONS = 200;

const PRIMITIVE_SIZES: Record<PrimitiveName, number> = {
  void: 0,
  char: 1,
  'signed char': 1,
  'unsigned char': 1,
  short: 2,
  'unsigned short': 2,
  int: 4,
  'unsigned int': 4,
  long: 8,
  'unsigned long': 8,
  'long long': 8,
  'unsigned long long': 8,
  float: 4,
  double: 8,
  'long double': 16,
};

function isCharType(name: PrimitiveName): boolean {
  return name === 'char' || name === 'signed char' || name === 'unsigned char';
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function typeSize(type: CType, program: Program, line = 1): number {
  switch (type.kind) {
    case 'primitive':
      return PRIMITIVE_SIZES[type.name];
    case 'pointer':
      return 8;
    case 'array':
      return type.length * typeSize(type.of, program, line);
    case 'struct': {
      const def = program.structs[type.name];
      if (!def) throw new CVueError(`Structure « ${type.name} » inconnue.`, line, 'execution');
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

function isBigIntType(name: PrimitiveName): boolean {
  return name === 'long' || name === 'unsigned long' || name === 'long long' || name === 'unsigned long long';
}

function defaultValue(type: CType, program: Program, line = 1): RValue {
  switch (type.kind) {
    case 'pointer':
      return { kind: 'pointer', cellId: null, offset: 0 };
    case 'primitive':
      if (isCharType(type.name)) return { kind: 'char', value: '\0' };
      if (isBigIntType(type.name)) return { kind: 'bigint', value: 0n };
      return { kind: 'number', value: 0 };
    case 'array': {
      const slots: Record<string, RValue> = {};
      for (let i = 0; i < type.length; i += 1) slots[String(i)] = defaultValue(type.of, program, line);
      return { kind: 'list', items: Object.values(slots) };
    }
    case 'struct': {
      const def = program.structs[type.name];
      if (!def) throw new CVueError(`Structure « ${type.name} » inconnue.`, line, 'execution');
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
    if (!def) throw new CVueError(`Structure « ${type.name} » inconnue.`, line, 'execution');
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

function emit(
  ctx: Context,
  line: number | null,
  explanation: string,
  kind: StepKind,
  changedCellIds: string[] = [],
  needsInput = false,
  operation?: 'read' | 'write',
): void {
  ctx.stepCount += 1;
  if (ctx.stepCount > ctx.maxSteps) {
    throw new CVueError('Trop d’étapes exécutées. La boucle est-elle infinie ?', line ?? 1, 'execution');
  }
  ctx.events.push({ ...snapshot(ctx), line, explanation, kind, changedCellIds, needsInput, operation });
}

function* flush(ctx: Context): Generator<PendingEvent, void> {
  while (ctx.deferred.length > 0) {
    yield ctx.deferred.shift()!;
  }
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
    throw new CVueError(`Le champ « ${slot} » n’existe pas sur ${cell.structName ?? cell.type.kind}.`, line, 'execution');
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
    case 'bigint':
      return Number(value.value);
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
    throw new CVueError(op === '/' ? 'Division par zéro.' : 'Modulo par zéro.', line, 'execution');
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
    case 'bigint':
      return String(value.value);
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

const EMPTY_PROGRAM: Program = {
  structs: {},
  typedefs: {},
  globals: [],
  functions: {},
  includes: [],
  macros: {},
};

export interface WatchValue {
  value?: string;
  error?: string;
}

/** Évalue une expression sur un instantané, sans modifier l’exécution. */
export function evaluateWatch(source: string, snapshot: StepSnapshot): WatchValue {
  try {
    const expr = parseExpressionSource(source);
    const cells = new Map(snapshot.cells.map((cell) => [cell.id, structuredClone(cell)]));
    const ctx: Context = {
      program: EMPTY_PROGRAM,
      cells,
      frames: structuredClone(snapshot.frames),
      output: [],
      warnings: [],
      input: '',
      inputPos: 0,
      inputStarved: false,
      events: [],
      deferred: [],
      cellCounter: 0,
      heapAddress: 0x1000,
      stackAddress: 0x7f00,
      frameCounter: 0,
      stepCount: 0,
      maxSteps: Number.POSITIVE_INFINITY,
    };
    return { value: formatValue(evalExpr(expr, ctx), cells) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Expression invalide.' };
  }
}

function resolveLValue(expr: Expr, ctx: Context): LValue {
  switch (expr.kind) {
    case 'ident': {
      const variable = findVariable(ctx, expr.name);
      if (!variable) throw new CVueError(`Variable « ${expr.name} » inconnue.`, expr.line, 'execution');
      const cell = ctx.cells.get(variable.cellId);
      if (!cell) throw new CVueError(`Cellule introuvable pour « ${expr.name} ».`, expr.line, 'execution');
      return { cellId: variable.cellId, slot: cell.type.kind === 'primitive' || cell.type.kind === 'pointer' ? 'value' : '0', offset: 0 };
    }
    case 'member': {
      const object = evalExpr(expr.object, ctx);
      if (object.kind !== 'pointer' || object.cellId === null) {
        throw new CVueError(`Accès membre « ${expr.name} » sur un pointeur NULL.`, expr.line, 'execution');
      }
      const cell = ctx.cells.get(object.cellId);
      if (!cell || cell.freed) throw new CVueError(`Accès à un bloc libéré ou invalide.`, expr.line, 'execution');
      return { cellId: object.cellId, slot: expr.name, offset: 0 };
    }
    case 'index': {
      const object = evalExpr(expr.object, ctx);
      if (object.kind !== 'pointer' || object.cellId === null) {
        throw new CVueError('Indexation sur un pointeur NULL.', expr.line, 'execution');
      }
      const index = Math.trunc(numeric(evalExpr(expr.index, ctx)));
      return { cellId: object.cellId, slot: String(object.offset + index), offset: object.offset + index };
    }
    case 'unary': {
      if (expr.op !== '*') throw new CVueError('Expression non modifiable.', expr.line, 'execution');
      const pointer = evalExpr(expr.expr, ctx);
      if (pointer.kind !== 'pointer' || pointer.cellId === null) {
        throw new CVueError('Déréférencement d’un pointeur NULL.', expr.line, 'execution');
      }
      const cell = ctx.cells.get(pointer.cellId);
      if (!cell || cell.freed) throw new CVueError('Déréférencement d’un bloc libéré.', expr.line, 'execution');
      const slot = cell.type.kind === 'array' ? String(pointer.offset) : pointer.offset === 0 ? 'value' : String(pointer.offset);
      return { cellId: pointer.cellId, slot, offset: pointer.offset };
    }
    default:
      throw new CVueError('Expression non modifiable.', expr.line, 'execution');
  }
}

function assertWritable(lvalue: LValue, ctx: Context, line: number): void {
  const cell = ctx.cells.get(lvalue.cellId);
  if (cell?.isConst) {
    throw new CVueError(`La variable « ${cell.label ?? 'const'} » est const et ne peut pas être modifiée.`, line, 'execution');
  }
}

function charFromValue(value: RValue, line: number): string {
  if (value.kind === 'char') return value.value;
  if (value.kind === 'string') return value.value[0] ?? '\0';
  if (value.kind === 'number') return String.fromCharCode(Math.trunc(value.value));
  if (value.kind === 'bigint') return String.fromCharCode(Number(value.value & 0xffn));
  throw new CVueError('Un caractère est attendu.', line, 'execution');
}

function isCharArray(type: CType): type is Extract<CType, { kind: 'array' }> {
  return type.kind === 'array' && type.of.kind === 'primitive' && isCharType(type.of.name);
}

function wrapSigned(value: number, bits: number): number {
  const modulus = 2 ** bits;
  const wrapped = ((Math.trunc(value) % modulus) + modulus) % modulus;
  return wrapped >= modulus / 2 ? wrapped - modulus : wrapped;
}

function wrapUnsigned(value: number, bits: number): number {
  const modulus = 2 ** bits;
  return ((Math.trunc(value) % modulus) + modulus) % modulus;
}

function asBigInt(value: RValue): bigint {
  if (value.kind === 'bigint') return value.value;
  if (value.kind === 'number') return BigInt(Math.trunc(value.value));
  return BigInt(Math.trunc(numeric(value)));
}

function wrapBigSigned(value: bigint, bits: number): bigint {
  const modulus = 1n << BigInt(bits);
  const wrapped = ((value % modulus) + modulus) % modulus;
  return wrapped >= (1n << BigInt(bits - 1)) ? wrapped - modulus : wrapped;
}

function wrapBigUnsigned(value: bigint, bits: number): bigint {
  const modulus = 1n << BigInt(bits);
  return ((value % modulus) + modulus) % modulus;
}

function convertValue(value: RValue, type: CType, line: number): RValue {
  if (type.kind === 'pointer') {
    if (value.kind === 'pointer') return value;
    if (value.kind === 'number' && value.value === 0) return { kind: 'pointer', cellId: null, offset: 0 };
    throw new CVueError('Conversion vers un pointeur non prise en charge.', line, 'execution');
  }
  if (type.kind !== 'primitive') {
    throw new CVueError('Seules les conversions vers un type primitif ou un pointeur sont prises en charge.', line, 'execution');
  }
  const name = type.name;
  if (name === 'void') return { kind: 'void' };
  if (isCharType(name)) {
    if (value.kind === 'string') return { kind: 'char', value: value.value[0] ?? '\0' };
    const code = name === 'unsigned char' ? wrapUnsigned(numeric(value), 8) : wrapSigned(numeric(value), 8);
    return { kind: 'char', value: String.fromCharCode(code) };
  }
  const big = asBigInt(value);
  const number = numeric(value);
  if (name === 'float' || name === 'double' || name === 'long double') return { kind: 'number', value: number };
  const bits = PRIMITIVE_SIZES[name] * 8;
  if (name === 'long' || name === 'long long') return { kind: 'bigint', value: wrapBigSigned(big, bits) };
  if (name === 'unsigned long' || name === 'unsigned long long') return { kind: 'bigint', value: wrapBigUnsigned(big, bits) };
  if (name === 'int' || name === 'short' || name === 'signed char') {
    return { kind: 'number', value: Number(wrapBigSigned(big, bits)) };
  }
  if (name === 'char') return { kind: 'number', value: Number(wrapBigSigned(big, bits)) };
  return { kind: 'number', value: Number(wrapBigUnsigned(big, bits)) };
}

function stringFromValue(value: RValue, ctx: Context, line: number): string {
  if (value.kind === 'string') return value.value;
  if (value.kind === 'number') return String(Math.trunc(value.value));
  if (value.kind === 'bigint') return String(value.value);
  if (value.kind === 'char') return value.value;
  if (value.kind === 'pointer' && value.cellId) {
    const cell = ctx.cells.get(value.cellId);
    if (!cell || cell.freed) throw new CVueError('Accès à un bloc libéré ou invalide.', line, 'execution');
    if (isCharArray(cell.type)) {
      let text = '';
      for (let index = Math.max(0, value.offset); index < cell.type.length; index += 1) {
        const slot = cell.slots[String(index)];
        if (!slot) break;
        if (slot.kind === 'char' && slot.value === '\0') break;
        text += charFromValue(slot, line);
      }
      return text;
    }
    if (cell.type.kind === 'primitive' && isCharType(cell.type.name)) {
      const slot = readSlot(cell, 'value', line);
      return slot.kind === 'string' ? slot.value : charFromValue(slot, line);
    }
  }
  throw new CVueError('Une chaîne de caractères est attendue.', line, 'execution');
}

function writeText(target: Expr, text: string, ctx: Context, line: number): RValue {
  const lvalue = resolveLValue(target, ctx);
  assertWritable(lvalue, ctx, line);
  const cell = ctx.cells.get(lvalue.cellId);
  if (!cell) throw new CVueError('Cellule introuvable pour la copie.', line, 'execution');
  const characters = [...text];
  if (isCharArray(cell.type)) {
    for (let index = Math.max(0, lvalue.offset); index < cell.type.length; index += 1) {
      writeSlot(cell, String(index), { kind: 'char', value: characters[index - lvalue.offset] ?? '\0' });
    }
  } else {
    writeSlot(cell, lvalue.slot, { kind: 'string', value: text });
  }
  return { kind: 'number', value: text.length };
}

function lookupConstant(name: string, includes: string[]): RValue | undefined {
  for (const header of includes) {
    const table = HEADER_CONSTANTS[header as SupportedHeader];
    if (table && Object.prototype.hasOwnProperty.call(table, name)) {
      return { kind: 'number', value: table[name] };
    }
  }
  return undefined;
}

function formatArgument(conversion: string, value: RValue, precision: number | undefined, ctx: Context, line: number): string {
  switch (conversion) {
    case 'c':
      return charFromValue(value, line);
    case 's':
      return stringFromValue(value, ctx, line);
    case 'p':
      return formatValue(value, ctx.cells);
    case 'd':
    case 'i':
      return value.kind === 'bigint' ? String(value.value) : String(Math.trunc(numeric(value)));
    case 'u':
      return value.kind === 'bigint'
        ? String(wrapBigUnsigned(value.value, 64))
        : String(Math.trunc(numeric(value)) >>> 0);
    case 'x':
      return value.kind === 'bigint'
        ? (wrapBigUnsigned(value.value, 64)).toString(16)
        : (Math.trunc(numeric(value)) >>> 0).toString(16);
    case 'X':
      return value.kind === 'bigint'
        ? (wrapBigUnsigned(value.value, 64)).toString(16).toUpperCase()
        : (Math.trunc(numeric(value)) >>> 0).toString(16).toUpperCase();
    case 'o':
      return value.kind === 'bigint'
        ? (wrapBigUnsigned(value.value, 64)).toString(8)
        : (Math.trunc(numeric(value)) >>> 0).toString(8);
    case 'f':
    case 'F':
      return numeric(value).toFixed(precision ?? 6);
    case 'e':
    case 'E': {
      const text = numeric(value).toExponential(precision ?? 6);
      return conversion === 'E' ? text.toUpperCase() : text;
    }
    case 'g':
    case 'G': {
      const text = numeric(value).toPrecision(precision ?? 6);
      return conversion === 'G' ? text.toUpperCase() : text;
    }
    default:
      throw new CVueError(`Format « %${conversion} » non pris en charge.`, line, 'execution');
  }
}

function formatPrintf(format: string, values: RValue[], ctx: Context, line: number): string {
  let text = '';
  let argIndex = 1;
  let index = 0;
  while (index < format.length) {
    if (format[index] !== '%') {
      text += format[index];
      index += 1;
      continue;
    }
    if (format[index + 1] === '%') {
      text += '%';
      index += 2;
      continue;
    }
    const start = index;
    index += 1;
    while (format[index] && '#0- +'.includes(format[index])) index += 1;
    while (/\d/.test(format[index] ?? '')) index += 1;
    let precision: number | undefined;
    if (format[index] === '.') {
      index += 1;
      const digitsStart = index;
      while (/\d/.test(format[index] ?? '')) index += 1;
      precision = Number(format.slice(digitsStart, index) || '0');
    }
    if (format.startsWith('hh', index) || format.startsWith('ll', index)) index += 2;
    else if (format[index] && 'hlLzjt'.includes(format[index])) index += 1;
    const conversion = format[index];
    index += 1;
    if (!conversion) {
      text += format.slice(start, index);
      continue;
    }
    const value = values[argIndex++];
    if (!value) {
      text += format.slice(start, index);
      continue;
    }
    text += formatArgument(conversion, value, precision, ctx, line);
  }
  return text;
}

function skipInputSpace(ctx: Context): void {
  while (ctx.inputPos < ctx.input.length && /\s/.test(ctx.input[ctx.inputPos])) ctx.inputPos += 1;
}

function readInputNumber(ctx: Context, pattern: RegExp): string | null {
  skipInputSpace(ctx);
  const match = ctx.input.slice(ctx.inputPos).match(pattern);
  if (!match) return null;
  ctx.inputPos += match[0].length;
  return match[0];
}

function scanfImpl(values: RValue[], _args: Expr[], line: number, ctx: Context): RValue {
  countArgs('scanf', values, 1, line);
  if (values[0].kind !== 'string') throw new CVueError('scanf attend une chaîne de format.', line, 'execution');
  const format = values[0].value;
  let count = 0;
  let fi = 0;
  let ti = 1;
  ctx.inputStarved = false;

  while (fi < format.length && ti <= values.length) {
    const ch = format[fi];
    if (ch !== '%') {
      if (/\s/.test(ch)) {
        skipInputSpace(ctx);
        fi += 1;
        continue;
      }
      if (ctx.input[ctx.inputPos] === ch) {
        ctx.inputPos += 1;
        fi += 1;
        continue;
      }
      ctx.inputStarved = true;
      break;
    }

    let spec = '%';
    fi += 1;
    while (fi < format.length && /[0-9*]/.test(format[fi])) { spec += format[fi]; fi += 1; }
    if (format[fi] === 'l' || format[fi] === 'h' || format[fi] === 'z') {
      spec += format[fi];
      fi += 1;
      if (spec.endsWith('l') && format[fi] === 'l') { spec += format[fi]; fi += 1; }
    }
    if (fi >= format.length) break;
    spec += format[fi];
    fi += 1;
    const conversion = spec.at(-1)!.toLowerCase();
    const suppressed = spec.includes('*');

    let target: RValue | undefined;
    let cell: Cell | undefined;
    let slot = 'value';
    if (!suppressed) {
      target = values[ti++];
      if (!target || target.kind !== 'pointer' || target.cellId === null) {
        throw new CVueError(`scanf : l’argument ${ti} doit être une adresse valide.`, line, 'execution');
      }
      cell = ctx.cells.get(target.cellId);
      if (!cell || cell.freed) throw new CVueError('scanf : la cible est un bloc libéré.', line, 'execution');
      slot = cell.type.kind === 'array' || target.offset > 0 ? String(target.offset) : 'value';
      if (cell.isConst) throw new CVueError('scanf : impossible d’écrire dans une variable const.', line, 'execution');
    }

    if (conversion === 'd' || conversion === 'i' || conversion === 'u') {
      const text = readInputNumber(ctx, /^[+-]?\d+/);
      if (text === null) {
        ctx.inputStarved = true;
        break;
      }
      const value = Number.parseInt(text, 10);
      if (cell && target) writeSlot(cell, slot, { kind: 'number', value });
      count += 1;
    } else if (conversion === 'x' || conversion === 'o') {
      const text = readInputNumber(ctx, conversion === 'x' ? /^[+-]?(?:0[xX])?[0-9a-fA-F]+/ : /^[+-]?[0-7]+/);
      if (text === null) {
        ctx.inputStarved = true;
        break;
      }
      const value = Number.parseInt(text, conversion === 'x' ? 16 : 8);
      if (cell && target) writeSlot(cell, slot, { kind: 'number', value });
      count += 1;
    } else if (conversion === 'f' || conversion === 'e' || conversion === 'g') {
      const text = readInputNumber(ctx, /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/);
      if (text === null) {
        ctx.inputStarved = true;
        break;
      }
      if (cell && target) writeSlot(cell, slot, { kind: 'number', value: Number.parseFloat(text) });
      count += 1;
    } else if (conversion === 'c') {
      if (ctx.inputPos >= ctx.input.length) {
        ctx.inputStarved = true;
        break;
      }
      const value = ctx.input[ctx.inputPos++];
      if (cell && target) writeSlot(cell, slot, { kind: 'char', value });
      count += 1;
    } else if (conversion === 's') {
      skipInputSpace(ctx);
      const match = ctx.input.slice(ctx.inputPos).match(/^\S+/);
      if (!match) {
        ctx.inputStarved = true;
        break;
      }
      const text = match[0];
      ctx.inputPos += text.length;
      if (cell && target && cell.type.kind === 'array') {
        for (let index = 0; index < cell.type.length; index += 1) {
          writeSlot(cell, String(index), { kind: 'char', value: text[index] ?? '\0' });
        }
      } else if (cell && target) {
        writeSlot(cell, slot, { kind: 'string', value: text });
      }
      count += 1;
    } else {
      throw new CVueError(`scanf : conversion « ${spec} » non prise en charge.`, line, 'execution');
    }
  }

  return { kind: 'number', value: count };
}

type LibraryImpl = (values: RValue[], args: Expr[], line: number, ctx: Context) => RValue;

interface LibraryFunction {
  header?: SupportedHeader;
  impl: LibraryImpl;
}

function countArgs(name: string, values: RValue[], expected: number, line: number): void {
  if (values.length < expected) {
    throw new CVueError(`${name} attend ${expected} argument(s).`, line, 'execution');
  }
}

function mathFunction(name: string, operation: (value: number) => number): LibraryImpl {
  return (values, _args, line) => {
    countArgs(name, values, 1, line);
    const result = operation(numeric(values[0]));
    if (!Number.isFinite(result)) throw new CVueError(`${name} donne un résultat invalide.`, line, 'execution');
    return { kind: 'number', value: result };
  };
}

const LIBRARY_FUNCTIONS: Record<string, LibraryFunction> = {
  printf: { impl: (values, _args, line, ctx) => {
    countArgs('printf', values, 1, line);
    if (values[0].kind !== 'string') throw new CVueError('printf attend une chaîne de format.', line, 'execution');
    const text = formatPrintf(values[0].value, values, ctx, line);
    ctx.output.push(text);
    return { kind: 'number', value: text.length };
  } },
  scanf: { header: 'stdio.h', impl: scanfImpl },
  puts: { impl: (values, _args, line, ctx) => {
    countArgs('puts', values, 1, line);
    const text = `${stringFromValue(values[0], ctx, line)}\n`;
    ctx.output.push(text);
    return { kind: 'number', value: text.length };
  } },
  putchar: { impl: (values, _args, line, ctx) => {
    countArgs('putchar', values, 1, line);
    const text = charFromValue(values[0], line);
    ctx.output.push(text);
    return { kind: 'number', value: text.length };
  } },
  malloc: { impl: (values, _args, line, ctx) => {
    countArgs('malloc', values, 1, line);
    if (values[0].kind !== 'sizeof') {
      throw new CVueError('malloc attend sizeof(Type) dans cette version de C-VUE.', line, 'execution');
    }
    const type = values[0].typeHint ?? { kind: 'primitive', name: 'int' as const };
    const cell = allocateCell(ctx, type, 'heap', undefined, line);
    return { kind: 'pointer', cellId: cell.id, offset: 0 };
  } },
  calloc: { impl: (values, _args, line, ctx) => {
    countArgs('calloc', values, 1, line);
    if (values[0].kind !== 'sizeof') {
      throw new CVueError('calloc attend sizeof(Type) dans cette version de C-VUE.', line, 'execution');
    }
    const type = values[0].typeHint ?? { kind: 'primitive', name: 'int' as const };
    const cell = allocateCell(ctx, type, 'heap', undefined, line);
    cell.slots = emptySlots(type, ctx.program, line);
    return { kind: 'pointer', cellId: cell.id, offset: 0 };
  } },
  free: { impl: (values, _args, line, ctx) => {
    countArgs('free', values, 1, line);
    const pointer = values[0];
    if (pointer.kind !== 'pointer') throw new CVueError('free attend un pointeur.', line, 'execution');
    if (pointer.cellId === null) return { kind: 'void' };
    const cell = ctx.cells.get(pointer.cellId);
    if (!cell) throw new CVueError('Pointeur invalide passé à free.', line, 'execution');
    if (cell.freed) ctx.warnings.push(`Double free sur ${cell.address}.`);
    else cell.freed = true;
    return { kind: 'void' };
  } },
  abs: { header: 'stdlib.h', impl: (values, _args, line) => {
    countArgs('abs', values, 1, line);
    return { kind: 'number', value: Math.abs(Math.trunc(numeric(values[0]))) };
  } },
  labs: { header: 'stdlib.h', impl: (values, _args, line) => {
    countArgs('labs', values, 1, line);
    return { kind: 'number', value: Math.abs(Math.trunc(numeric(values[0]))) };
  } },
  strlen: { header: 'string.h', impl: (values, _args, line, ctx) => {
    countArgs('strlen', values, 1, line);
    return { kind: 'number', value: stringFromValue(values[0], ctx, line).length };
  } },
  strcmp: { header: 'string.h', impl: (values, _args, line, ctx) => {
    countArgs('strcmp', values, 2, line);
    const left = stringFromValue(values[0], ctx, line);
    const right = stringFromValue(values[1], ctx, line);
    return { kind: 'number', value: left < right ? -1 : left > right ? 1 : 0 };
  } },
  strcpy: { header: 'string.h', impl: (values, args, line, ctx) => {
    countArgs('strcpy', values, 2, line);
    return writeText(args[0], stringFromValue(values[1], ctx, line), ctx, line);
  } },
  strcat: { header: 'string.h', impl: (values, args, line, ctx) => {
    countArgs('strcat', values, 2, line);
    const combined = stringFromValue(values[0], ctx, line) + stringFromValue(values[1], ctx, line);
    return writeText(args[0], combined, ctx, line);
  } },
  sqrt: { header: 'math.h', impl: mathFunction('sqrt', Math.sqrt) },
  fabs: { header: 'math.h', impl: mathFunction('fabs', Math.abs) },
  floor: { header: 'math.h', impl: mathFunction('floor', Math.floor) },
  ceil: { header: 'math.h', impl: mathFunction('ceil', Math.ceil) },
  round: { header: 'math.h', impl: mathFunction('round', Math.round) },
  log: { header: 'math.h', impl: mathFunction('log', Math.log) },
  exp: { header: 'math.h', impl: mathFunction('exp', Math.exp) },
  pow: { header: 'math.h', impl: (values, _args, line) => {
    countArgs('pow', values, 2, line);
    const result = Math.pow(numeric(values[0]), numeric(values[1]));
    if (!Number.isFinite(result)) throw new CVueError('pow donne un résultat invalide.', line, 'execution');
    return { kind: 'number', value: result };
  } },
  isalpha: { header: 'ctype.h', impl: (values, _args, line, ctx) => {
    countArgs('isalpha', values, 1, line);
    const character = stringFromValue(values[0], ctx, line)[0] ?? '';
    return { kind: 'number', value: /[A-Za-z]/.test(character) ? 1 : 0 };
  } },
  isdigit: { header: 'ctype.h', impl: (values, _args, line, ctx) => {
    countArgs('isdigit', values, 1, line);
    const character = stringFromValue(values[0], ctx, line)[0] ?? '';
    return { kind: 'number', value: /[0-9]/.test(character) ? 1 : 0 };
  } },
  isalnum: { header: 'ctype.h', impl: (values, _args, line, ctx) => {
    countArgs('isalnum', values, 1, line);
    const character = stringFromValue(values[0], ctx, line)[0] ?? '';
    return { kind: 'number', value: /[A-Za-z0-9]/.test(character) ? 1 : 0 };
  } },
  isspace: { header: 'ctype.h', impl: (values, _args, line, ctx) => {
    countArgs('isspace', values, 1, line);
    const character = stringFromValue(values[0], ctx, line)[0] ?? '';
    return { kind: 'number', value: /\s/.test(character) ? 1 : 0 };
  } },
  toupper: { header: 'ctype.h', impl: (values, _args, line, ctx) => {
    countArgs('toupper', values, 1, line);
    const character = stringFromValue(values[0], ctx, line)[0] ?? '';
    return { kind: 'char', value: character.toUpperCase() || '\0' };
  } },
  tolower: { header: 'ctype.h', impl: (values, _args, line, ctx) => {
    countArgs('tolower', values, 1, line);
    const character = stringFromValue(values[0], ctx, line)[0] ?? '';
    return { kind: 'char', value: character.toLowerCase() || '\0' };
  } },
};

function evaluateCall(name: string, args: Expr[], line: number, ctx: Context): RValue {
  const values = args.map((arg) => evalExpr(arg, ctx));

  const fn = ctx.program.functions[name];
  if (fn) {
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
    const nested: PendingEvent[] = [];
    const iterator = execBlock(fn.body, ctx);
    while (true) {
      const result = iterator.next();
      if (result.done) {
        flow = result.value;
        break;
      }
      nested.push(result.value);
    }

    ctx.frames.pop();
    for (const cell of ctx.cells.values()) {
      if (cell.frameId === frame.id) ctx.cells.delete(cell.id);
    }

    // Les étapes du corps sont rejouées après l’appel, avec leur pile d’appels.
    ctx.deferred.push(...nested);

    return flow.type === 'return' ? flow.value : { kind: 'void' };
  }

  const library = LIBRARY_FUNCTIONS[name];
  if (library) {
    if (library.header && !ctx.program.includes.includes(library.header)) {
      throw new CVueError(
        `La fonction « ${name} » nécessite #include <${library.header}>.`,
        line,
        'execution',
      );
    }
    return library.impl(values, args, line, ctx);
  }

  const headers = Object.entries(HEADER_FUNCTIONS)
    .filter(([, functions]) => functions.includes(name))
    .map(([header]) => `<${header}>`)
    .join(' ou ');
  throw new CVueError(
    `Fonction « ${name} » non prise en charge.${headers ? ` Ajoutez ${headers}.` : ''} Vous pouvez aussi la définir dans le fichier.`,
    line,
    'execution',
  );
}

function evalExpr(expr: Expr, ctx: Context): RValue {
  switch (expr.kind) {
    case 'number':
      return expr.bigint !== undefined
        ? { kind: 'bigint', value: expr.bigint }
        : { kind: 'number', value: expr.value };
    case 'char':
      return { kind: 'char', value: expr.value };
    case 'string':
      return { kind: 'string', value: expr.value };
    case 'null':
      return { kind: 'pointer', cellId: null, offset: 0 };
    case 'ident': {
      if (expr.name === 'NULL') return { kind: 'pointer', cellId: null, offset: 0 };
      const variable = findVariable(ctx, expr.name);
      if (!variable) {
        const constant = lookupConstant(expr.name, ctx.program.includes);
        if (constant) return constant;
        throw new CVueError(`Variable « ${expr.name} » inconnue.`, expr.line, 'execution');
      }
      const cell = ctx.cells.get(variable.cellId);
      if (!cell) throw new CVueError(`Cellule introuvable pour « ${expr.name} ».`, expr.line, 'execution');
      if (cell.freed) throw new CVueError(`« ${expr.name} » référence un bloc libéré.`, expr.line, 'execution');
      if (cell.type.kind === 'struct' || cell.type.kind === 'array') {
        return { kind: 'pointer', cellId: cell.id, offset: 0 };
      }
      return readSlot(cell, 'value', expr.line);
    }
    case 'sizeof': {
      const type = expr.type ?? inferExprType(expr.expr!, ctx);
      return { kind: 'sizeof', bytes: typeSize(type, ctx.program, expr.line), typeHint: type };
    }
    case 'cast':
      return convertValue(evalExpr(expr.expr, ctx), expr.type, expr.line);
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
          throw new CVueError('Déréférencement d’un pointeur NULL.', expr.line, 'execution');
        }
        const cell = ctx.cells.get(pointer.cellId);
        if (!cell || cell.freed) throw new CVueError('Déréférencement d’un bloc libéré.', expr.line, 'execution');
        const slot = cell.type.kind === 'array' ? String(pointer.offset) : pointer.offset === 0 ? 'value' : String(pointer.offset);
        return readSlot(cell, slot, expr.line);
      }
      const value = evalExpr(expr.expr, ctx);
      if (expr.op === '!') return { kind: 'number', value: truthy(value) ? 0 : 1 };
      if (expr.op === '~') return { kind: 'number', value: ~(numeric(value) | 0) };
      if (value.kind === 'bigint') {
        return { kind: 'bigint', value: expr.op === '-' ? -value.value : value.value };
      }
      return { kind: 'number', value: expr.op === '-' ? -numeric(value) : numeric(value) };
    }
    case 'conditional':
      return truthy(evalExpr(expr.cond, ctx))
        ? evalExpr(expr.then, ctx)
        : evalExpr(expr.otherwise, ctx);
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
      const useBig = left.kind === 'bigint' || right.kind === 'bigint';
      const bigA = asBigInt(left);
      const bigB = asBigInt(right);
      const bigResult = (value: bigint): RValue => ({ kind: 'bigint', value });
      const numberResult = (value: number): RValue => ({ kind: 'number', value });
      switch (expr.op) {
        case '+': return useBig ? bigResult(bigA + bigB) : numberResult(a + b);
        case '-': return useBig ? bigResult(bigA - bigB) : numberResult(a - b);
        case '*': return useBig ? bigResult(bigA * bigB) : numberResult(a * b);
        case '/':
          if (useBig) {
            if (bigB === 0n) throw new CVueError('Division par zéro.', expr.line, 'execution');
            return bigResult(bigA / bigB);
          }
          return numberResult(divideNumbers(a, b, '/', expr.line));
        case '%':
          if (useBig) {
            if (bigB === 0n) throw new CVueError('Modulo par zéro.', expr.line, 'execution');
            return bigResult(bigA % bigB);
          }
          return numberResult(divideNumbers(a, b, '%', expr.line));
        case '==': return numberResult(equalValues(left, right) ? 1 : 0);
        case '!=': return numberResult(equalValues(left, right) ? 0 : 1);
        case '<': return numberResult(useBig ? (bigA < bigB ? 1 : 0) : (a < b ? 1 : 0));
        case '>': return numberResult(useBig ? (bigA > bigB ? 1 : 0) : (a > b ? 1 : 0));
        case '<=': return numberResult(useBig ? (bigA <= bigB ? 1 : 0) : (a <= b ? 1 : 0));
        case '>=': return numberResult(useBig ? (bigA >= bigB ? 1 : 0) : (a >= b ? 1 : 0));
        case '&': return numberResult((a | 0) & (b | 0));
        case '|': return numberResult((a | 0) | (b | 0));
        case '^': return numberResult((a | 0) ^ (b | 0));
        case '<<': return numberResult((a | 0) << (b & 31));
        case '>>': return numberResult((a | 0) >> (b & 31));
        default: throw new CVueError(`Opérateur « ${expr.op} » non pris en charge.`, expr.line, 'execution');
      }
    }
    case 'assign': {
      const lvalue = resolveLValue(expr.left, ctx);
      assertWritable(lvalue, ctx, expr.line);
      const cell = ctx.cells.get(lvalue.cellId)!;
      const previous = readSlot(cell, lvalue.slot, expr.line);
      const right = evalExpr(expr.right, ctx);
      let value = right;
      if (expr.op !== '=') {
        const binaryOp = expr.op.slice(0, -1);
        if (previous.kind === 'bigint' || right.kind === 'bigint') {
          const a = asBigInt(previous);
          const b = asBigInt(right);
          if ((binaryOp === '/' || binaryOp === '%') && b === 0n) {
            throw new CVueError(binaryOp === '/' ? 'Division par zéro.' : 'Modulo par zéro.', expr.line, 'execution');
          }
          const result = binaryOp === '+'
            ? a + b
            : binaryOp === '-'
              ? a - b
              : binaryOp === '*'
                ? a * b
                : binaryOp === '/'
                  ? a / b
                  : a % b;
          value = { kind: 'bigint', value: result };
        } else {
          const a = numeric(previous);
          const b = numeric(right);
          const result = binaryOp === '+'
            ? a + b
            : binaryOp === '-'
              ? a - b
              : binaryOp === '*'
                ? a * b
                : binaryOp === '/'
                  ? divideNumbers(a, b, '/', expr.line)
                  : binaryOp === '%'
                    ? divideNumbers(a, b, '%', expr.line)
                    : binaryOp === '&'
                      ? ((a | 0) & (b | 0))
                      : binaryOp === '|'
                        ? ((a | 0) | (b | 0))
                        : binaryOp === '^'
                          ? ((a | 0) ^ (b | 0))
                          : binaryOp === '<<'
                            ? ((a | 0) << (b & 31))
                            : ((a | 0) >> (b & 31));
          value = { kind: 'number', value: result };
        }
      }
      writeSlot(cell, lvalue.slot, value);
      return value;
    }
    case 'member': {
      const object = evalExpr(expr.object, ctx);
      if (object.kind !== 'pointer' || object.cellId === null) {
        throw new CVueError(`Accès à « ${expr.name} » sur un pointeur NULL.`, expr.line, 'execution');
      }
      const cell = ctx.cells.get(object.cellId);
      if (!cell || cell.freed) throw new CVueError('Accès à un bloc libéré.', expr.line, 'execution');
      if (!(expr.name in cell.slots)) {
        throw new CVueError(`Le membre « ${expr.name} » n’existe pas dans ${cell.structName ?? 'cette structure'}.`, expr.line, 'execution');
      }
      return readSlot(cell, expr.name, expr.line);
    }
    case 'index': {
      const object = evalExpr(expr.object, ctx);
      if (object.kind !== 'pointer' || object.cellId === null) {
        throw new CVueError('Indexation sur un pointeur NULL.', expr.line, 'execution');
      }
      const index = Math.trunc(numeric(evalExpr(expr.index, ctx)));
      const cell = ctx.cells.get(object.cellId);
      if (!cell || cell.freed) throw new CVueError('Accès à un bloc libéré.', expr.line, 'execution');
      return readSlot(cell, String(object.offset + index), expr.line);
    }
    case 'postfix': {
      const lvalue = resolveLValue(expr.expr, ctx);
      assertWritable(lvalue, ctx, expr.line);
      const cell = ctx.cells.get(lvalue.cellId)!;
      const old = readSlot(cell, lvalue.slot, expr.line);
      if (old.kind === 'bigint') {
        const next = expr.op === '++' ? old.value + 1n : old.value - 1n;
        writeSlot(cell, lvalue.slot, { kind: 'bigint', value: next });
        return { kind: 'bigint', value: old.value };
      }
      const previous = numeric(old);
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
  if (a.kind === 'bigint' || b.kind === 'bigint') {
    const av = a.kind === 'bigint' ? a.value : BigInt(Math.trunc(numeric(a)));
    const bv = b.kind === 'bigint' ? b.value : BigInt(Math.trunc(numeric(b)));
    return av === bv;
  }
  return numeric(a) === numeric(b);
}

function inferExprType(expr: Expr, ctx: Context): CType {
  if (expr.kind === 'cast') return expr.type;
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
    case 'cast': return `(${typeName(expr.type)})${exprText(expr.expr)}`;
    case 'conditional': return `${exprText(expr.cond)} ? ${exprText(expr.then)} : ${exprText(expr.otherwise)}`;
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
    return `Création de ${stmt.isConst ? 'const ' : ''}${name} = ${formatValue(value, ctx.cells)}.`;
  }
  return `Création de ${stmt.isConst ? 'const ' : ''}${name} (${typeName(stmt.type)}), non initialisé.`;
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
      let initStarved = false;
      let initOperation: 'read' | 'write' | undefined;
      if (stmt.init) {
        const value = evalExpr(stmt.init, ctx);
        initValue = value;
        initStarved = stmt.init.kind === 'call' && stmt.init.name === 'scanf' && ctx.inputStarved;
        if (stmt.init.kind === 'call' && LIBRARY_FUNCTIONS[stmt.init.name]) {
          initOperation = stmt.init.name === 'scanf' ? 'read' : 'write';
        }
        if (value.kind === 'list') {
          value.items.forEach((item, index) => writeSlot(cell, String(index), item));
        } else if (value.kind === 'string' && isCharArray(cell.type)) {
          const characters = [...value.value];
          for (let index = 0; index < cell.type.length; index += 1) {
            writeSlot(cell, String(index), { kind: 'char', value: characters[index] ?? '\0' });
          }
        } else {
          writeSlot(cell, cell.type.kind === 'array' ? '0' : 'value', value);
        }
      }

      if (stmt.isConst) cell.isConst = true;
      currentFrame(ctx).vars[stmt.name] = { name: stmt.name, cellId: cell.id, type: cell.type };
      const explanation = describeDecl(stmt, ctx, cell, initValue);
      emit(
        ctx,
        stmt.line,
        explanation,
        cell.type.kind === 'pointer' && stmt.init?.kind === 'call' ? 'alloc' : 'decl',
        [cell.id],
        initStarved,
        initOperation,
      );
      yield* flush(ctx);
      return { type: 'normal' };
    }

    case 'exprStmt': {
      const expr = stmt.expr;
      const before = ctx.output.length;
      const value = evalExpr(expr, ctx);
      const needsInput = expr.kind === 'call' && expr.name === 'scanf' && ctx.inputStarved;
      let explanation: string;
      let kind: StepKind = 'assign';
      let operation: 'read' | 'write' | undefined;
      if (expr.kind === 'call' && (expr.name === 'malloc' || expr.name === 'calloc')) {
        kind = 'alloc';
        explanation = `Allocation d’un bloc sur le tas (${formatValue(value, ctx.cells)}).`;
      } else if (expr.kind === 'call' && expr.name === 'free') {
        kind = 'free';
        explanation = 'Bloc libéré sur le tas.';
      } else if (
        expr.kind === 'call' &&
        (expr.name === 'printf' || expr.name === 'puts' || expr.name === 'putchar') &&
        ctx.output.length > before
      ) {
        kind = 'call';
        operation = 'write';
        explanation = `Affichage : « ${ctx.output[ctx.output.length - 1].replace(/\n/g, '\\n')} ».`;
      } else if (expr.kind === 'call' && LIBRARY_FUNCTIONS[expr.name]) {
        kind = 'call';
        operation = expr.name === 'scanf' ? 'read' : 'write';
        explanation = `Appel de ${exprText(expr)} : ${formatValue(value, ctx.cells)}.`;
      } else if (expr.kind === 'assign') {
        explanation = describeAssignment(expr, ctx, value);
      } else {
        explanation = `Évaluation de ${exprText(expr)}.`;
      }
      emit(ctx, stmt.line, explanation, kind, [], needsInput, operation);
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
          throw new CVueError('Boucle while trop longue, exécution arrêtée.', stmt.line, 'execution');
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
          throw new CVueError('Boucle for trop longue, exécution arrêtée.', stmt.line, 'execution');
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

    case 'doWhile': {
      let iterations = 0;
      while (true) {
        if (iterations++ > MAX_LOOP_ITERATIONS) {
          throw new CVueError('Boucle do…while trop longue, exécution arrêtée.', stmt.line, 'execution');
        }
        const flow = yield* execStmt(stmt.body, ctx);
        if (flow.type === 'return') return flow;
        if (flow.type === 'break') break;
        const condition = truthy(evalExpr(stmt.cond, ctx));
        emit(ctx, stmt.line, `Boucle do…while : ${exprText(stmt.cond)} est ${condition ? 'vraie' : 'fausse'}.`, 'branch');
        yield* flush(ctx);
        if (!condition) break;
      }
      return { type: 'normal' };
    }

    case 'switch': {
      const subject = evalExpr(stmt.value, ctx);
      emit(ctx, stmt.line, `Switch sur ${exprText(stmt.value)}.`, 'branch');
      yield* flush(ctx);
      let startIndex = -1;
      for (let index = 0; index < stmt.cases.length; index += 1) {
        const item = stmt.cases[index];
        if (item.value && equalValues(subject, evalExpr(item.value, ctx))) {
          startIndex = index;
          break;
        }
      }
      if (startIndex === -1) {
        startIndex = stmt.cases.findIndex((item) => item.value === undefined);
      }
      if (startIndex === -1) return { type: 'normal' };
      for (let index = startIndex; index < stmt.cases.length; index += 1) {
        for (const inner of stmt.cases[index].statements) {
          const flow = yield* execStmt(inner, ctx);
          if (flow.type === 'return') return flow;
          if (flow.type === 'break') return { type: 'normal' };
          if (flow.type === 'continue') return flow;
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

export function runProgram(source: string, input = '', files: Record<string, string> = {}): RunResult {
  let program: Program;
  try {
    program = parse(source, files);
  } catch (error) {
    if (!(error instanceof CVueError)) throw error;
    const failure: StepSnapshot = {
      index: 0,
      line: error.line,
      explanation: `Erreur : ${error.message}`,
      kind: 'error',
      cells: [],
      frames: [],
      activeFrameId: null,
      variables: [],
      output: [],
      warnings: [error.message],
      changedCellIds: [],
    };
    return { steps: [failure], error: { line: error.line, message: error.message } };
  }

  const ctx: Context = {
    program,
    cells: new Map(),
    frames: [],
    output: [],
    warnings: [],
    input,
    inputPos: 0,
    inputStarved: false,
    events: [],
    deferred: [],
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
    if (error instanceof CVueError) {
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
