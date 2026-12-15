import { Plus, Trash2 } from "lucide-react";
import { getFirmDisplayName } from "../lib/firmDisplay";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Select } from "../components/Select";
import { Spinner } from "../components/Spinner";
import { getDataAuthHeaders, useData } from "../hooks/useData";
import { Firm, Material } from "../types";

type ConsumptionLine = {
  id: string;
  materialId: string;
  qty: number;
};

export function DailyConsumptionIssueForm() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [materials] = useData<Material>("materials", []);
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });

  const requestedDate = String(searchParams.get("date") || "").trim();
  const requestedFirmId = String(searchParams.get("firmId") || "").trim();
  const [date, setDate] = useState(() => requestedDate || new Date().toISOString().split("T")[0]);
  const [firmId, setFirmId] = useState(requestedFirmId);
  const [remarks, setRemarks] = useState("");
  const [currentMaterialId, setCurrentMaterialId] = useState("");
  const [currentQty, setCurrentQty] = useState<number | "">("");
  // Owner, 15-Dec-2026: editable rows — "+" adds a blank row; pick material and type qty in the row.
  const blankLine = (): ConsumptionLine => ({ id: crypto.randomUUID(), materialId: "", qty: 0 } as ConsumptionLine);
  const [lines, setLines] = useState<ConsumptionLine[]>(() => [blankLine()]);
  const updateLine = (lineId: string, patch: Partial<ConsumptionLine>) => setLines((prev) => prev.map((line) => (line.id === lineId ? { ...line, ...patch } : line)));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [existingCount, setExistingCount] = useState(0);

  useEffect(() => {
    if (!firmId || !date) { setExistingCount(0); return; }
    const controller = new AbortController();
    const params = new URLSearchParams({ page: "1", pageSize: "1", date, firmId });
    fetch(`/api/daily-consumptions?${params.toString()}`, { headers: getDataAuthHeaders(false), signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(String(body?.error || response.statusText));
        setExistingCount(Number(body.total) || 0);
      })
      .catch((error) => { if ((error as Error).name !== "AbortError") setExistingCount(0); });
    return () => controller.abort();
  }, [date, firmId]);

  const materialOptions = useMemo(
    () =>
      materials
        .filter((material) => material.active !== "No" && material.type !== "Reel")
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((material) => ({
          value: material.id,
          label: `${material.name}${material.erpCode ? ` (${material.erpCode})` : ""}`,
        })),
    [materials]
  );

  const getMaterial = (materialId: string) => materials.find((material) => material.id === materialId);
  const selectedFirm = firms.find((firm) => firm.id === firmId);

  const handleAddLine = () => {
    if (!currentMaterialId) return;
    const qty = Number(currentQty || 0);
    if (qty <= 0) return;

    setLines((prev) => [...prev, { id: crypto.randomUUID(), materialId: currentMaterialId, qty }]);
    setCurrentMaterialId("");
    setCurrentQty("");
  };

  const handleRemoveLine = (lineId: string) => setLines((prev) => { const next = prev.filter((line) => line.id !== lineId); return next.length ? next : [blankLine()]; });
  const addRow = () => setLines((prev) => [...prev, blankLine()]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const filledLines = lines.filter((line) => line.materialId && Number(line.qty || 0) > 0);
    const halfFilled = lines.filter((line) => (line.materialId && !(Number(line.qty || 0) > 0)) || (!line.materialId && Number(line.qty || 0) > 0));
    if (halfFilled.length) { alert("Every row needs both Material and Qty (or remove the row)."); return; }
    const dupes = filledLines.map((l) => l.materialId).filter((id, i, all) => all.indexOf(id) !== i);
    if (dupes.length) { alert(`${getMaterial(dupes[0])?.name || "A material"} is added twice. Put it in one row.`); return; }
    if (!date || !firmId || filledLines.length === 0) { if (!filledLines.length) alert("Add at least one item."); return; }
    if (existingCount > 0) {
      alert("Daily Consumption (General) issue already exists for this date.");
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch("/api/material-issues/daily-upsert", {
        method: "POST",
        headers: { ...getDataAuthHeaders(false), "Content-Type": "application/json" },
        body: JSON.stringify({
          issue: { id: crypto.randomUUID(), firmId, date, issueType: "General", remarks: remarks.trim(), tallyPostingStatus: "Pending", updatedBy: "System User" },
          lines: filledLines.map((line) => {
        const material = getMaterial(line.materialId);
        return {
          id: crypto.randomUUID(),
          materialId: line.materialId,
          qty: Number(Number(line.qty || 0).toFixed(2)),
          uom: material?.uom || "",
          updatedBy: "System User",
            updateTimestamp: new Date().toISOString(),
        };
          }),
          reelLines: [],
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(String(result?.error || response.statusText || "Failed to save Daily Consumption."));
      const savedIssue = result?.issue || {};

      setDate(new Date().toISOString().split("T")[0]);
      setRemarks("");
      setLines([blankLine()]);
      alert(`Daily Consumption saved with Issue No: ${savedIssue.issueNo || "Generated by server"} | Consumption No: ${savedIssue.consumptionTransactionNo || "Generated by server"}`);
      navigate("/material-movement/pending-non-job-issue", { replace: true });
    } catch (error) {
      console.error("Failed to save daily consumption issue:", error);
      alert("Failed to save daily consumption issue.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="bg-white p-6 rounded shadow-sm border border-black text-black">
      <h2 className="text-xl font-bold text-black mb-6 uppercase tracking-tight border-b border-black pb-2">Daily Consumption Form</h2>

      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Date" required>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required className="w-full border-2 border-black rounded p-2" />
          </Field>
          <Field label="Firm" required>
            <select value={firmId} onChange={(e) => setFirmId(e.target.value)} required className="w-full border-2 border-black rounded p-2 bg-white">
              <option value="">Select firm...</option>
              {firms.map((firm) => <option key={firm.id} value={firm.id}>{getFirmDisplayName(firm)}</option>)}
            </select>
            <div className="text-xs font-bold text-slate-600" aria-live="polite">
              Selected firm: {selectedFirm?.firmName || "None selected"}
            </div>
          </Field>
          <Field label="Issue No (Auto)">
            <input type="text" value="Generated on Submit" disabled className="w-full border-2 border-black rounded p-2 bg-slate-50 opacity-70" />
          </Field>
          <div className="md:col-span-2 rounded border border-black bg-slate-50 p-3 text-sm font-bold">
            Daily Consumption (General) issues on {date}: {existingCount}
          </div>
          <Field label="Remarks" className="md:col-span-2">
            <input value={remarks} onChange={(e) => setRemarks(e.target.value)} className="w-full border-2 border-black rounded p-2" />
          </Field>
        </div>

        <div className="border-t border-black pt-4 space-y-4">
          <h3 className="text-lg font-bold uppercase">Items</h3>
          <div className="overflow-x-auto rounded border-2 border-black">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-slate-100">
                <tr>
                  <th className="w-12 border border-black px-2 py-2 text-left text-xs font-black uppercase">Sl</th>
                  <th className="min-w-[280px] border border-black px-2 py-2 text-left text-xs font-black uppercase">Material *</th>
                  <th className="w-28 border border-black px-2 py-2 text-left text-xs font-black uppercase">ERP</th>
                  <th className="w-32 border border-black px-2 py-2 text-right text-xs font-black uppercase">Qty *</th>
                  <th className="w-20 border border-black px-2 py-2 text-left text-xs font-black uppercase">Unit</th>
                  <th className="w-16 border border-black px-2 py-2 text-center text-xs font-black uppercase">Delete</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => {
                  const material = getMaterial(line.materialId);
                  return (
                    <tr key={line.id}>
                      <td className="border border-black px-2 py-1">{index + 1}</td>
                      <td className="border border-black px-1 py-1">
                        <Select options={materialOptions} value={line.materialId} onChange={(value) => updateLine(line.id, { materialId: value })} placeholder="Select Material..." />
                      </td>
                      <td className="border border-black px-2 py-1 whitespace-nowrap">{String(material?.erpCode ?? "") || "-"}</td>
                      <td className="border border-black px-1 py-1">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={line.qty ? line.qty : ""}
                          onChange={(e) => updateLine(line.id, { qty: e.target.value === "" ? 0 : parseFloat(e.target.value) })}
                          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (index === lines.length - 1) addRow(); } }}
                          className="w-full rounded border-2 border-black p-[6px] text-right"
                        />
                      </td>
                      <td className="border border-black px-2 py-1">{material?.uom || "-"}</td>
                      <td className="border border-black px-2 py-1 text-center">
                        <button type="button" onClick={() => handleRemoveLine(line.id)} className="text-red-600 hover:text-red-800" title="Remove row">
                          <Trash2 size={16} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <button type="button" onClick={addRow} className="inline-flex items-center gap-2 rounded bg-black px-4 py-2 text-sm font-bold uppercase text-white hover:bg-slate-800">
            <Plus size={18} /> Add Row
          </button>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isSubmitting || !firmId || lines.length === 0 || existingCount > 0}
            className="min-w-[180px] bg-indigo-600 text-white px-6 py-3 rounded font-bold hover:bg-indigo-700 disabled:opacity-50"
          >
            {isSubmitting ? <Spinner size={22} className="text-white" /> : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}

function Field({
  label,
  children,
  required = false,
  className = "",
}: {
  label: string;
  children: React.ReactNode;
  required?: boolean;
  className?: string;
}) {
  return (
    <div className={`space-y-1 ${className}`}>
      <label className="font-bold text-black">
        {label} {required ? <span className="text-red-500">*</span> : null}
      </label>
      {children}
    </div>
  );
}

