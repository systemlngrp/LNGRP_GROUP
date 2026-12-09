// Reads a Tally "Itemized Columnar Sales Register" (the 9001 / 9002 / 9003 / 9004 sheets,
// downloaded as Excel or CSV) into rows for Last Billing. Only sales lines are kept;
// credit notes and other sections of the file are skipped.

export type TallySalesRow = {
  date: string; // YYYY-MM-DD
  voucherNo: string;
  party: string;
  gstin: string;
  item: string;
  qty: number | null;
  unit: string;
  rate: number;
  discPct: number | null;
  itemValue: number | null;
};

export const TALLY_SALES_REGISTER_CODES = ["9001", "9002", "9003", "9004"] as const;

const text = (value: unknown) => String(value ?? "").trim();

const number = (value: unknown): number | null => {
  const raw = text(value).replace(/,/g, "");
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
};

/** dd-mm-yyyy, dd/mm/yyyy, yyyy-mm-dd or an Excel day number → YYYY-MM-DD ("" if unknown). */
export function tallyDate(value: unknown): string {
  if (typeof value === "number" && value > 20000 && value < 80000) {
    return new Date(Math.round((value - 25569) * 86400000)).toISOString().slice(0, 10);
  }
  const raw = text(value);
  let match = raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (match) return `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  const months: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
  match = raw.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})$/);
  if (match && months[match[2].toLowerCase()]) {
    const year = match[3].length === 2 ? `20${match[3]}` : match[3];
    return `${year}-${months[match[2].toLowerCase()]}-${match[1].padStart(2, "0")}`;
  }
  return "";
}

/** Rows (array of cell arrays) of the register → sales lines. */
export function parseTallySalesRegister(grid: unknown[][]): TallySalesRow[] {
  const headerIndex = grid.findIndex((row) => text(row?.[0]).toLowerCase() === "date" && text(row?.[1]).toLowerCase() === "voucher no");
  if (headerIndex < 0) return [];
  const header = grid[headerIndex].map((cell) => text(cell).toLowerCase());
  const col = (...names: string[]) => names.map((name) => header.indexOf(name.toLowerCase())).find((index) => index >= 0) ?? -1;
  const at = { date: col("Date"), voucherNo: col("Voucher No"), type: col("Voucher Type"), party: col("Party"), postedParty: col("Party Ledger (posted)"), gstin: col("GSTIN"), item: col("Item"),
    billedQty: col("Billed Qty"), actualQty: col("Actual Qty"), unit: col("Unit"), rate: col("Rate"), disc: col("Disc %"), value: col("Item Value") };
  const rows: TallySalesRow[] = [];
  for (const row of grid.slice(headerIndex + 1)) {
    const first = text(row?.[0]);
    // The next section of a multi-sheet export (e.g. "## Sheet name: Credit Note Summary") ends the register.
    if (first.startsWith("##") || first.toLowerCase() === "date") break;
    const type = text(row?.[at.type]).toLowerCase();
    if (/credit|debit|journal/.test(type)) continue;
    const date = tallyDate(row?.[at.date]);
    const voucherNo = text(row?.[at.voucherNo]);
    const item = text(row?.[at.item]);
    const rate = number(row?.[at.rate]);
    if (!date || !voucherNo || !item || rate === null) continue;
    rows.push({
      date,
      voucherNo,
      // Vouchers pushed from the app carry the party only in "Party Ledger (posted)".
      party: text(row?.[at.party]) || text(row?.[at.postedParty]),
      gstin: text(row?.[at.gstin]),
      item,
      qty: number(row?.[at.billedQty]) ?? number(row?.[at.actualQty]),
      unit: text(row?.[at.unit]),
      rate,
      discPct: number(row?.[at.disc]),
      itemValue: number(row?.[at.value]),
    });
  }
  return rows.filter((row) => row.party);
}

/** 9001..9004 from a file name like "9002 - Laxmi Narayan ... .xlsx" ("" if none). */
export function registerCodeFromFileName(name: string): string {
  const match = String(name || "").match(/(?:^|\D)(900[1-4])(?:\D|$)/);
  return match ? match[1] : "";
}
