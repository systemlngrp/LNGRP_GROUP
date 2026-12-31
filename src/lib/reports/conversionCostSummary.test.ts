import { test } from "node:test";
import assert from "node:assert/strict";
import { computeConversionCostSummary } from "./conversionCostSummary";

const base = () => ({
  materials: [{ id: "ink", type: "Other" }, { id: "reel", type: "Reel" }] as any[],
  materialIssues: [{ id: "i1", date: "2026-05-10" }, { id: "i2", date: "2026-05-20", status: "Cancelled" }] as any[],
  issueLines: [
    { materialIssueId: "i1", materialId: "ink", qty: 2, amount: 300 },
    { materialIssueId: "i1", materialId: "reel", qty: 100, amount: 5000 },
    { materialIssueId: "i2", materialId: "ink", qty: 1, amount: 999 },
  ] as any[],
  materialIn: [] as any[],
  fixedExpenses: [{ fy: "26-27", month: 5, totalAmount: 700 }] as any[],
  productions: [{ id: "p1", date: "2026-05-15" }] as any[],
  issueReelLines: [{ productionId: "p1", weightKg: 120 }] as any[],
  returnReelLines: [{ productionId: "p1", weightKg: 20 }] as any[],
});
const may = (r: any) => r.rows.find((x: any) => x.monthValue === 5);

test("paper/reel issues are not conversion cost; cancelled issues skipped", () => {
  assert.equal(may(computeConversionCostSummary(base(), "26-27")).materialIssues, 300);
});
test("total = other issues + expenses; per kg uses paper issued minus returned", () => {
  const m = may(computeConversionCostSummary(base(), "26-27"));
  assert.equal(m.totalConversion, 1000); assert.equal(m.paperUsedKg, 100); assert.equal(m.costPerKg, 10);
});
test("no paper used gives cost per kg 0 and 12 month rows", () => {
  const r = computeConversionCostSummary({ ...base(), issueReelLines: [], returnReelLines: [] }, "26-27");
  assert.equal(r.rows.length, 12); assert.equal(may(r).costPerKg, 0);
});
