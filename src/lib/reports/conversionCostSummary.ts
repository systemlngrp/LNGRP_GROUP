// Owner, 31-Dec-2026: Report › Conversion Cost — month-wise cost of converting paper into boxes:
// every material issue except paper/reel + fixed & semi-variable expenses, per kg of paper used.
import { FY_MONTHS, getFinancialYearFromDate, getFinancialYearOptions } from "../financialYear";
import { resolveMaterialIssueRate } from "../materialMovement";
import { normalizeExpenseLines, round2 } from "./conversionCostMonthWise";
import type { ConversionCostMonthWiseLists } from "./conversionCostMonthWise";

export type ConversionCostSummaryRow = {
  month: string;
  monthValue: number;
  materialIssues: number;
  expenses: number;
  totalConversion: number;
  paperUsedKg: number;
  costPerKg: number;
};

export type ConversionCostSummaryLists = Pick<ConversionCostMonthWiseLists, "materialIssues" | "issueLines" | "materials" | "materialIn" | "fixedExpenses" | "productions" | "issueReelLines" | "returnReelLines">;

const isReel = (material: any) => String(material?.type || "").trim().toLowerCase() === "reel";

export function computeConversionCostSummary(lists: ConversionCostSummaryLists, fy: string) {
  const { materialIssues, issueLines, materials, materialIn, fixedExpenses, productions, issueReelLines, returnReelLines } = lists;
  const issueMap = new Map(materialIssues.map((issue) => [issue.id, issue]));
  const materialMap = new Map(materials.map((material) => [material.id, material]));
  const productionMap = new Map(productions.map((production) => [production.id, production]));
  const monthOf = (date?: string) => (date ? new Date(date).getMonth() + 1 : 0);
  const add = (map: Map<number, number>, month: number, value: number) => map.set(month, (map.get(month) || 0) + value);

  const issuesByMonth = new Map<number, number>();
  issueLines.forEach((line) => {
    const issue = issueMap.get(line.materialIssueId);
    if (!issue || getFinancialYearFromDate(issue.date) !== fy) return;
    if ((issue as any).status === "Cancelled" || (issue as any).cancelTimestamp) return;
    if (isReel(materialMap.get(line.materialId))) return;
    const saved = Number(line.amount || 0);
    const qty = Number(line.qty || 0);
    const amount = saved > 0 ? saved : Number(line.rate || 0) > 0 ? qty * Number(line.rate) : resolveMaterialIssueRate(line.materialId, materials, materialIn, qty).amount;
    add(issuesByMonth, monthOf(issue.date), amount);
  });

  const paperKgByMonth = new Map<number, number>();
  const addPaper = (lines: Array<{ productionId: string; weightKg?: number | string }>, sign: number) =>
    lines.forEach((line) => {
      const production = productionMap.get(line.productionId);
      if (!production || production.status === "Cancelled" || production.cancelTimestamp) return;
      if (getFinancialYearFromDate(production.date) !== fy) return;
      add(paperKgByMonth, monthOf(production.date), sign * Number(line.weightKg || 0));
    });
  addPaper(issueReelLines as any, 1);
  addPaper(returnReelLines as any, -1);

  const expenses = fixedExpenses.map((record) => ({ ...record, lines: normalizeExpenseLines(record.lines) }));
  const rows: ConversionCostSummaryRow[] = FY_MONTHS.map((month) => {
    const materialIssueCost = issuesByMonth.get(month.value) || 0;
    const expense = expenses.filter((r) => r.fy === fy && Number(r.month) === month.value).reduce((s, r) => s + Number(r.totalAmount || 0), 0);
    const total = materialIssueCost + expense;
    const paperUsedKg = paperKgByMonth.get(month.value) || 0;
    return { month: month.label, monthValue: month.value, materialIssues: round2(materialIssueCost), expenses: round2(expense), totalConversion: round2(total), paperUsedKg: round2(paperUsedKg), costPerKg: paperUsedKg > 0 ? round2(total / paperUsedKg) : 0 };
  });
  const fyOptions = getFinancialYearOptions([...materialIssues.map((i) => getFinancialYearFromDate(i.date)).filter(Boolean), ...expenses.map((r) => r.fy)]);
  return { rows, fyOptions };
}
