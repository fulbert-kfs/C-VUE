import { CScopeError, tokenize } from './lexer';
import type {
  BlockStmt,
  CType,
  Expr,
  FieldDef,
  FunctionDef,
  ParamDef,
  Program,
  Stmt,
  StructDef,
  Token,
} from './types';

const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=']);
const BINARY_PREC: Record<string, number> = {
  '||': 2,
  '&&': 3,
  '==': 4,
  '!=': 4,
  '<': 5,
  '>': 5,
  '<=': 5,
  '>=': 5,
  '+': 6,
  '-': 6,
  '*': 7,
  '/': 7,
  '%': 7,
};

class Parser {
  private index = 0;
  private structs: Record<string, StructDef> = {};
  private typedefs: Record<string, CType> = {};
  private functions: Record<string, FunctionDef> = {};

  constructor(private tokens: Token[]) {}

  private get current(): Token {
    return this.tokens[this.index];
  }

  private get previous(): Token {
    return this.tokens[this.index - 1] ?? this.tokens[0];
  }

  private at(value: string): boolean {
    return this.current.value === value;
  }

  private take(value: string): boolean {
    if (this.at(value)) {
      this.index += 1;
      return true;
    }
    return false;
  }

  private expect(value: string): Token {
    if (!this.at(value)) {
      throw new CScopeError(`Attendu « ${value} », trouvé « ${this.current.value} ».`, this.current.line);
    }
    return this.tokens[this.index++];
  }

  private expectIdent(): Token {
    if (this.current.type !== 'ident') {
      throw new CScopeError(`Attendu un identifiant, trouvé « ${this.current.value} ».`, this.current.line);
    }
    return this.tokens[this.index++];
  }

  private isTypeStart(): boolean {
    const t = this.current;
    if (t.type !== 'keyword' && t.type !== 'ident') return false;
    return (
      ['int', 'char', 'float', 'double', 'void', 'struct', 'const'].includes(t.value) ||
      Object.prototype.hasOwnProperty.call(this.typedefs, t.value)
    );
  }

  private parseType(): CType {
    this.take('const');
    let base: CType;
    if (this.take('struct')) {
      const name = this.expectIdent().value;
      base = { kind: 'struct', name };
    } else if (['int', 'char', 'float', 'double', 'void'].includes(this.current.value)) {
      base = { kind: 'primitive', name: this.tokens[this.index++].value as 'int' | 'char' | 'float' | 'double' | 'void' };
    } else if (Object.prototype.hasOwnProperty.call(this.typedefs, this.current.value)) {
      base = structuredClone(this.typedefs[this.tokens[this.index++].value]);
    } else {
      throw new CScopeError(`Type inconnu « ${this.current.value} ».`, this.current.line);
    }
    while (this.take('*')) {
      base = { kind: 'pointer', to: base };
    }
    return base;
  }

  private parseStructDefinition(name?: string): StructDef {
    this.expect('struct');
    const structName = name ?? this.expectIdent().value;
    this.expect('{');
    const fields: FieldDef[] = [];
    while (!this.at('}') && this.current.type !== 'eof') {
      const type = this.parseType();
      const fieldName = this.expectIdent().value;
      if (this.take('[')) {
        const sizeToken = this.expectNumber();
        this.expect(']');
        fields.push({ name: fieldName, type: { kind: 'array', of: type, length: Number(sizeToken.value) } });
      } else {
        fields.push({ name: fieldName, type });
      }
      this.expect(';');
    }
    this.expect('}');
    const def = { name: structName, fields };
    this.structs[structName] = def;
    return def;
  }

  private expectNumber(): Token {
    if (this.current.type !== 'number') {
      throw new CScopeError(`Attendu une taille numérique, trouvé « ${this.current.value} ».`, this.current.line);
    }
    return this.tokens[this.index++];
  }

  parseProgram(): Program {
    const globals: Stmt[] = [];

    while (this.current.type !== 'eof') {
      if (this.take('typedef')) {
        if (this.at('struct')) {
          const def = this.parseStructDefinition();
          if (this.current.type === 'ident') {
            const alias = this.expectIdent().value;
            this.typedefs[alias] = { kind: 'struct', name: def.name };
          }
        } else {
          const type = this.parseType();
          const alias = this.expectIdent().value;
          this.typedefs[alias] = type;
        }
        this.expect(';');
        continue;
      }

      if (this.at('struct') && this.tokens[this.index + 1]?.type === 'ident' && this.tokens[this.index + 2]?.value === '{') {
        const def = this.parseStructDefinition();
        this.typedefs[def.name] = { kind: 'struct', name: def.name };
        this.expect(';');
        continue;
      }

      const type = this.parseType();
      const name = this.expectIdent().value;

      if (this.at('(')) {
        const fn = this.parseFunctionRest(name, type);
        this.functions[name] = fn;
        continue;
      }

      globals.push(this.parseDeclarationRest(name, type));
    }

    return { structs: this.structs, typedefs: this.typedefs, globals, functions: this.functions };
  }

  private parseFunctionRest(name: string, returnType: CType): FunctionDef {
    const line = this.previous.line;
    this.expect('(');
    const params: ParamDef[] = [];
    if (!this.at(')')) {
      if (this.at('void') && this.tokens[this.index + 1]?.value === ')') {
        this.index += 1;
      } else {
        do {
          const type = this.parseType();
          const paramName = this.expectIdent().value;
          params.push({ name: paramName, type });
        } while (this.take(','));
      }
    }
    this.expect(')');
    const body = this.parseBlock();
    return { name, returnType, params, body, line };
  }

  private parseDeclarationRest(name: string, type: CType): Stmt {
    const line = this.previous.line;
    let arraySize: Expr | undefined;
    if (this.take('[')) {
      arraySize = this.parseExpression(0);
      this.expect(']');
    }
    let init: Expr | undefined;
    if (this.take('=')) init = this.parseExpression(1);
    this.expect(';');
    return { kind: 'decl', type, name, init, arraySize, line };
  }

  private parseBlock(): BlockStmt {
    const line = this.expect('{').line;
    const statements: Stmt[] = [];
    while (!this.at('}') && this.current.type !== 'eof') {
      statements.push(this.parseStatement());
    }
    this.expect('}');
    return { kind: 'block', statements, line };
  }

  private parseStatement(): Stmt {
    const line = this.current.line;
    if (this.at('{')) return this.parseBlock();
    if (this.take(';')) return { kind: 'empty', line };

    if (this.at('if')) {
      this.index += 1;
      this.expect('(');
      const cond = this.parseExpression(0);
      this.expect(')');
      const then = this.parseStatement();
      const otherwise = this.take('else') ? this.parseStatement() : undefined;
      return { kind: 'if', cond, then, otherwise, line };
    }

    if (this.at('while')) {
      this.index += 1;
      this.expect('(');
      const cond = this.parseExpression(0);
      this.expect(')');
      const body = this.parseStatement();
      return { kind: 'while', cond, body, line };
    }

    if (this.at('for')) {
      this.index += 1;
      this.expect('(');
      let init: Stmt | undefined;
      if (!this.at(';')) {
        if (this.isTypeStart()) {
          const type = this.parseType();
          const name = this.expectIdent().value;
          init = this.parseDeclarationRest(name, type);
        } else {
          init = { kind: 'exprStmt', expr: this.parseExpression(0), line: this.current.line };
          this.expect(';');
        }
      } else {
        this.expect(';');
      }
      const cond = this.at(';') ? undefined : this.parseExpression(0);
      this.expect(';');
      const update = this.at(')') ? undefined : this.parseExpression(0);
      this.expect(')');
      const body = this.parseStatement();
      return { kind: 'for', init, cond, update, body, line };
    }

    if (this.take('return')) {
      const expr = this.at(';') ? undefined : this.parseExpression(0);
      this.expect(';');
      return { kind: 'return', expr, line };
    }

    if (this.take('break')) {
      this.expect(';');
      return { kind: 'break', line };
    }

    if (this.take('continue')) {
      this.expect(';');
      return { kind: 'continue', line };
    }

    if (this.isTypeStart()) {
      const type = this.parseType();
      const name = this.expectIdent().value;
      return this.parseDeclarationRest(name, type);
    }

    const expr = this.parseExpression(0);
    this.expect(';');
    return { kind: 'exprStmt', expr, line };
  }

  private parseExpression(minPrec: number): Expr {
    let left = this.parsePrefix();
    while (true) {
      const value = this.current.value;

      if (ASSIGN_OPS.has(value)) {
        const prec = 1;
        if (prec < minPrec) break;
        const op = this.tokens[this.index++].value as '=' | '+=' | '-=' | '*=' | '/=' | '%=';
        const right = this.parseExpression(prec);
        left = { kind: 'assign', op, left, right, line: this.tokens[this.index - 1].line };
        continue;
      }

      const prec = BINARY_PREC[value];
      if (prec !== undefined && prec >= minPrec) {
        const op = this.tokens[this.index++].value;
        const right = this.parseExpression(prec + 1);
        left = { kind: 'binary', op, left, right, line: this.previous.line };
        continue;
      }

      if (this.at('.') || this.at('->')) {
        const arrow = this.take('->');
        if (!arrow) this.expect('.');
        const name = this.expectIdent().value;
        left = { kind: 'member', object: left, name, arrow, line: this.previous.line };
        continue;
      }

      if (this.take('[')) {
        const index = this.parseExpression(0);
        this.expect(']');
        left = { kind: 'index', object: left, index, line: this.previous.line };
        continue;
      }

      if (this.at('++') || this.at('--')) {
        const op = this.tokens[this.index++].value as '++' | '--';
        left = { kind: 'postfix', op, expr: left, line: this.previous.line };
        continue;
      }

      break;
    }
    return left;
  }

  private parsePrefix(): Expr {
    const token = this.current;
    const line = token.line;

    if (token.type === 'number') {
      this.index += 1;
      return { kind: 'number', value: Number(token.value), line };
    }
    if (token.type === 'char') {
      this.index += 1;
      return { kind: 'char', value: token.value, line };
    }
    if (token.type === 'string') {
      this.index += 1;
      return { kind: 'string', value: token.value, line };
    }
    if (this.take('NULL')) return { kind: 'null', line };
    if (this.take('{')) {
      const items: Expr[] = [];
      while (!this.at('}') && this.current.type !== 'eof') {
        items.push(this.parseExpression(0));
        if (!this.take(',')) break;
      }
      this.expect('}');
      return { kind: 'initList', items, line };
    }
    if (this.take('(')) {
      const expr = this.parseExpression(0);
      this.expect(')');
      return expr;
    }
    if (this.at('sizeof')) {
      this.index += 1;
      if (this.take('(')) {
        if (this.isTypeStart()) {
          const type = this.parseType();
          this.expect(')');
          return { kind: 'sizeof', type, line };
        }
        const expr = this.parseExpression(0);
        this.expect(')');
        return { kind: 'sizeof', expr, line };
      }
      const expr = this.parsePrefix();
      return { kind: 'sizeof', expr, line };
    }
    if (['&', '*', '!', '-', '+'].includes(token.value)) {
      this.index += 1;
      const expr = this.parseExpression(8);
      return { kind: 'unary', op: token.value as '&' | '*' | '!' | '-' | '+', expr, line };
    }
    if (token.type === 'ident') {
      this.index += 1;
      if (this.take('(')) {
        const args: Expr[] = [];
        while (!this.at(')') && this.current.type !== 'eof') {
          args.push(this.parseExpression(0));
          if (!this.take(',')) break;
        }
        this.expect(')');
        return { kind: 'call', name: token.value, args, line };
      }
      return { kind: 'ident', name: token.value, line };
    }

    throw new CScopeError(`Expression inattendue : « ${token.value} ».`, line);
  }
}

export function parse(source: string): Program {
  const tokens = tokenize(source);
  if (tokens.length <= 1) throw new CScopeError('Le fichier est vide.', 1, 'analyse');
  return new Parser(tokens).parseProgram();
}
