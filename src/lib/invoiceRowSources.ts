/**
 * One printed invoice row per saved invoice_line_items row (owner, 30-Dec-2026).
 * Loading slips only add header details (slip no, truck, packing, PO); they never add rows
 * or change qty. A slip can hold one item in several lines (e.g. 10,000 + 800 from two
 * dispatch plans) — those lines are grouped under the single invoice line they belong to.
 */
export type RowSource<L, S, SL> = { line: L; slip?: S; slipLines: SL[] };

export function invoiceRowSources<
  L extends { id?: string; loadingSlipId?: string | null; orderId?: string | null },
  S extends { id: string; lines?: SL[] },
  SL,
>(
  invLines: L[],
  invoiceSlips: S[],
  masterOfLine: (line: L) => string,
  masterOfSlipLine: (slipLine: SL) => string,
  orderOfSlipLine: (slipLine: SL) => string,
): RowSource<L, S, SL>[] {
  const used = new Set<SL>();
  return invLines.map((line) => {
    const master = masterOfLine(line);
    const order = String(line.orderId || "").trim();
    const ownSlip = invoiceSlips.find((s) => s.id === String(line.loadingSlipId || "").trim());
    const pool = ownSlip ? [ownSlip] : invoiceSlips;
    const candidates = pool.flatMap((slip) => (slip.lines || []).map((sl) => ({ slip, sl })))
      .filter(({ sl }) => !used.has(sl) && master && masterOfSlipLine(sl) === master);
    const byOrder = order ? candidates.filter(({ sl }) => orderOfSlipLine(sl) === order) : [];
    const picked = byOrder.length ? byOrder : candidates;
    picked.forEach(({ sl }) => used.add(sl));
    return { line, slip: ownSlip || picked[0]?.slip, slipLines: picked.map(({ sl }) => sl) };
  });
}
