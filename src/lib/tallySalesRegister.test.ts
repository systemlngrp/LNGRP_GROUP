import test from "node:test";
import assert from "node:assert/strict";
import { parseTallySalesRegister, registerCodeFromFileName, tallyDate } from "./tallySalesRegister";

const header = ["Date", "Voucher No", "Voucher Type", "Reference", "Party", "Party Ledger (posted)", "GSTIN", "Place of Supply", "Item", "Bundle Breakup", "Stock Group", "HSN", "Actual Qty", "Billed Qty", "Unit", "Rate", "Disc %", "Item Value"];

test("reads sales lines, skips credit notes and later sections", () => {
  const grid = [
    ["Laxmi Narayan Corrugated Boards LLP (Unit-II) - Itemized Columnar Sales Register"],
    header,
    ["01-04-2026", "LNCB2/26-27/0002", "Sales", "", "BRITANNIA INDUSTRIES LIMITED", "", "18AABCB2066P1ZE", "Assam", "CBB 5P MG 2010169", "", "CORRUGATED BOX", "48191010", "2,505.000", "2,505.000", "Pcs", "23.57", "", "59,042.85"],
    ["05-04-2026", "CN/1", "Credit Note", "", "BRITANNIA INDUSTRIES LIMITED", "", "", "", "CBB 5P MG 2010169", "", "", "", "5", "5", "Pcs", "23.57"],
    ["## Sheet name: Credit Note Summary"],
    ["06-04-2026", "X/1", "Sales", "", "P", "", "", "", "I", "", "", "", "1", "1", "Pcs", "1"],
  ];
  const rows = parseTallySalesRegister(grid);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], { date: "2026-04-01", voucherNo: "LNCB2/26-27/0002", party: "BRITANNIA INDUSTRIES LIMITED", gstin: "18AABCB2066P1ZE", item: "CBB 5P MG 2010169", qty: 2505, unit: "Pcs", rate: 23.57, discPct: null, itemValue: 59042.85 });
});

test("dates and register codes", () => {
  assert.equal(tallyDate("03-04-2026"), "2026-04-03");
  assert.equal(tallyDate("3/4/2026"), "2026-04-03");
  assert.equal(tallyDate("2026-12-02"), "2026-12-02");
  assert.equal(tallyDate("2-Dec-26"), "2026-12-02");
  assert.equal(tallyDate(46115), "2026-04-03");
  assert.equal(registerCodeFromFileName("9002 - Laxmi Narayan Corrugated Boards LLP (Unit-II).xlsx"), "9002");
  assert.equal(registerCodeFromFileName("sales.xlsx"), "");
});
