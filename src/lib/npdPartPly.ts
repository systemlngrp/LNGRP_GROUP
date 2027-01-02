// Owner, 02-Jan-2027: No. of Ply for PHP / Plate items — a "2 PLY LINER" is 2 ply; otherwise from the flute
// (A / B / C / E = 3, B+C / B+E / B+B = 5).
const up = (v: unknown) => String(v ?? "").trim().toUpperCase();
export function flutePly(fluteType: unknown): number | "" {
  const f = up(fluteType);
  return ["A", "B", "C", "E"].includes(f) ? 3 : ["B+C", "B+E", "B+B"].includes(f) ? 5 : "";
}
export function partPly(row: { category?: unknown; fluteType?: unknown }): number | "" {
  return /^2\s*PLY\s*LINER$/.test(up(row?.category)) ? 2 : flutePly(row?.fluteType);
}
