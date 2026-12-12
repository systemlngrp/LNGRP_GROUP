// Small AppSheet-style expression engine for Admin-edited NPD APP formulas (owner, 12-Dec-2026).
// Supports: numbers, "text", [Field], + - * /, = <> < > <= >=, AND/OR/NOT, IF, IFS, IN(x, {a, b}),
// SWITCH, FLOOR, CEILING, ROUND(x[, d]), MAX, MIN, ABS, ISBLANK, ISNOTBLANK, TRUE, FALSE.
type Tok = { t: "num" | "str" | "field" | "id" | "op" | "("  | ")" | "," | "{" | "}"; v: string };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) { let j = i; while (j < src.length && /[0-9.]/.test(src[j])) j++; out.push({ t: "num", v: src.slice(i, j) }); i = j; continue; }
    if (c === '"') { let j = i + 1; while (j < src.length && src[j] !== '"') j++; if (j >= src.length) throw new Error("Missing closing quote"); out.push({ t: "str", v: src.slice(i + 1, j) }); i = j + 1; continue; }
    if (c === "[") { const j = src.indexOf("]", i); if (j < 0) throw new Error("Missing ]"); out.push({ t: "field", v: src.slice(i + 1, j).trim() }); i = j + 1; continue; }
    if (/[A-Za-z_]/.test(c)) { let j = i; while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++; out.push({ t: "id", v: src.slice(i, j).toUpperCase() }); i = j; continue; }
    const two = src.slice(i, i + 2);
    if (["<>", "<=", ">=", "!="].includes(two)) { out.push({ t: "op", v: two === "!=" ? "<>" : two }); i += 2; continue; }
    if ("+-*/=<>".includes(c)) { out.push({ t: "op", v: c }); i++; continue; }
    if ("(){},".includes(c)) { out.push({ t: c as any, v: c }); i++; continue; }
    throw new Error(`Unexpected "${c}"`);
  }
  return out;
}

export type Node =
  | { k: "lit"; v: unknown } | { k: "field"; name: string } | { k: "list"; items: Node[] }
  | { k: "bin"; op: string; a: Node; b: Node } | { k: "neg"; a: Node } | { k: "call"; fn: string; args: Node[] };

const FUNCS = new Set(["IF", "IFS", "AND", "OR", "NOT", "IN", "SWITCH", "FLOOR", "CEILING", "ROUND", "MAX", "MIN", "ABS", "ISBLANK", "ISNOTBLANK", "LIST"]);

export function parseExpr(src: string): Node {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const eat = (t?: string) => { const tok = toks[p]; if (!tok || (t && tok.t !== t && tok.v !== t)) throw new Error(`Expected ${t || "more"}${tok ? ` near "${tok.v}"` : " at the end"}`); p++; return tok; };
  const cmp = (): Node => {
    let a = add();
    while (peek()?.t === "op" && ["=", "<>", "<", ">", "<=", ">="].includes(peek().v)) { const op = eat().v; a = { k: "bin", op, a, b: add() }; }
    return a;
  };
  const add = (): Node => {
    let a = mul();
    while (peek()?.t === "op" && ["+", "-"].includes(peek().v)) { const op = eat().v; a = { k: "bin", op, a, b: mul() }; }
    return a;
  };
  const mul = (): Node => {
    let a = unary();
    while (peek()?.t === "op" && ["*", "/"].includes(peek().v)) { const op = eat().v; a = { k: "bin", op, a, b: unary() }; }
    return a;
  };
  const unary = (): Node => (peek()?.t === "op" && peek().v === "-" ? (eat(), { k: "neg", a: unary() }) : atom());
  const atom = (): Node => {
    const tok = peek();
    if (!tok) throw new Error("Formula ends too early");
    if (tok.t === "num") { eat(); return { k: "lit", v: Number(tok.v) }; }
    if (tok.t === "str") { eat(); return { k: "lit", v: tok.v }; }
    if (tok.t === "field") { eat(); return { k: "field", name: tok.v }; }
    if (tok.t === "(") { eat("("); const e = cmp(); eat(")"); return e; }
    if (tok.t === "{") {
      eat("{"); const items: Node[] = [];
      if (peek()?.t !== "}") { items.push(cmp()); while (peek()?.t === ",") { eat(","); items.push(cmp()); } }
      eat("}"); return { k: "list", items };
    }
    if (tok.t === "id") {
      eat();
      if (tok.v === "TRUE") return { k: "lit", v: true };
      if (tok.v === "FALSE") return { k: "lit", v: false };
      if (!FUNCS.has(tok.v)) throw new Error(`Unknown function ${tok.v}`);
      eat("("); const args: Node[] = [];
      if (peek()?.t !== ")") { args.push(cmp()); while (peek()?.t === ",") { eat(","); args.push(cmp()); } }
      eat(")");
      return { k: "call", fn: tok.v, args };
    }
    throw new Error(`Unexpected "${tok.v}"`);
  };
  const tree = cmp();
  if (p < toks.length) throw new Error(`Unexpected "${toks[p].v}"`);
  return tree;
}

export function fieldNames(node: Node, out: string[] = []): string[] {
  if (node.k === "field") out.push(node.name);
  else if (node.k === "list") node.items.forEach((n) => fieldNames(n, out));
  else if (node.k === "bin") { fieldNames(node.a, out); fieldNames(node.b, out); }
  else if (node.k === "neg") fieldNames(node.a, out);
  else if (node.k === "call") node.args.forEach((n) => fieldNames(n, out));
  return out;
}

const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === "";
const num = (v: unknown) => { const n = Number(String(v ?? "").replace(/,/g, "")); return Number.isFinite(n) ? n : 0; };
const isNum = (v: unknown) => !blank(v) && Number.isFinite(Number(String(v).replace(/,/g, "")));
const same = (a: unknown, b: unknown) => (isNum(a) && isNum(b) ? num(a) === num(b) : String(a ?? "").trim().toUpperCase() === String(b ?? "").trim().toUpperCase());

export function evalExpr(node: Node, get: (name: string) => unknown): unknown {
  const ev = (n: Node) => evalExpr(n, get);
  switch (node.k) {
    case "lit": return node.v;
    case "field": return get(node.name);
    case "list": return node.items.map(ev);
    case "neg": return -num(ev(node.a));
    case "bin": {
      const a = ev(node.a), b = ev(node.b);
      switch (node.op) {
        case "+": return num(a) + num(b);
        case "-": return num(a) - num(b);
        case "*": return num(a) * num(b);
        case "/": return num(b) === 0 ? "" : num(a) / num(b);
        case "=": return same(a, b);
        case "<>": return !same(a, b);
        case "<": return num(a) < num(b);
        case ">": return num(a) > num(b);
        case "<=": return num(a) <= num(b);
        case ">=": return num(a) >= num(b);
      }
      return "";
    }
    case "call": {
      const A = node.args;
      switch (node.fn) {
        case "IF": return ev(A[0]) ? ev(A[1]) : A[2] ? ev(A[2]) : "";
        case "IFS": for (let i = 0; i + 1 < A.length; i += 2) if (ev(A[i])) return ev(A[i + 1]); return "";
        case "AND": return A.every((n) => Boolean(ev(n)));
        case "OR": return A.some((n) => Boolean(ev(n)));
        case "NOT": return !ev(A[0]);
        case "IN": { const v = ev(A[0]); const list = ev(A[1]); return Array.isArray(list) && list.some((x) => same(x, v)); }
        case "LIST": return A.map(ev);
        case "SWITCH": { const v = ev(A[0]); for (let i = 1; i + 1 < A.length; i += 2) if (same(ev(A[i]), v)) return ev(A[i + 1]); return A.length % 2 === 0 ? ev(A[A.length - 1]) : ""; }
        case "FLOOR": return Math.floor(num(ev(A[0])));
        case "CEILING": return Math.ceil(num(ev(A[0])));
        case "ROUND": { const d = A[1] ? num(ev(A[1])) : 0; const f = 10 ** d; return Math.round(num(ev(A[0])) * f) / f; }
        case "MAX": return Math.max(...A.map((n) => num(ev(n))));
        case "MIN": return Math.min(...A.map((n) => num(ev(n))));
        case "ABS": return Math.abs(num(ev(A[0])));
        case "ISBLANK": return blank(ev(A[0]));
        case "ISNOTBLANK": return !blank(ev(A[0]));
      }
    }
  }
  return "";
}

/** Compile against a field list: [Name] may be a field label or key. Throws on unknown fields. */
export function compileForFields(src: string, fields: Array<{ key: string; label: string }>) {
  const tree = parseExpr(src);
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const byName = new Map<string, string>();
  fields.forEach((f) => { byName.set(norm(f.key), f.key); byName.set(norm(f.label), f.key); });
  const missing = fieldNames(tree).filter((name) => !byName.has(norm(name)));
  if (missing.length) throw new Error(`Unknown field: [${missing.join("], [")}]`);
  return (row: Record<string, unknown>) => evalExpr(tree, (name) => row[byName.get(norm(name)) as string]);
}
