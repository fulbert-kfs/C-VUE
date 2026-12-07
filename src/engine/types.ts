export type PrimitiveName =
  | 'void'
  | 'char' | 'signed char' | 'unsigned char'
  | 'short' | 'unsigned short'
  | 'int' | 'unsigned int'
  | 'long' | 'unsigned long'
  | 'long long' | 'unsigned long long'
  | 'float' | 'double' | 'long double';

export type CType =
  | { kind: 'primitive'; name: PrimitiveName }
  | { kind: 'pointer'; to: CType }
  | { kind: 'struct'; name: string }
  | { kind: 'array'; of: CType; length: number };

export interface FieldDef {
  name: string;
  type: CType;
}

export interface StructDef {
  name: string;
  fields: FieldDef[];
}

export interface ParamDef {
  name: string;
  type: CType;
}

export interface Program {
  structs: Record<string, StructDef>;
  typedefs: Record<string, CType>;
  globals: Stmt[];
  functions: Record<string, FunctionDef>;
  includes: string[];
  macros: Record<string, string>;
}

export interface FunctionDef {
  name: string;
  returnType: CType;
  params: ParamDef[];
  body: BlockStmt;
  line: number;
}

export type Stmt =
  | DeclStmt
  | ExprStmt
  | BlockStmt
  | IfStmt
  | WhileStmt
  | DoWhileStmt
  | ForStmt
  | SwitchStmt
  | ReturnStmt
  | BranchStmt
  | EmptyStmt;

export interface DeclStmt {
  kind: 'decl';
  type: CType;
  name: string;
  init?: Expr;
  arraySize?: Expr;
  isConst?: boolean;
  line: number;
}

export interface ExprStmt {
  kind: 'exprStmt';
  expr: Expr;
  line: number;
}

export interface BlockStmt {
  kind: 'block';
  statements: Stmt[];
  line: number;
}

export interface IfStmt {
  kind: 'if';
  cond: Expr;
  then: Stmt;
  otherwise?: Stmt;
  line: number;
}

export interface WhileStmt {
  kind: 'while';
  cond: Expr;
  body: Stmt;
  line: number;
}

export interface ForStmt {
  kind: 'for';
  init?: Stmt;
  cond?: Expr;
  update?: Expr;
  body: Stmt;
  line: number;
}

export interface DoWhileStmt {
  kind: 'doWhile';
  cond: Expr;
  body: Stmt;
  line: number;
}

export interface SwitchCase {
  value?: Expr;
  statements: Stmt[];
  line: number;
}

export interface SwitchStmt {
  kind: 'switch';
  value: Expr;
  cases: SwitchCase[];
  line: number;
}

export interface ReturnStmt {
  kind: 'return';
  expr?: Expr;
  line: number;
}

export interface BranchStmt {
  kind: 'break' | 'continue';
  line: number;
}

export interface EmptyStmt {
  kind: 'empty';
  line: number;
}

export type Expr =
  | NumberExpr
  | StringExpr
  | IdentExpr
  | NullExpr
  | SizeofExpr
  | UnaryExpr
  | BinaryExpr
  | AssignExpr
  | MemberExpr
  | IndexExpr
  | CallExpr
  | PostfixExpr
  | CastExpr
  | InitListExpr
  | CharExpr
  | ConditionalExpr;

export interface NumberExpr {
  kind: 'number';
  value: number;
  bigint?: bigint;
  line: number;
}

export interface CharExpr {
  kind: 'char';
  value: string;
  line: number;
}

export interface StringExpr {
  kind: 'string';
  value: string;
  line: number;
}

export interface IdentExpr {
  kind: 'ident';
  name: string;
  line: number;
}

export interface NullExpr {
  kind: 'null';
  line: number;
}

export interface SizeofExpr {
  kind: 'sizeof';
  type?: CType;
  expr?: Expr;
  line: number;
}

export interface UnaryExpr {
  kind: 'unary';
  op: '&' | '*' | '!' | '-' | '+' | '~';
  expr: Expr;
  line: number;
}

export interface ConditionalExpr {
  kind: 'conditional';
  cond: Expr;
  then: Expr;
  otherwise: Expr;
  line: number;
}

export interface BinaryExpr {
  kind: 'binary';
  op: string;
  left: Expr;
  right: Expr;
  line: number;
}

export interface AssignExpr {
  kind: 'assign';
  op: '=' | '+=' | '-=' | '*=' | '/=' | '%=' | '&=' | '|=' | '^=' | '<<=' | '>>=';
  left: Expr;
  right: Expr;
  line: number;
}

export interface MemberExpr {
  kind: 'member';
  object: Expr;
  name: string;
  arrow: boolean;
  line: number;
}

export interface IndexExpr {
  kind: 'index';
  object: Expr;
  index: Expr;
  line: number;
}

export interface CallExpr {
  kind: 'call';
  name: string;
  args: Expr[];
  line: number;
}

export interface PostfixExpr {
  kind: 'postfix';
  op: '++' | '--';
  expr: Expr;
  line: number;
}

export interface CastExpr {
  kind: 'cast';
  type: CType;
  expr: Expr;
  line: number;
}

export interface InitListExpr {
  kind: 'initList';
  items: Expr[];
  line: number;
}

export interface ParseError {
  line: number;
  message: string;
  phase: 'lexe' | 'analyse';
}

export interface Token {
  type: 'keyword' | 'ident' | 'number' | 'string' | 'char' | 'punct' | 'eof';
  value: string;
  line: number;
  pos: number;
  suffix?: string;
}
