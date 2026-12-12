import { displayJobNo } from "../lib/jobNumber";
import React, { useEffect, useMemo, useState } from "react";
import { useData } from "../hooks/useData";
import { Production, Machine, ProductionProcessing, Setting, User } from "../types";
import { Spinner } from "../components/Spinner";
import { Select } from "../components/Select";
import { useNavigate, useSearchParams } from "react-router-dom";
import { normalizeMachineName } from "../lib/productionMachineNames";
import { isProductionClosed } from "../lib/productionStageFilters";
import { MandatoryLabel } from "../components/Mandatory";
import { ProcessingQtyFields } from "../components/ProcessingQtyFields";
import { isMandatoryField } from "../lib/mandatoryFields";
import { useAuth } from "../auth/AuthContext";
import { isProcessingStepFull, usesPartFullProgress } from "../lib/productionProcessingProgress";
import { useProductionMaterialUsage } from "../hooks/useProductionMaterialUsage";
import { hasProductionMaterialUsage } from "../lib/productionMaterialUsage";
import { CorrugationWastageFields } from "../components/CorrugationWastageFields";
import { buildCorrugationWastageValues, EMPTY_CORRUGATION_WASTAGE_DRAFT, getAutomaticNoHisabKg, type CorrugationWastageDraft } from "../lib/corrugationWastage";
import { PrintingWastageFields } from "../components/PrintingWastageFields";
import { buildPrintingWastageValues, EMPTY_PRINTING_WASTAGE_DRAFT, PRINTING_WASTAGE_FIELDS, type PrintingWastageDraft } from "../lib/printingWastage";
import { PRINTING_MACHINES } from "../lib/printingMachines";

// Printing and Corrugation Liner can be reported only after material / reels are issued to the job.
const materialNeededMessage = (step: string) => `Issue material or reels against this job before reporting ${step}.`;
const materialReturnedMessage = (step: string) => `No issued material remains after returns for this job. Issue material before reporting ${step}.`;

type ShiftValue = "" | "Day" | "Night";

/** Asks before saving Complete when the step total stays below the planned quantity. */
function confirmCompleteBelowPlan(plannedQty: number, alreadyCompletedQty: number, qtyNow: number) {
  const total = alreadyCompletedQty + qtyNow;
  if (!(plannedQty > 0) || total >= plannedQty) return true;
  return window.confirm(
    `Total completed will be ${total.toLocaleString()}, less than the planned ${plannedQty.toLocaleString()}.\n\n` +
    "Mark this job as Complete anyway? It will leave Pending Processing.\n\nPress Cancel to go back and choose In Progress."
  );
}

const printingWastageBoxes = (entry: Partial<Record<string, unknown>>) =>
  PRINTING_WASTAGE_FIELDS.reduce((sum, key) => sum + (Number(entry[key] || 0) || 0), 0);

/** Corrugated, printed and printing-wastage totals of an FG job; null when the limit does not apply. */
function printingLimitTotals(processing: ProductionProcessing[], production: Production | undefined, productionId: string) {
  if (!production || production.itemSource === "PHP" || production.itemSource === "PLATE") return null;
  let corrugated = 0, printed = 0, wastage = 0, corrugationComplete = false;
  processing.forEach((entry) => {
    if (entry.productionId !== productionId) return;
    const machine = normalizeMachineName(entry.machineName);
    if (machine === "Corrugation Liner") { corrugated += Number(entry.qty || 0); if (isProcessingStepFull(entry)) corrugationComplete = true; }
    if (machine === "Printing") { printed += Number(entry.qty || 0); wastage += printingWastageBoxes(entry as any); }
  });
  return { corrugated, printed, wastage, corrugationComplete };
}

/** Printed + printing wastage may not exceed the boxes corrugated on the same FG job (server enforces this too). */
function printingOverCorrugationMessage(processing: ProductionProcessing[], production: Production | undefined, productionId: string, qtyNow: number, wastageNow: number, isComplete = false) {
  const totals = printingLimitTotals(processing, production, productionId);
  if (!totals) return "";
  const { corrugated, printed, wastage, corrugationComplete } = totals;
  const used = printed + wastage;
  if (isComplete && !corrugationComplete) return "Printing cannot be marked Complete: Corrugation Liner is not Complete yet for this job.\n\nSave this entry as In Progress, or complete Corrugation first.";
  const finalUsed = used + qtyNow + wastageNow;
  if (isComplete && corrugated > 0 && finalUsed + 0.0001 < corrugated) return `Printed + printing wastage must equal corrugated when Printing is Complete.\n\nCorrugated: ${corrugated.toLocaleString()}\nPrinted + wastage (with this entry): ${finalUsed.toLocaleString()}\nNot accounted for: ${(corrugated - finalUsed).toLocaleString()} boxes\n\nEnter the missing boxes as printed or as wastage.`;
  if (used + qtyNow + wastageNow <= corrugated + 0.0001) return "";
  if (corrugated <= 0) return "Printing cannot be reported: no Corrugation Liner quantity is reported for this job yet.";
  return `Printed + printing wastage is more than corrugated.\n\nCorrugated: ${corrugated.toLocaleString()}\nAlready printed: ${printed.toLocaleString()}\nPrinting wastage so far: ${wastage.toLocaleString()}\nBalance: ${Math.max(0, corrugated - used).toLocaleString()}\n\nYou entered: ${qtyNow.toLocaleString()} printed + ${wastageNow.toLocaleString()} wastage`;
}

/** Limit figures shown on the Printing form; undefined when not a Printing entry on an FG job. */
function printingLimitForForm(isPrinting: boolean, processing: ProductionProcessing[], production: Production | undefined, productionId: string) {
  if (!isPrinting) return undefined;
  if (!production) return null;
  return printingLimitTotals(processing, production, productionId) ?? undefined;
}

/**
 * Printing Complete: good printed qty must be at least the minimum % of corrugated.
 * Returns { ok, reason } — a non-Admin is stopped; an Admin must give a reason.
 */
function checkPrintedYield(processing: ProductionProcessing[], production: Production | undefined, productionId: string, qtyNow: number, minPercent: number, isAdmin: boolean) {
  const totals = printingLimitTotals(processing, production, productionId);
  if (!totals || totals.corrugated <= 0) return { ok: true, reason: "" };
  const printed = totals.printed + qtyNow;
  const minPrinted = totals.corrugated * minPercent / 100;
  if (printed + 0.0001 >= minPrinted) return { ok: true, reason: "" };
  const percent = Math.round(printed / totals.corrugated * 10000) / 100;
  const summary = `Printed ${printed.toLocaleString()} is ${percent}% of corrugated ${totals.corrugated.toLocaleString()}, below the minimum ${minPercent}% (${minPrinted.toLocaleString()}).`;
  if (!isAdmin) {
    alert(`${summary}\n\nOnly an Admin can mark this Printing Complete, with a reason. Save as In Progress or ask the Admin.`);
    return { ok: false, reason: "" };
  }
  const reason = (window.prompt(`${summary}\n\nAdmin: enter the reason to complete Printing anyway:`) || "").trim();
  if (reason.length < 5) {
    alert("A reason (at least 5 characters) is required to complete Printing below the minimum.");
    return { ok: false, reason: "" };
  }
  return { ok: true, reason };
}

const minPrintedPercent = (setting?: Setting) => {
  const raw = setting?.minPrintedPercentOfCorrugated;
  return raw === null || raw === undefined || raw === "" || !Number.isFinite(Number(raw)) ? 90 : Number(raw);
};

function getAuditUser(user: { id?: string; name?: string } | null | undefined) {
  return {
    id: user?.id || "system",
    name: user?.name || "System User",
  };
}

// Owner 12-Dec-2026: an Operator saving an entry is the operator. Anyone else picks the operator:
// the machine's assigned operators, or all active users with Role = Operator when none are assigned.
function useOperatorChoice(user: { id?: string; name?: string; role?: string } | null | undefined, machine: Machine | undefined) {
  const [users] = useData<User>("users", []);
  const [operatorId, setOperatorId] = useState("");
  const isOperator = String(user?.role || "") === "Operator";
  const options = useMemo(() => {
    const active = users.filter((row) => row.status !== "Inactive" && String(row.role || "") === "Operator" && String(row.name || "").trim());
    const assigned = new Set((machine?.assignedOperatorIds || []).map(String));
    const list = assigned.size ? active.filter((row) => assigned.has(String(row.id))) : active;
    return (list.length ? list : active).sort((a, b) => a.name.localeCompare(b.name)).map((row) => ({ value: String(row.id), label: row.name }));
  }, [users, machine]);
  const resolve = () => {
    if (isOperator) return getAuditUser(user);
    const option = options.find((row) => row.value === operatorId);
    return option ? { id: option.value, name: option.label } : null;
  };
  return { needsPick: !isOperator, options, operatorId, setOperatorId, resolve };
}

function OperatorPicker({ choice }: { choice: ReturnType<typeof useOperatorChoice> }) {
  if (!choice.needsPick) return null;
  return (
    <div className="order-2 flex flex-col space-y-1">
      <MandatoryLabel label="Operator" required className="font-bold text-black text-sm" />
      <Select options={choice.options} value={choice.operatorId} onChange={choice.setOperatorId} placeholder={choice.options.length ? "Select operator..." : "No users with Role = Operator"} />
    </div>
  );
}

function getProcessingBackUrl(machineId: string) {
  return machineId ? `/production/pending-machine-processing?machineId=${encodeURIComponent(machineId)}` : "/production/pending-machine-processing";
}

function LockedReportForm() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [lockedMachines] = useData<Machine>("machines", []);
  const [settingsRows] = useData<Setting>("settings", [], { cacheToLocalStorage: false });
  const [searchParams] = useSearchParams();

  const productionId = searchParams.get("productionId") || "";
  const machineId = searchParams.get("machineId") || "";
  const jobNo = searchParams.get("jobNo") || productionId;
  const machineName = searchParams.get("machineName") || machineId;
  const itemName = searchParams.get("itemName") || "";
  const erp = searchParams.get("erp") || "";
  const initialQty = searchParams.get("qty") || "";
  const initialShift = searchParams.get("shift") || "";
  const returnTo = searchParams.get("returnTo") || "";
  const operatorChoice = useOperatorChoice(user, lockedMachines.find((row) => row.id === machineId));

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [date, setDate] = useState(new Date().toISOString().split("T")[0]);
  const [shift, setShift] = useState<ShiftValue>((initialShift as ShiftValue) || "");
  const [qty, setQty] = useState(initialQty);
  const [completionStatus, setCompletionStatus] = useState<"Part" | "Full">("Full");
  const [wastageDraft, setWastageDraft] = useState<CorrugationWastageDraft>({ ...EMPTY_CORRUGATION_WASTAGE_DRAFT });
  const [printingWastageDraft, setPrintingWastageDraft] = useState<PrintingWastageDraft>({ ...EMPTY_PRINTING_WASTAGE_DRAFT });
  const [printingMachine, setPrintingMachine] = useState(""); // which printer (Printing machine only, mandatory)
  const [productions] = useData<Production>("productions", []);
  const [processing] = useData<ProductionProcessing>("production_processing", []);
  const [phpJobs, setPhpJobs] = useData<Production>("php_job_master", [], { firmScope: "all", storageKey: "php-job-master-all-firms" });
  const [plateJobs, setPlateJobs] = useData<Production>("plate_job_master", [], { firmScope: "all", storageKey: "plate-job-master-all-firms" });
  const allProductions = useMemo(() => {
    const linkedPhpIds = new Set(productions.map((row) => String(row.phpScheduledJobId || "")).filter(Boolean));
    const linkedPlateIds = new Set(productions.map((row) => String(row.plateScheduledJobId || "")).filter(Boolean));
    return [...productions,
      ...phpJobs.filter((job) => !linkedPhpIds.has(String(job.id))).map((job) => ({ ...job, itemSource: "PHP" as const })),
      ...plateJobs.filter((job) => !linkedPlateIds.has(String(job.id))).map((job) => ({ ...job, itemSource: "PLATE" as const }))];
  }, [plateJobs, phpJobs, productions]);
  const selectedProduction = allProductions.find((production) => production.id === productionId);
  const requiresCompletionStatus = usesPartFullProgress(machineName);
  const isCorrugationLiner = normalizeMachineName(machineName) === "Corrugation Liner";
  const isPrinting = normalizeMachineName(machineName) === "Printing";
  const isFullReport = completionStatus === "Full";
  const showCorrugationWastage = isCorrugationLiner && isFullReport;
  const showPrintingWastage = isPrinting && isFullReport;
  const { usageMap: materialUsageMap, issuedProductionIds, loading: materialUsageLoading } = useProductionMaterialUsage();
  const materialIssueBlocked = (isPrinting || isCorrugationLiner) &&
    (materialUsageLoading || !hasProductionMaterialUsage(productionId, materialUsageMap));
  const materialIssueMessage = issuedProductionIds.has(productionId) ? materialReturnedMessage(isCorrugationLiner ? "Corrugation Liner" : "Printing") : materialNeededMessage(isCorrugationLiner ? "Corrugation Liner" : "Printing");
  const plannedQty = Number(selectedProduction?.qty || 0);
  const alreadyCompletedQty = processing
    .filter((entry) => entry.productionId === productionId && normalizeMachineName(entry.machineName) === normalizeMachineName(machineName))
    .reduce((sum, entry) => sum + Number(entry.qty || 0), 0);
  // All Corrugation Liner entries of the job (In Progress and Complete) plus this one.
  const fullCorrugationQty = processing
    .filter((entry) => entry.productionId === productionId && normalizeMachineName(entry.machineName) === "Corrugation Liner")
    .reduce((sum, entry) => sum + Number(entry.qty || 0), 0) + (isCorrugationLiner && isFullReport ? Number(qty || 0) : 0);
  const automaticNoHisab = useMemo(() => {
    if (!showCorrugationWastage || !selectedProduction) return 0;
    const values = buildCorrugationWastageValues(wastageDraft, selectedProduction);
    return getAutomaticNoHisabKg({
      actualPaperUsedKg: materialUsageMap.get(selectedProduction.id) ?? selectedProduction.actualPaperUsed,
      requiredReelKg: selectedProduction.totalPaperWeight,
      planQuantity: selectedProduction.qty || selectedProduction.plannedQty,
      fullCorrugationQty,
      ...values,
    }).noHisabKg;
  }, [fullCorrugationQty, materialUsageMap, selectedProduction, showCorrugationWastage, wastageDraft]);

  useEffect(() => {
    if (completionStatus !== "Full") {
      setWastageDraft({ ...EMPTY_CORRUGATION_WASTAGE_DRAFT });
      setPrintingWastageDraft({ ...EMPTY_PRINTING_WASTAGE_DRAFT });
    }
  }, [completionStatus]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (materialIssueBlocked) {
      alert(materialUsageLoading ? "Checking issued material. Please wait." : materialIssueMessage);
      return;
    }

    const missing: string[] = [];
    if (isMandatoryField("production_processing_form", "date") && !date) missing.push("Date");
    if (isMandatoryField("production_processing_form", "shift") && !shift) missing.push("Shift");
    if (isMandatoryField("production_processing_form", "qty") && !qty) missing.push("Quantity");
    if (!productionId) missing.push("Job No");
    if (!machineId) missing.push("Machine");
    if (isPrinting && !printingMachine) missing.push("Printing Machine");

    if (missing.length) {
      alert(`Please fill mandatory fields: ${missing.join(", ")}`);
      return;
    }

    const qtyNumber = Number(qty);
    if (!Number.isFinite(qtyNumber) || qtyNumber <= 0) {
      alert("Please enter a quantity greater than 0.");
      return;
    }
    if (isPrinting) {
      const overMessage = printingOverCorrugationMessage(processing, selectedProduction, productionId, qtyNumber, showPrintingWastage ? printingWastageBoxes(buildPrintingWastageValues(printingWastageDraft)) : 0, completionStatus === "Full");
      if (overMessage) { alert(overMessage); return; }
    }
    let lowYieldReason = "";
    if (isPrinting && completionStatus === "Full") {
      const yieldCheck = checkPrintedYield(processing, selectedProduction, productionId, qtyNumber, minPrintedPercent(settingsRows[0]), user?.role === "Admin");
      if (!yieldCheck.ok) return;
      lowYieldReason = yieldCheck.reason;
    }
    if (requiresCompletionStatus && completionStatus === "Full" && selectedProduction &&
        !confirmCompleteBelowPlan(plannedQty, alreadyCompletedQty, qtyNumber)) {
      return;
    }

    const auditUser = getAuditUser(user);
    const operator = operatorChoice.resolve();
    if (!operator) { alert("Please select the Operator."); return; }
    const newEntry: ProductionProcessing = {
      id: crypto.randomUUID(),
      productionId,
      jobNo,
      machineId,
      machineName: normalizeMachineName(machineName),
      shift: shift as "Day" | "Night",
      qty: qtyNumber,
      operatorId: operator.id,
      operatorName: operator.name,
      date,
      ...(requiresCompletionStatus ? { completionStatus } : {}),
      updatedBy: auditUser.name,
      updateTimestamp: new Date().toISOString(),
      orderFirmId: selectedProduction?.orderFirmId,
      sourceFirmId: selectedProduction?.sourceFirmId,
      destinationFirmId: selectedProduction?.destinationFirmId,
      interFirmFlow: selectedProduction?.interFirmFlow,
      itemName: itemName || undefined,
      erp: erp || undefined,
      ...(showCorrugationWastage ? buildCorrugationWastageValues(wastageDraft, selectedProduction) : {}),
      ...(showPrintingWastage ? buildPrintingWastageValues(printingWastageDraft) : {}),
      ...(isPrinting ? { printingMachine } : {}),
      ...(lowYieldReason ? { lowYieldReason } : {}),
    };

    setIsSubmitting(true);
    try {
      const token = window.localStorage.getItem("authToken") || "";
      const response = await fetch("/api/production-processing", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(newEntry),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || "Failed to submit report");
      }

      const result = await response.json().catch(() => ({}));
      if (result.warning) alert(result.warning);
      window.dispatchEvent(new CustomEvent("sync-data-production_processing"));
      window.dispatchEvent(new CustomEvent("sync-data-productions"));
      const destination = getProcessingBackUrl(machineId);
      navigate(destination, {
        replace: true,
        state: {
          successMessage: `Processing saved successfully. Job No: ${jobNo || productionId} \u2022 Machine: ${machineName || machineId} \u2022 Quantity: ${qtyNumber}`,
        },
      });
    } catch (error) {
      console.error("Failed to submit processing report:", error);
      alert((error as Error).message || "Failed to submit report. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="pb-4 border-b border-black">
        <h2 className="text-xl font-bold text-black uppercase tracking-tight">Production Reporting Form</h2>
      </div>

      <div className="bg-white p-6 rounded shadow-sm border border-black">
        <form onSubmit={handleSubmit} className="space-y-4">
          {materialIssueBlocked ? (
            <div className="rounded border border-amber-700 bg-amber-50 p-3 text-sm font-bold text-amber-800">
              {materialUsageLoading ? "Checking issued material..." : materialIssueMessage}
            </div>
          ) : null}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="order-1 flex flex-col space-y-1">
              <MandatoryLabel label="Date" required className="font-bold text-black text-sm" />
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600"
              />
            </div>

            <div className="order-3 flex flex-col space-y-1 md:col-span-2">
              <MandatoryLabel label="Job No" required className="font-bold text-black text-sm" />
              <div className="border-2 border-black rounded bg-slate-100 p-2 text-sm font-bold text-black">{jobNo || "-"}</div>
              {erp || itemName ? (
                <div className="text-[11px] font-bold text-slate-600">
                  {[erp, itemName].filter(Boolean).join(" | ")}
                </div>
              ) : null}
            </div>

            <div className={`order-4 flex flex-col space-y-1 ${requiresCompletionStatus ? "" : "md:col-span-2"}`}>
              <MandatoryLabel label="Machine" required className="font-bold text-black text-sm" />
              <div className="border-2 border-black rounded bg-slate-100 p-2 text-sm font-bold text-black">{normalizeMachineName(machineName) || "-"}</div>
            </div>

            <OperatorPicker choice={operatorChoice} />

            <div className="order-2 flex flex-col space-y-1">
              <MandatoryLabel label="Shift" required className="font-bold text-black text-sm" />
              <select
                value={shift}
                onChange={(e) => setShift(e.target.value as ShiftValue)}
                className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 font-medium"
                required
              >
                <option value="" disabled>
                  Select shift...
                </option>
                <option value="Day">Day</option>
                <option value="Night">Night</option>
              </select>
            </div>

            {requiresCompletionStatus ? (
              <div className="order-5 flex flex-col space-y-1">
                <MandatoryLabel label="Completion" required className="font-bold text-black text-sm" />
                <select
                  value={completionStatus}
                  onChange={(e) => setCompletionStatus(e.target.value as "Part" | "Full")}
                  required
                  className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 font-medium"
                >
                  <option value="Part">In Progress</option>
                  <option value="Full">Complete</option>
                </select>
              </div>
            ) : null}

            <ProcessingQtyFields
              plannedQty={selectedProduction ? plannedQty : null}
              alreadyCompletedQty={selectedProduction ? alreadyCompletedQty : null}
              printingLimit={printingLimitForForm(isPrinting, processing, selectedProduction, productionId)}
              wastageNow={showPrintingWastage ? printingWastageBoxes(buildPrintingWastageValues(printingWastageDraft)) : 0}
              printingComplete={isPrinting && completionStatus === "Full"}
              qty={qty}
              onQtyChange={setQty}
            />
            {showCorrugationWastage ? (
              <div className="order-7 space-y-2 rounded border-2 border-black bg-slate-50 p-3 md:col-span-2">
                <h4 className="text-xs font-black uppercase text-indigo-700">Corrugation Liner Wastage</h4>
                <CorrugationWastageFields
                  draft={wastageDraft}
                  production={selectedProduction}
                  onChange={(key, value) => setWastageDraft((current) => ({ ...current, [key]: value }))}
                />
              </div>
            ) : null}
            {isPrinting ? (
              <div className="order-6 space-y-1">
                <label className="block text-sm font-bold text-black">Printing Machine <span className="text-red-600">*</span></label>
                <select value={printingMachine} onChange={(event) => setPrintingMachine(event.target.value)} className={`w-full rounded border-2 px-3 py-2 text-sm font-semibold ${printingMachine ? "border-black bg-white" : "border-red-600 bg-red-50"}`}>
                  <option value="">Select printer...</option>
                  {PRINTING_MACHINES.map((name) => <option key={name} value={name}>{name}</option>)}
                </select>
              </div>
            ) : null}
            {showPrintingWastage ? (
              <div className="order-7 space-y-2 rounded border-2 border-black bg-slate-50 p-3 md:col-span-2">
                <h4 className="text-xs font-black uppercase text-indigo-700">Printing Wastage</h4>
                <PrintingWastageFields
                  draft={printingWastageDraft}
                  onChange={(key, value) => setPrintingWastageDraft((current) => ({ ...current, [key]: value }))}
                />
              </div>
            ) : null}
          </div>

          <div className="flex space-x-3 pt-4 border-t border-black">
            <button
              type="submit"
              disabled={isSubmitting || materialIssueBlocked}
              className="bg-emerald-600 text-white px-8 py-2 rounded font-bold border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none transition-all min-w-[120px] disabled:cursor-not-allowed disabled:bg-slate-400 disabled:shadow-none"
            >
              {isSubmitting ? <Spinner size={20} className="text-white" /> : "Save"}
            </button>
            <button
              type="button"
              onClick={() => navigate(returnTo || getProcessingBackUrl(machineId))}
              className="bg-white text-black border-2 border-black px-8 py-2 rounded font-bold hover:bg-slate-50 transition shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none"
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function FullReportForm() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [settingsRows] = useData<Setting>("settings", [], { cacheToLocalStorage: false });
  const [searchParams] = useSearchParams();
  const initialProductionId = searchParams.get("productionId") || "";
  const initialMachineId = searchParams.get("machineId") || "";
  const initialQty = searchParams.get("qty") || "";
  const initialShift = searchParams.get("shift") || "";
  const lockMachine = searchParams.get("lockMachine") === "1";
  const lockJob = searchParams.get("lockJob") === "1";
  
  const [productions] = useData<Production>("productions", []);
  const [phpJobs] = useData<Production>("php_job_master", [], { firmScope: "all", storageKey: "php-job-master-all-firms" });
  const [plateJobs] = useData<Production>("plate_job_master", [], { firmScope: "all", storageKey: "plate-job-master-all-firms" });
  const [machines] = useData<Machine>("machines", []);
  const [processing, setProcessing] = useData<ProductionProcessing>("production_processing", []);
  const { usageMap: materialUsageMap, issuedProductionIds, loading: materialUsageLoading } = useProductionMaterialUsage();

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [date, setDate] = useState(new Date().toISOString().split("T")[0]);
  const [productionId, setProductionId] = useState(initialProductionId);
  const [machineId, setMachineId] = useState(initialMachineId);
  const [shift, setShift] = useState<ShiftValue>((initialShift as ShiftValue) || "");
  const [qty, setQty] = useState<string>(initialQty);
  const [completionStatus, setCompletionStatus] = useState<"Part" | "Full">("Full");
  const [wastageDraft, setWastageDraft] = useState<CorrugationWastageDraft>({ ...EMPTY_CORRUGATION_WASTAGE_DRAFT });
  const [printingWastageDraft, setPrintingWastageDraft] = useState<PrintingWastageDraft>({ ...EMPTY_PRINTING_WASTAGE_DRAFT });
  const [printingMachine, setPrintingMachine] = useState(""); // which printer (Printing machine only, mandatory)
  const allProductions = useMemo(() => {
    const linkedPhpIds = new Set(productions.map((row) => String(row.phpScheduledJobId || "")).filter(Boolean));
    const linkedPlateIds = new Set(productions.map((row) => String(row.plateScheduledJobId || "")).filter(Boolean));
    return [...productions,
      ...phpJobs.filter((job) => !linkedPhpIds.has(String(job.id))).map((job) => ({ ...job, itemSource: "PHP" as const })),
      ...plateJobs.filter((job) => !linkedPlateIds.has(String(job.id))).map((job) => ({ ...job, itemSource: "PLATE" as const }))];
  }, [plateJobs, phpJobs, productions]);

  const jobOptions = useMemo(() => {
    // Closed jobs (incl. every job dated before 17-Nov-2026, bulk-closed on 21-Nov) are
    // not offered, so no new FG is reported on them. The job this form was opened for
    // stays in the list.
    return allProductions
      .filter(p => p.status !== "Cancelled" && (!isProductionClosed(p as any) || p.id === initialProductionId))
      .map(p => ({
        value: p.id,
        label: `Job: ${displayJobNo(String(p.jobCardNo || "").trim() || p.transactionNo)} (Qty: ${p.qty})`
      }));
  }, [allProductions, initialProductionId]);

  const machineOptions = useMemo(() => {
    return [...machines]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(m => ({ value: m.id, label: normalizeMachineName(m.name) }));
  }, [machines]);

  const selectedProduction = useMemo(() => allProductions.find((production) => production.id === productionId), [allProductions, productionId]);

  const selectedMachine = useMemo(
    () => machines.find((machine) => machine.id === machineId),
    [machineId, machines]
  );
  const operatorChoice = useOperatorChoice(user, selectedMachine);
  const requiresCompletionStatus = usesPartFullProgress(selectedMachine?.name);
  const isCorrugationLiner = normalizeMachineName(selectedMachine?.name) === "Corrugation Liner";
  const isPrinting = normalizeMachineName(selectedMachine?.name) === "Printing";
  const isFullReport = completionStatus === "Full";
  const showCorrugationWastage = isCorrugationLiner && isFullReport;
  const showPrintingWastage = isPrinting && isFullReport;
  // Same "No Hisab" kg calculation as the quick (locked) entry form.
  // All Corrugation Liner entries of the job (In Progress and Complete) plus this one.
  const fullCorrugationQty = processing
    .filter((entry) => entry.productionId === productionId && normalizeMachineName(entry.machineName) === "Corrugation Liner")
    .reduce((sum, entry) => sum + Number(entry.qty || 0), 0) + (isCorrugationLiner && isFullReport ? Number(qty || 0) : 0);
  const automaticNoHisab = useMemo(() => {
    if (!showCorrugationWastage || !selectedProduction) return 0;
    const values = buildCorrugationWastageValues(wastageDraft, selectedProduction);
    return getAutomaticNoHisabKg({
      actualPaperUsedKg: materialUsageMap.get(selectedProduction.id) ?? selectedProduction.actualPaperUsed,
      requiredReelKg: selectedProduction.totalPaperWeight,
      planQuantity: selectedProduction.qty || selectedProduction.plannedQty,
      fullCorrugationQty,
      ...values,
    }).noHisabKg;
  }, [fullCorrugationQty, materialUsageMap, selectedProduction, showCorrugationWastage, wastageDraft]);
  const materialIssueBlocked = (isPrinting || isCorrugationLiner) &&
    (materialUsageLoading || !hasProductionMaterialUsage(productionId, materialUsageMap));
  const materialIssueMessage = issuedProductionIds.has(productionId) ? materialReturnedMessage(isCorrugationLiner ? "Corrugation Liner" : "Printing") : materialNeededMessage(isCorrugationLiner ? "Corrugation Liner" : "Printing");

  const qtyContext = useMemo(() => {
    if (!selectedProduction || !selectedMachine) {
      return null;
    }

    const plannedQty = Number(selectedProduction.qty || 0);
    const normalizedMachineName = normalizeMachineName(selectedMachine.name);
    const alreadyProcessedQty = processing
      .filter(
        (entry) =>
          entry.productionId === selectedProduction.id &&
          normalizeMachineName(entry.machineName) === normalizedMachineName
      )
      .reduce((sum, entry) => sum + Number(entry.qty || 0), 0);
    const pendingQty = Math.max(0, plannedQty - alreadyProcessedQty);

    return {
      plannedQty,
      normalizedMachineName,
      alreadyProcessedQty,
      pendingQty,
    };
  }, [processing, selectedMachine, selectedProduction]);

  useEffect(() => {
    if (initialQty) return;
    if (!qtyContext || qty) return;
    if (qtyContext.pendingQty <= 0) return;
    setQty(String(qtyContext.pendingQty));
  }, [initialQty, qty, qtyContext]);

  useEffect(() => {
    if (completionStatus !== "Full") {
      setWastageDraft({ ...EMPTY_CORRUGATION_WASTAGE_DRAFT });
      setPrintingWastageDraft({ ...EMPTY_PRINTING_WASTAGE_DRAFT });
    }
  }, [completionStatus]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (materialIssueBlocked) {
      alert(materialUsageLoading ? "Checking issued material. Please wait." : materialIssueMessage);
      return;
    }

    const missing: string[] = [];
    if (isMandatoryField("production_processing_form", "date") && !date) missing.push("Date");
    if (isMandatoryField("production_processing_form", "productionId") && !productionId) missing.push("Job No");
    if (isMandatoryField("production_processing_form", "machineId") && !machineId) missing.push("Machine");
    if (isMandatoryField("production_processing_form", "shift") && !shift) missing.push("Shift");
    if (isMandatoryField("production_processing_form", "qty") && !qty) missing.push("Quantity");
    if (isPrinting && !printingMachine) missing.push("Printing Machine");

    if (missing.length) {
      alert(`Please fill mandatory fields: ${missing.join(", ")}`);
      return;
    }

    if (!selectedProduction || !selectedMachine) return;

    const qtyNumber = Number(qty);
    if (!Number.isFinite(qtyNumber) || qtyNumber <= 0) {
      alert("Please enter a quantity greater than 0.");
      return;
    }
    if (isPrinting) {
      const overMessage = printingOverCorrugationMessage(processing, selectedProduction, productionId, qtyNumber, showPrintingWastage ? printingWastageBoxes(buildPrintingWastageValues(printingWastageDraft)) : 0, completionStatus === "Full");
      if (overMessage) { alert(overMessage); return; }
    }
    let lowYieldReason = "";
    if (isPrinting && completionStatus === "Full") {
      const yieldCheck = checkPrintedYield(processing, selectedProduction, productionId, qtyNumber, minPrintedPercent(settingsRows[0]), user?.role === "Admin");
      if (!yieldCheck.ok) return;
      lowYieldReason = yieldCheck.reason;
    }
    if (requiresCompletionStatus && completionStatus === "Full" && qtyContext &&
        !confirmCompleteBelowPlan(qtyContext.plannedQty, qtyContext.alreadyProcessedQty, qtyNumber)) {
      return;
    }

    const normalizedMachineName = qtyContext?.normalizedMachineName ?? normalizeMachineName(selectedMachine.name);
    const auditUser = getAuditUser(user);
    const operator = operatorChoice.resolve();
    if (!operator) { alert("Please select the Operator."); return; }

    setIsSubmitting(true);
    try {
      const newEntry: ProductionProcessing = {
        id: crypto.randomUUID(),
        productionId,
        jobNo: selectedProduction.jobCardNo || selectedProduction.transactionNo,
        machineId,
        machineName: normalizedMachineName,
        shift: shift as "Day" | "Night",
        qty: qtyNumber,
        operatorId: operator.id,
        operatorName: operator.name,
        date,
        ...(requiresCompletionStatus ? { completionStatus } : {}),
        updatedBy: auditUser.name,
        updateTimestamp: new Date().toISOString(),
        orderFirmId: selectedProduction.orderFirmId,
        sourceFirmId: selectedProduction.sourceFirmId,
        destinationFirmId: selectedProduction.destinationFirmId,
        interFirmFlow: selectedProduction.interFirmFlow,
        ...(showCorrugationWastage ? { ...buildCorrugationWastageValues(wastageDraft, selectedProduction), noHisabKg: automaticNoHisab } : {}),
        ...(showPrintingWastage ? buildPrintingWastageValues(printingWastageDraft) : {}),
        ...(isPrinting ? { printingMachine } : {}),
        ...(lowYieldReason ? { lowYieldReason } : {}),
      };

      await setProcessing((prev) => [...prev, newEntry]);
      window.dispatchEvent(new CustomEvent("sync-data-production_processing"));
      window.dispatchEvent(new CustomEvent("sync-data-productions"));
      navigate(getProcessingBackUrl(initialMachineId));
    } catch (error) {
      console.error("Failed to submit processing report:", error);
      alert((error as Error).message || "Failed to submit report. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="pb-4 border-b border-black">
        <h2 className="text-xl font-bold text-black uppercase tracking-tight">Production Reporting Form</h2>
      </div>

      <div className="bg-white p-6 rounded shadow-sm border border-black">
        <form onSubmit={handleSubmit} className="space-y-4">
          {materialIssueBlocked ? (
            <div className="rounded border border-amber-700 bg-amber-50 p-3 text-sm font-bold text-amber-800">
              {materialUsageLoading ? "Checking issued material..." : materialIssueMessage}
            </div>
          ) : null}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="order-1 flex flex-col space-y-1">
              <MandatoryLabel label="Date" required className="font-bold text-black text-sm" />
              <input 
                type="date" 
                value={date} 
                onChange={(e) => setDate(e.target.value)} 
                required 
                className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600" 
              />
            </div>

            <div className="order-3 flex flex-col space-y-1 md:col-span-2">
              <MandatoryLabel label="Job No" required className="font-bold text-black text-sm" />
              <Select 
                value={productionId} 
                onChange={setProductionId} 
                options={jobOptions} 
                placeholder="Select Job..." 
                required 
                disabled={lockJob && !!initialProductionId}
              />
              {lockJob && !!initialProductionId ? (
                <div className="text-[11px] font-bold text-slate-600">Job No is locked for this report.</div>
              ) : null}
            </div>

            <div className={`order-4 flex flex-col space-y-1 ${requiresCompletionStatus ? "" : "md:col-span-2"}`}>
              <MandatoryLabel label="Machine" required className="font-bold text-black text-sm" />
              <Select 
                value={machineId} 
                onChange={setMachineId} 
                options={machineOptions} 
                placeholder="Select Machine..." 
                required 
                disabled={lockMachine && !!initialMachineId}
              />
              {lockMachine && !!initialMachineId ? (
                <div className="text-[11px] font-bold text-slate-600">Machine is locked for this report.</div>
              ) : null}
            </div>

            <OperatorPicker choice={operatorChoice} />

            <div className="order-2 flex flex-col space-y-1">
              <MandatoryLabel label="Shift" required className="font-bold text-black text-sm" />
              <select
                value={shift}
                onChange={(e) => setShift(e.target.value as ShiftValue)}
                className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 font-medium"
                required
              >
                <option value="" disabled>
                  Select shift...
                </option>
                <option value="Day">Day</option>
                <option value="Night">Night</option>
              </select>
            </div>

            {requiresCompletionStatus ? (
              <div className="order-5 flex flex-col space-y-1">
                <MandatoryLabel label="Completion" required className="font-bold text-black text-sm" />
                <select
                  value={completionStatus}
                  onChange={(e) => setCompletionStatus(e.target.value as "Part" | "Full")}
                  required
                  className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 font-medium"
                >
                  <option value="Part">In Progress</option>
                  <option value="Full">Complete</option>
                </select>
              </div>
            ) : null}

            <ProcessingQtyFields
              plannedQty={qtyContext ? qtyContext.plannedQty : null}
              alreadyCompletedQty={qtyContext ? qtyContext.alreadyProcessedQty : null}
              printingLimit={printingLimitForForm(isPrinting, processing, selectedProduction, productionId)}
              wastageNow={showPrintingWastage ? printingWastageBoxes(buildPrintingWastageValues(printingWastageDraft)) : 0}
              printingComplete={isPrinting && completionStatus === "Full"}
              qty={qty}
              onQtyChange={setQty}
            />
            {showCorrugationWastage ? (
              <div className="order-7 space-y-2 rounded border-2 border-black bg-slate-50 p-3 md:col-span-2">
                <h4 className="text-xs font-black uppercase text-indigo-700">Corrugation Liner Wastage</h4>
                <CorrugationWastageFields
                  draft={wastageDraft}
                  production={selectedProduction}
                  onChange={(key, value) => setWastageDraft((current) => ({ ...current, [key]: value }))}
                  automaticNoHisabKg={automaticNoHisab}
                />
              </div>
            ) : null}
            {isPrinting ? (
              <div className="order-6 space-y-1">
                <label className="block text-sm font-bold text-black">Printing Machine <span className="text-red-600">*</span></label>
                <select value={printingMachine} onChange={(event) => setPrintingMachine(event.target.value)} className={`w-full rounded border-2 px-3 py-2 text-sm font-semibold ${printingMachine ? "border-black bg-white" : "border-red-600 bg-red-50"}`}>
                  <option value="">Select printer...</option>
                  {PRINTING_MACHINES.map((name) => <option key={name} value={name}>{name}</option>)}
                </select>
              </div>
            ) : null}
            {showPrintingWastage ? (
              <div className="order-7 space-y-2 rounded border-2 border-black bg-slate-50 p-3 md:col-span-2">
                <h4 className="text-xs font-black uppercase text-indigo-700">Printing Wastage</h4>
                <PrintingWastageFields
                  draft={printingWastageDraft}
                  onChange={(key, value) => setPrintingWastageDraft((current) => ({ ...current, [key]: value }))}
                />
              </div>
            ) : null}
          </div>

          <div className="flex space-x-3 pt-4 border-t border-black">
            <button 
              type="submit" 
              disabled={isSubmitting || materialIssueBlocked}
              className="bg-emerald-600 text-white px-8 py-2 rounded font-bold border-2 border-black shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none transition-all min-w-[120px] disabled:cursor-not-allowed disabled:bg-slate-400 disabled:shadow-none"
            >
              {isSubmitting ? <Spinner size={20} className="text-white" /> : "Save"}
            </button>
            <button 
              type="button" 
              onClick={() => navigate(getProcessingBackUrl(initialMachineId))} 
              className="bg-white text-black border-2 border-black px-8 py-2 rounded font-bold hover:bg-slate-50 transition shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none"
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ProductionProcessingForm() {
  const [searchParams] = useSearchParams();
  const isLockedFastPath =
    searchParams.get("lockJob") === "1" &&
    searchParams.get("lockMachine") === "1" &&
    Boolean(searchParams.get("productionId")) &&
    Boolean(searchParams.get("machineId"));

  return isLockedFastPath ? <LockedReportForm /> : <FullReportForm />;
}
