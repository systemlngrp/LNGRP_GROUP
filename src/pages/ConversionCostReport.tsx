import { useMemo, useState } from "react";
import { ReportFilterBox, SelectFilter } from "../components/ReportFilterBox";
import { ExcelExport } from "../components/ExcelExport";
import { useData } from "../hooks/useData";
import { useServerReport } from "../hooks/useServerReport";
import { FY_MONTHS, getCurrentFinancialYear } from "../lib/financialYear";
import { computeConversionCostSummary } from "../lib/reports/conversionCostSummary";
import type { ConversionCostSummaryRow } from "../lib/reports/conversionCostSummary";
import { round2 } from "../lib/reports/conversionCostMonthWise";
import { SortHeader, useTableSort } from "../lib/tableSort";

// Owner, 31-Dec-2026: Report › Conversion Cost — month-wise, all costs except paper/reel, per kg of paper used.
const money = (v: number) => Number(v || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const TABLES = ["material_issues", "material_issue_lines", "materials", "material_in", "fixed_monthly_expenses", "productions", "material_issue_reel_lines", "material_return_reel_lines"];
type Result = { rows: ConversionCostSummaryRow[]; fyOptions: string[] };

export function ConversionCostReport() {
  const [fy, setFy] = useState(getCurrentFinancialYear());
  const [monthFilter, setMonthFilter] = useState("");
  const server = useServerReport<Result>("conversion-cost-summary", { fy }, TABLES);
  const fb = server.failed;
  const [materialIssues] = useData<any>("material-issues", [], { enabled: fb });
  const [issueLines] = useData<any>("material-issue-lines", [], { enabled: fb });
  const [materials] = useData<any>("materials", [], { enabled: fb });
  const [materialIn] = useData<any>("material-in", [], { enabled: fb });
  const [fixedExpenses] = useData<any>("fixed_monthly_expenses", [], { enabled: fb });
  const [productions] = useData<any>("productions", [], { enabled: fb });
  const [issueReelLines] = useData<any>("material-issue-reel-lines", [], { enabled: fb });
  const [returnReelLines] = useData<any>("material-return-reel-lines", [], { enabled: fb });
  const client = useMemo(() => (fb ? computeConversionCostSummary({ materialIssues, issueLines, materials, materialIn, fixedExpenses, productions, issueReelLines, returnReelLines }, fy) : null), [fb, fy, materialIssues, issueLines, materials, materialIn, fixedExpenses, productions, issueReelLines, returnReelLines]);
  const result = fb ? client : server.result;
  const fyOptions = useMemo(() => { const o = result?.fyOptions || []; return o.includes(fy) ? o : [fy, ...o]; }, [fy, result]);
  const rows = useMemo(() => (result?.rows || []).filter((r) => !monthFilter || Number(monthFilter) === r.monthValue), [result, monthFilter]);
  const totals = rows.reduce((s, r) => ({ materialIssues: s.materialIssues + r.materialIssues, expenses: s.expenses + r.expenses, totalConversion: s.totalConversion + r.totalConversion, paperUsedKg: s.paperUsedKg + r.paperUsedKg }), { materialIssues: 0, expenses: 0, totalConversion: 0, paperUsedKg: 0 });
  const totalPerKg = totals.paperUsedKg > 0 ? round2(totals.totalConversion / totals.paperUsedKg) : 0;
  const { sorted, sort, toggle } = useTableSort(rows, (row, key) => (key === "month" ? FY_MONTHS.findIndex((m) => m.value === row.monthValue) : Number((row as any)[key] || 0)));
  const excel = rows.map((r) => ({ Month: r.month, "Other Material Issues": r.materialIssues, "Fixed & Semi Variable Expenses": r.expenses, "Total Conversion Cost": r.totalConversion, "Paper Used (kg)": r.paperUsedKg, "Conversion Cost / kg": r.costPerKg }));
  const th = "border border-gray-900 p-2 text-right";
  const td = "border border-gray-900 p-2 text-right";
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between border-b border-black pb-3">
        <h1 className="text-xl font-bold uppercase tracking-tight text-black">Conversion Cost</h1>
        <ExcelExport data={excel} fileName={`Conversion_Cost_FY_${fy}`} sheetName="Conversion Cost" />
      </div>
      <ReportFilterBox search="" onSearch={() => undefined} hasFilters={Boolean(monthFilter || fy !== getCurrentFinancialYear())} onClear={() => { setFy(getCurrentFinancialYear()); setMonthFilter(""); }}>
        <SelectFilter label="FY" value={fy} onChange={(v) => setFy(v || getCurrentFinancialYear())} options={fyOptions.map((o) => ({ value: o, label: `FY ${o}` }))} />
        <SelectFilter label="Month" value={monthFilter} onChange={setMonthFilter} options={FY_MONTHS.map((m) => ({ value: String(m.value), label: m.label }))} />
      </ReportFilterBox>
      <div className="text-xs font-semibold text-slate-600">All costs except paper / reel: every other material issued + fixed &amp; semi-variable expenses. Cost per kg = total ÷ paper used (kg).</div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[["Other Material Issues", totals.materialIssues], ["Expenses", totals.expenses], ["Total Conversion Cost", totals.totalConversion], ["Cost / kg", totalPerKg]].map(([l, v]) => (
          <div key={String(l)} className="border border-gray-900 bg-slate-50 p-3"><p className="text-xs font-black uppercase text-slate-600">{l}</p><p className="text-2xl font-black text-black">{money(Number(v))}</p></div>
        ))}
      </div>
      <div className="overflow-x-auto rounded-lg border border-gray-900 bg-white">
        <table className="w-full min-w-[900px] border-collapse text-sm">
          <thead><tr className="bg-slate-100">
            <th className="border border-gray-900 p-2 text-left"><SortHeader label="Month" sortKey="month" sort={sort} onToggle={toggle} align="left" /></th>
            <th className={th}><SortHeader label="Other Material Issues" sortKey="materialIssues" sort={sort} onToggle={toggle} align="right" /></th>
            <th className={th}><SortHeader label="Fixed & Semi Variable Expenses" sortKey="expenses" sort={sort} onToggle={toggle} align="right" /></th>
            <th className={th}><SortHeader label="Total Conversion Cost" sortKey="totalConversion" sort={sort} onToggle={toggle} align="right" /></th>
            <th className={th}><SortHeader label="Paper Used (kg)" sortKey="paperUsedKg" sort={sort} onToggle={toggle} align="right" /></th>
            <th className={th}><SortHeader label="Conversion Cost / kg" sortKey="costPerKg" sort={sort} onToggle={toggle} align="right" /></th>
          </tr></thead>
          <tbody>
            {!result ? <tr><td colSpan={6} className="p-6 text-center font-bold text-slate-500">Loading…</td></tr> : sorted.map((r) => (
              <tr key={r.monthValue}>
                <td className="border border-gray-900 p-2 font-bold">{r.month}</td>
                <td className={td}>{money(r.materialIssues)}</td><td className={td}>{money(r.expenses)}</td>
                <td className={`${td} font-bold`}>{money(r.totalConversion)}</td><td className={td}>{money(r.paperUsedKg)}</td><td className={`${td} font-bold`}>{money(r.costPerKg)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr className="bg-slate-900 font-black text-white">
            <td className="border border-gray-900 p-2 text-right">Total</td>
            <td className={td}>{money(totals.materialIssues)}</td><td className={td}>{money(totals.expenses)}</td><td className={td}>{money(totals.totalConversion)}</td><td className={td}>{money(totals.paperUsedKg)}</td><td className={td}>{money(totalPerKg)}</td>
          </tr></tfoot>
        </table>
      </div>
    </div>
  );
}
