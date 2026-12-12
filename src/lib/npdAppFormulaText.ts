// "NPD APP Formula (exact)" on the Parameters page (owner, 12-Dec-2026): the formula text is taken from
// the NPD APP form's own source (src/pages/NpdApp.tsx) at build time, then written AppSheet-style with
// [Field Names], so it always matches what the app runs.
import { getNpdParams } from "./npdParams";
export type FieldRule = { formula?: string; start?: string; showIf?: string; required?: string };

/** Text of the expression that starts at `from` (after "name: "), up to the comma / brace that closes it. */
function readExpression(source: string, from: number) {
  let depth = 0;
  let quote = "";
  for (let i = from; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === "\\") { i++; continue; }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") { quote = ch; continue; }
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") {
      if (depth === 0) return source.slice(from, i).trim();
      depth--;
    } else if (ch === "," && depth === 0) return source.slice(from, i).trim();
  }
  return source.slice(from).trim();
}

/** The field object `{ key: "x", ... }` text for each key inside one function of the source. */
function fieldBlocks(source: string) {
  const out = new Map<string, string>();
  const re = /\{\s*key:\s*"([A-Za-z0-9_]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const start = match.index;
    let depth = 0;
    let quote = "";
    let end = start;
    for (let i = start; i < source.length; i++) {
      const ch = source[i];
      if (quote) { if (ch === "\\") { i++; continue; } if (ch === quote) quote = ""; continue; }
      if (ch === '"' || ch === "'" || ch === "`") { quote = ch; continue; }
      if (ch === "{") depth++;
      else if (ch === "}") { depth--; if (depth === 0) { end = i + 1; break; } }
    }
    if (!out.has(match[1])) out.set(match[1], source.slice(start, end));
  }
  return out;
}

const HELPERS_TEXT: Array<[RegExp, string]> = [
  [/\bboxType\(row\)/g, "[BOX TYPE]"],
  [/\bcat\(row\)/g, "[CATEGORY]"],
  [/\bplyOf\(row\)/g, "[Ply]"],
  [/\bplyAdd\(row\)/g, "SWITCH([No. of Ply], 3, 1, 5, 3, 0)"],
  [/\bside\(row\)/g, "IF([CATEGORY] = \"H PLATE\", [Breadth], [Height])"],
  [/\bboardGsm\(row\)/g, "ROUND([L1] + [F1] * [Take Up] + [L2] + [F2] * [Take Up] + [L3], 2)"],
  [/\bupsFor\(row,\s*(\d+),\s*(\d+)\)/g, 'IF(ISBLANK([Length]), "", MAX($2, MIN(5, IF([Length] = 0, FLOOR($1 / IF([CATEGORY] = "H PLATE", [Breadth], [Height])), FLOOR(($1 - 16) / ([Length] + IF([CATEGORY] = "H PLATE", [Breadth], [Height]) + [Take Up] + SWITCH([No. of Ply], 3, 1, 5, 3, 0)))))))'],
];

/** Split at top level (outside brackets and quotes). */
function topLevel(text: string, visit: (ch: string, i: number) => boolean | void) {
  let depth = 0;
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) { if (ch === "\\") { i++; continue; } if (ch === quote) quote = ""; continue; }
    if (ch === '"') { quote = ch; continue; }
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
    else if (depth === 0 && visit(ch, i)) return;
  }
}

function wrapsWhole(text: string) {
  if (!text.startsWith("(") || !text.endsWith(")")) return false;
  let depth = 0;
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) { if (ch === quote) quote = ""; continue; }
    if (ch === '"') { quote = ch; continue; }
    if (ch === "(") depth++;
    else if (ch === ")") { depth--; if (depth === 0 && i < text.length - 1) return false; }
  }
  return true;
}

/** a ? b : c ? d : e  →  IFS(a, b, c, d, TRUE, e); a ? b : c → IF(a, b, c). Recurses into brackets. */
function ternaryToIf(input: string): string {
  let text = input.trim();
  while (wrapsWhole(text)) text = text.slice(1, -1).trim();
  let q = -1;
  topLevel(text, (ch, i) => { if (ch === "?") { q = i; return true; } });
  if (q < 0) {
    // no top-level ternary: convert inside each bracket group
    let out = "";
    let depth = 0;
    let groupStart = -1;
    let quote = "";
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quote) { out += depth ? "" : ch; if (ch === quote) quote = ""; continue; }
      if (ch === '"') { quote = ch; if (!depth) out += ch; continue; }
      if (ch === "(") { if (depth === 0) groupStart = i; depth++; continue; }
      if (ch === ")") { depth--; if (depth === 0) out += `(${ternaryToIf(text.slice(groupStart + 1, i))})`; continue; }
      if (!depth) out += ch;
    }
    return out;
  }
  const cond = text.slice(0, q).trim();
  const rest = text.slice(q + 1);
  let nested = 0;
  let c = -1;
  topLevel(rest, (ch, i) => {
    if (ch === "?") nested++;
    else if (ch === ":") { if (nested === 0) { c = i; return true; } nested--; }
  });
  if (c < 0) return text;
  const yes = ternaryToIf(rest.slice(0, c));
  const noRaw = rest.slice(c + 1).trim();
  if (cond === "TRUE") return yes;
  if (cond === "FALSE") return ternaryToIf(noRaw);
  const no = ternaryToIf(noRaw);
  if (no.startsWith("IFS(")) return `IFS(${ternaryToIf(cond)}, ${yes}, ${no.slice(4, -1)})`;
  if (no.startsWith("IF(") && !noRaw.startsWith("(")) return `IFS(${ternaryToIf(cond)}, ${yes}, ${no.slice(3, -1).replace(/,([^,]*)$/, ", TRUE,$1")})`;
  return `IF(${ternaryToIf(cond)}, ${yes}, ${no})`;
}

/** App expression → AppSheet-style text. `labels` maps field key → label. */
export function toAppSheetStyle(expression: string, labels: Map<string, string>, kind = "") {
  let text = expression.replace(/\s+/g, " ").trim();
  text = text.replace(/^\(row(?::\s*[A-Za-z]+)?\)\s*=>\s*/, "").replace(/^\(\s*([\s\S]*)\s*\)$/, "$1");
  if (text === "boardGsm") text = "boardGsm(row)";
  if (text === "notRoll") return "[BOX TYPE] <> \"2 PLY ROLL\"";
  // Editable fixed numbers (Parameters page) are shown with their current value.
  text = text.replace(/(?:P\(\)|getNpdParams\(\))\.takeUp\[[^\]]*\]\s*\?\?\s*""/g, "TAKE_UP([Flute Type])");
  text = text.replace(/(?:P\(\)|getNpdParams\(\))\.(\w+)/g, (_, key) => String((getNpdParams() as any)[key] ?? key));
  HELPERS_TEXT.forEach(([re, value]) => { text = text.replace(re, value); });
  if (kind) text = text.replace(/\bkind === "([A-Z]+)"/g, (_, value) => (value === kind ? "TRUE" : "FALSE"));
  const label = (key: string) => `[${labels.get(key) || key}]`;
  text = text
    .replace(/\b(?:n|s|up|Number|String)\(row\.([A-Za-z0-9_]+)\)/g, (_, key) => label(key))
    .replace(/\brow\.([A-Za-z0-9_]+)/g, (_, key) => label(key))
    .replace(/\bMath\.floor\(/g, "FLOOR(")
    .replace(/\bMath\.round\(/g, "ROUND(")
    .replace(/\bMath\.ceil\(/g, "CEILING(")
    .replace(/\bMath\.max\(/g, "MAX(")
    .replace(/\bMath\.min\(/g, "MIN(")
    .replace(/!has\(\s*(\[[^\]]+\])\s*\)/g, "ISBLANK($1)")
    .replace(/\bhas\(\s*(\[[^\]]+\])\s*\)/g, "ISNOTBLANK($1)")
    .replace(/!(\[[^\]]*\])\.includes\(([^()]*?)\)/g, "NOT(IN($2, {$1}))")
    .replace(/(\[[^\]]*"[^\]]*\])\.includes\(([^()]*?)\)/g, "IN($2, {$1})")
    .replace(/!==/g, "<>")
    .replace(/===/g, "=")
    .replace(/&&/g, " AND ")
    .replace(/\|\|/g, " OR ")
    .replace(/\{\[([^\]]*)\]\}/g, "{$1}")
    .replace(/\s+/g, " ")
    .trim();
  return ternaryToIf(text).replace(/\s+/g, " ").trim();
}

export function extractFieldRules(source: string, functionName: "npdFields" | "partFields", labels: Map<string, string>, kind = "") {
  const start = source.indexOf(`export function ${functionName}`);
  if (start < 0) return new Map<string, FieldRule>();
  const next = source.indexOf("\nexport function ", start + 10);
  const body = source.slice(start, next > 0 ? next : undefined);
  const rules = new Map<string, FieldRule>();
  fieldBlocks(body).forEach((block, key) => {
    const rule: FieldRule = {};
    // PHP / Plate fields set per kind: "...(kind === "PHP" ? { suggest: x } : { formula: x })".
    const perKind = /\.\.\.\(kind === "([A-Z]+)" \? \{([^}]*)\} : \{([^}]*)\}\)/.exec(block);
    const scope = perKind && kind ? block.replace(perKind[0], perKind[1] === kind ? perKind[2] : perKind[3]) : block;
    const take = (name: "formula" | "suggest" | "showIf" | "required") => {
      const m = new RegExp(`\\b${name}:\\s*`).exec(scope);
      if (!m) return undefined;
      const raw = readExpression(scope, m.index + m[0].length);
      if (raw === "req") return "Yes";
      if (!raw || raw === "true" || raw === "false") return raw === "true" ? "Yes" : undefined;
      return toAppSheetStyle(raw, labels, kind);
    };
    rule.formula = take("formula");
    rule.start = take("suggest");
    rule.showIf = take("showIf");
    rule.required = take("required");
    rules.set(key, rule);
  });
  return rules;
}
