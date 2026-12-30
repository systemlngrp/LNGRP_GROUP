import { test } from "node:test";
import assert from "node:assert/strict";
import { invoiceRowSources } from "./invoiceRowSources";

const run = (lines: any[], slips: any[]) =>
  invoiceRowSources(lines, slips, (l: any) => l.itemId, (sl: any) => sl.itemId, (sl: any) => sl.orderId || "");

test("split slip item gives one row per invoice line (LNCB2/26-27/3437)", () => {
  const slips = [{ id: "s1", lines: [
    { itemId: "90g", loadedQty: 10000 }, { itemId: "90g", loadedQty: 800 }, { itemId: "30g", loadedQty: 12900 },
  ] }];
  const lines = [
    { id: "a", itemId: "90g", loadingSlipId: "s1", qty: 10800, amount: 85428 },
    { id: "b", itemId: "30g", loadingSlipId: "s1", qty: 12900, amount: 130806 },
  ];
  const rows = run(lines, slips);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].slipLines.length, 2);
  assert.equal(rows.reduce((s, r: any) => s + r.line.amount, 0), 216234);
});

test("same item in two invoice lines prints both", () => {
  const slips = [{ id: "s1", lines: [{ itemId: "x", orderId: "o1" }, { itemId: "x", orderId: "o2" }] }];
  const lines = [
    { id: "a", itemId: "x", loadingSlipId: "s1", orderId: "o1" },
    { id: "b", itemId: "x", loadingSlipId: "s1", orderId: "o2" },
  ];
  const rows = run(lines, slips);
  assert.deepEqual(rows.map((r: any) => r.line.id), ["a", "b"]);
  assert.equal(rows[0].slipLines.length, 1);
  assert.equal(rows[1].slipLines.length, 1);
});

test("no split: unchanged one-to-one", () => {
  const rows = run([{ id: "a", itemId: "x", loadingSlipId: "s1" }], [{ id: "s1", lines: [{ itemId: "x" }] }]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].slipLines.length, 1);
});
