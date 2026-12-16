import { displayJobNo } from "../lib/jobNumber";
import { MachineTabs } from "../components/MachineTabs";
import { getUserVisibleMachineNames } from "../lib/userMachineAccess";
import React, { useEffect, useMemo, useState } from "react";
import { Select } from "../components/Select";
import { ClientPagination } from "../components/ClientPagination";
import { useClientPagination } from "../hooks/useClientPagination";
import { useData } from "../hooks/useData";
import { Firm, Machine, OrderSchedule, Production, ProductionProcessing } from "../types";
import { Pencil, Save, Search, Trash2, X } from "lucide-react";
import { TableControls } from "../components/TableControls";
import { useNavigate, useSearchParams } from "react-router-dom";
import { formatDate } from "../lib/serial";
import { normalizeMachineName } from "../lib/productionMachineNames";
import { completionStatusLabel, usesPartFullProgress } from "../lib/productionProcessingProgress";
import { useAuth } from "../auth/AuthContext";
import { canManageMasterRecords } from "../lib/masterPermissions";
import { CorrugationWastageFields } from "../components/CorrugationWastageFields";
import { buildCorrugationWastageValues, EMPTY_CORRUGATION_WASTAGE_DRAFT, wastageDraftFromEntry, type CorrugationWastageDraft } from "../lib/corrugationWastage";
import { PrintingWastageFields } from "../components/PrintingWastageFields";
import { buildPrintingWastageValues, EMPTY_PRINTING_WASTAGE_DRAFT, printingWastageDraftFromEntry, type PrintingWastageDraft } from "../lib/printingWastage";
import { FirmFilterNoLabel as FirmFilter } from "../components/FirmFilterNoLabel";
import { getFirmDisplayName, getFirmDisplayNameById } from "../lib/firmDisplay";
import { rowSearchText, searchWords } from "../lib/tableSearch";
import { SortHeader, useTableSort } from "../lib/tableSort";
import { PRINTING_MACHINES } from "../lib/printingMachines";

type EditDraft = {
  date: string;
  productionId: string;
  machineId: string;
  shift: "" | "Day" | "Night";
  qty: string;
  printingMachine: string;
  wastage: CorrugationWastageDraft;
  printingWastage: PrintingWastageDraft;
};

const blankDraft: EditDraft = {
  date: "",
  productionId: "",
  machineId: "",
  shift: "",
  qty: "",
  printingMachine: "",
  wastage: { ...EMPTY_CORRUGATION_WASTAGE_DRAFT },
  printingWastage: { ...EMPTY_PRINTING_WASTAGE_DRAFT },
};

const ZERO_CORRUGATION_WASTAGE_VALUES = buildCorrugationWastageValues(EMPTY_CORRUGATION_WASTAGE_DRAFT, null);
const ZERO_PRINTING_WASTAGE_VALUES = buildPrintingWastageValues(EMPTY_PRINTING_WASTAGE_DRAFT);

export function ProductionProcessingMaster() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canManage = canManageMasterRecords(user?.role);
  const [processing, setProcessing] = useData<ProductionProcessing>("production_processing", []);
  const [productions] = useData<Production>("productions", []);
  const [phpJobs, setPhpJobs] = useData<Production>("php_job_master", [], { firmScope: "all", storageKey: "php-job-master-all-firms" });
  const [plateJobs, setPlateJobs] = useData<Production>("plate_job_master", [], { firmScope: "all", storageKey: "plate-job-master-all-firms" });
  const [machines] = useData<Machine>("machines", []);
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  const [schedules] = useData<OrderSchedule>("orders_schedule", [], { firmScope: "all" });
  const scheduleById = useMemo(() => new Map(schedules.map((schedule) => [String(schedule.id), schedule])), [schedules]);
  // Order schedule of a report's job (blank when the job has none).
  const scheduleOfReport = (report: ProductionProcessing) => scheduleById.get(String(jobById.get(report.productionId)?.scheduleId || ""));
  const firmSelectOptions = useMemo(() => firms.map((firm) => ({ value: firm.id, label: getFirmDisplayName(firm) })).sort((a, b) => a.label.localeCompare(b.label)), [firms]);
  const [searchTerm, setSearchTerm] = useState("");
  const [firmFilter, setFirmFilter] = useState("");
  const [machineTab, setMachineTab] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [printerFilter, setPrinterFilter] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<EditDraft>(blankDraft);

  const productionOptions = useMemo(() => {
    return [...productions]
      .filter((production) => production.status !== "Cancelled")
      .sort((a, b) => String(b.transactionNo || "").localeCompare(String(a.transactionNo || ""), undefined, { numeric: true, sensitivity: "base" }))
      .map((production) => ({
        value: production.id,
        label: `${displayJobNo(String(production.jobCardNo || "").trim() || production.transactionNo)} (Qty: ${production.qty})`,
      }));
  }, [productions]);

  const machineOptions = useMemo(() => {
    return [...machines]
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
      .map((machine) => ({ value: machine.id, label: normalizeMachineName(machine.name) }));
  }, [machines]);

  const startEdit = (item: ProductionProcessing) => {
    setDeletingId(null);
    setEditingId(item.id);
    setEditDraft({
      date: String(item.date || "").slice(0, 10),
      productionId: item.productionId || "",
      machineId: item.machineId || "",
      shift: (item.shift as "Day" | "Night") || "Day",
      qty: String(item.qty || ""),
      printingMachine: item.printingMachine || "",
      wastage: wastageDraftFromEntry(item),
      printingWastage: printingWastageDraftFromEntry(item),
    });
  };

  // Opened from Manufacturing Journal with ?edit=<entry id>: open that entry for editing.
  const [routeParams] = useSearchParams();
  const routeEditId = routeParams.get("edit") || "";
  const [routeEditDone, setRouteEditDone] = useState(false);
  useEffect(() => {
    if (!routeEditId || routeEditDone) return;
    const item = processing.find((entry) => entry.id === routeEditId);
    if (!item) return;
    setRouteEditDone(true);
    setSearchTerm(String(item.jobNo || ""));
    startEdit(item);
  }, [routeEditId, routeEditDone, processing]);

  const cancelEdit = () => {
    setEditingId(null);
    setEditDraft(blankDraft);
  };

  const handleSaveEdit = async (id: string) => {
    const selectedProduction = productions.find((production) => production.id === editDraft.productionId);
    const selectedMachine = machines.find((machine) => machine.id === editDraft.machineId);
    const qtyNumber = Number(editDraft.qty);

    if (!editDraft.date || !selectedProduction || !selectedMachine || !editDraft.shift) {
      alert("Please fill Date, Job No, Machine, and Shift before saving.");
      return;
    }

    if (!Number.isFinite(qtyNumber) || qtyNumber <= 0) {
      alert("Please enter a quantity greater than 0.");
      return;
    }

    const normalizedMachineName = normalizeMachineName(selectedMachine.name);
    if (normalizedMachineName === "Printing" && !editDraft.printingMachine) {
      alert("Please select the Printing Machine before saving.");
      return;
    }
    const auditUserName = user?.name || "System User";
    const timestamp = new Date().toISOString();

    try {
      await setProcessing((prev) =>
        prev.map((item) => {
          if (item.id !== id) return item;
          const savedCompletionStatus = item.completionStatus || "Full";
          const savesWastage = savedCompletionStatus === "Full";

          return {
                ...item,
                date: editDraft.date,
                productionId: selectedProduction.id,
                jobNo: selectedProduction.jobCardNo || selectedProduction.transactionNo,
                machineId: selectedMachine.id,
                machineName: normalizedMachineName,
                ...(usesPartFullProgress(normalizedMachineName)
                  ? { completionStatus: item.completionStatus || "Full" as const }
                  : {}),
                shift: editDraft.shift as "Day" | "Night",
                qty: qtyNumber,
                printingMachine: normalizedMachineName === "Printing" ? editDraft.printingMachine : "",
                ...ZERO_CORRUGATION_WASTAGE_VALUES,
                ...ZERO_PRINTING_WASTAGE_VALUES,
                ...(normalizedMachineName === "Corrugation Liner" && savesWastage
                  ? buildCorrugationWastageValues(editDraft.wastage, selectedProduction)
                  : {}),
                ...(normalizedMachineName === "Printing" && savesWastage
                  ? buildPrintingWastageValues(editDraft.printingWastage)
                  : {}),
                erp: selectedProduction.erpCode || item.erp,
                updatedBy: auditUserName,
                updateTimestamp: timestamp,
              };
        })
      );
      window.dispatchEvent(new CustomEvent("sync-data-productions"));
      cancelEdit();
    } catch (error) {
      alert(error instanceof Error ? error.message : "Failed to save report");
    }
  };

  const handleDelete = async (id: string) => {
    if (deletingId !== id) {
      setDeletingId(id);
      setEditingId(null);
      setTimeout(() => setDeletingId(null), 3000);
      return;
    }
    try {
      await setProcessing((prev) => prev.filter((p) => p.id !== id));
      window.dispatchEvent(new CustomEvent("sync-data-productions"));
      setDeletingId(null);
    } catch (error) {
      alert(error instanceof Error ? error.message : "Failed to delete report");
    }
  };

  // First job per id across productions, PHP and plate jobs (same pick as the
  // earlier list search), built once.
  const jobById = useMemo(() => {
    const map = new Map<string, Production>();
    [...productions, ...phpJobs, ...plateJobs].forEach((job) => { if (!map.has(job.id)) map.set(job.id, job); });
    return map;
  }, [productions, phpJobs, plateJobs]);

  // Search text of each report from its table columns (Date, Job No, Firm,
  // Item Name, ERP, Box Type, Machine, Shift, Status, Quantity), built once.
  const searchTextById = useMemo(() => {
    const map = new Map<string, string>();
    processing.forEach((p) => {
      const production = jobById.get(p.productionId);
      const firmId = String(production?.firmId || production?.orderFirmId || "");
      map.set(p.id, rowSearchText([
        formatDate(p.date),
        p.date,
        p.jobNo,
        scheduleById.get(String(production?.scheduleId || ""))?.scheduleNo,
        formatDate(scheduleById.get(String(production?.scheduleId || ""))?.scheduledDate || ""),
        getFirmDisplayNameById(firmId, firms),
        p.itemName,
        p.erp,
        p.boxType,
        p.machineName,
        p.printingMachine,
        p.shift || "Day",
        completionStatusLabel(p.completionStatus),
        Number(p.qty || 0),
      ]));
    });
    return map;
  }, [firms, jobById, processing, scheduleById]);

  // Users ticked on machines only see those machines' reports.
  const visibleMachineNames = useMemo(() => getUserVisibleMachineNames(user, machines), [machines, user]);
  // Every filter except the machine tab (tab counts come from this).
  const filteredAllMachines = useMemo(() => {
    const words = searchWords(searchTerm);
    return processing
      .filter((p) => {
        if (visibleMachineNames && !visibleMachineNames.has(normalizeMachineName(p.machineName))) return false;
        const production = jobById.get(p.productionId);
        const firmId = String(production?.firmId || production?.orderFirmId || "");
        if (firmFilter && firmId !== firmFilter) return false;
        if (printerFilter && p.printingMachine !== printerFilter) return false;
        const text = searchTextById.get(p.id) || "";
        const matchesSearch = words.every((word) => text.includes(word));
        const matchesFrom = !fromDate || String(p.date || "") >= fromDate;
        const matchesTo = !toDate || String(p.date || "") <= toDate;
        return matchesSearch && matchesFrom && matchesTo;
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [firmFilter, fromDate, jobById, printerFilter, processing, searchTerm, searchTextById, toDate, visibleMachineNames]);
  const machineTabs = useMemo(() => {
    const counts = new Map<string, number>();
    filteredAllMachines.forEach((p) => { const name = normalizeMachineName(p.machineName); if (name) counts.set(name, (counts.get(name) || 0) + 1); });
    const names = new Set<string>(counts.keys());
    machines.forEach((m) => { const name = normalizeMachineName(m.name); if (name && (!visibleMachineNames || visibleMachineNames.has(name)) && processing.some((p) => normalizeMachineName(p.machineName) === name)) names.add(name); });
    return Array.from(names).sort((a, b) => a.localeCompare(b)).map((name) => ({ value: name, label: name, count: counts.get(name) || 0 }));
  }, [filteredAllMachines, machines, processing, visibleMachineNames]);
  const filtered = useMemo(
    () => machineTab ? filteredAllMachines.filter((p) => normalizeMachineName(p.machineName) === machineTab) : filteredAllMachines,
    [filteredAllMachines, machineTab]
  );

  // The table draws 100 reports per page; filters cover every report.
  const { sorted: sortedReports, sort, toggle: toggleSort } = useTableSort(filtered, (p: ProductionProcessing, key) => {
    if (key === "firm") { const production = jobById.get(p.productionId); return getFirmDisplayNameById(String(production?.firmId || production?.orderFirmId || ""), firms); }
    if (key === "shift") return p.shift || "Day";
    if (key === "scheduleNo") return scheduleOfReport(p)?.scheduleNo || "";
    if (key === "scheduledDate") return String(scheduleOfReport(p)?.scheduledDate || "").slice(0, 10);
    if (key === "completionStatus") return p.completionStatus || "Full";
    if (key === "qty") return Number(p.qty || 0);
    return (p as any)[key];
  }, [jobById, firms]);
  const { page, setPage, pageSize, setPageSize, totalItems, paginatedItems: pagedReports } = useClientPagination(sortedReports, 100);
  useEffect(() => { setPage(1); }, [firmFilter, fromDate, machineTab, printerFilter, searchTerm, toDate, setPage]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-[minmax(0,1fr)_max-content] items-center gap-3 border-b border-black pb-3">
        <h2 className="min-w-0 text-xl font-bold text-black uppercase tracking-tight">Production Reporting Master</h2>
        {/* No "New Report" here (27-Nov-2026): reports are entered from Pending Machine
            Processing, which shows only open jobs, so no new FG goes on old / closed jobs. */}
        <span />
      </div>

      <div data-mf-panel="true" className="space-y-3 rounded border border-black bg-white p-3">
        <div className="relative w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input
            type="text"
            placeholder="Search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full rounded border-2 border-black bg-white py-2 pl-9 pr-3 text-sm focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
          />
        </div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
          <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Firm</span><Select compact value={firmFilter} onChange={setFirmFilter} options={firmSelectOptions} placeholder="All" /></div>
          <div data-date-pair="true" className="col-span-2 grid min-w-0 grid-cols-2 gap-2">
            <label className="block min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">From Date</span><input type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} className="h-[34px] w-full rounded border-2 border-black px-2 text-xs font-semibold" /></label>
            <label className="block min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">To Date</span><input type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} className="h-[34px] w-full rounded border-2 border-black px-2 text-xs font-semibold" /></label>
          </div>
          <div className="min-w-0"><span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide text-slate-600">Printing Machine</span><Select compact value={printerFilter} onChange={setPrinterFilter} options={PRINTING_MACHINES.map((name) => ({ value: name, label: name }))} placeholder="All" /></div>
        </div>
        <div data-mf-actions="true" className="flex justify-end gap-2">
          {searchTerm.trim() || firmFilter || fromDate || toDate || printerFilter ? (
            <button type="button" onClick={() => { setSearchTerm(""); setFirmFilter(""); setFromDate(""); setToDate(""); setPrinterFilter(""); }} className="h-[34px] rounded border-2 border-black bg-white px-3 text-xs font-bold text-black hover:bg-slate-100">Clear</button>
          ) : null}
          <button type="button" data-mf-apply="true" className="h-[34px] rounded border-2 border-indigo-700 bg-indigo-700 px-4 text-xs font-bold text-white md:hidden">Apply</button>
        </div>
      </div>

      <MachineTabs tabs={machineTabs} value={machineTab} onChange={setMachineTab} allCount={filteredAllMachines.length} />

      <div className="rounded border border-black bg-white">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-black border-collapse border border-black">
            <thead className="sticky top-0 z-30 bg-slate-100 divide-x divide-black">
              <tr className="divide-x divide-black">
                <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border border-black"><SortHeader label="Date" sortKey="date" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border border-black"><SortHeader label="Job No" sortKey="jobNo" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border border-black whitespace-nowrap"><SortHeader label="Schedule No" sortKey="scheduleNo" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border border-black whitespace-nowrap"><SortHeader label="Schedule Date" sortKey="scheduledDate" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border border-black"><SortHeader label="Firm" sortKey="firm" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border border-black"><SortHeader label="Item Name" sortKey="itemName" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border border-black"><SortHeader label="ERP" sortKey="erp" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border border-black"><SortHeader label="Box Type" sortKey="boxType" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border border-black"><SortHeader label="Machine" sortKey="machineName" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border border-black"><SortHeader label="Printing Machine" sortKey="printingMachine" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-6 py-3 text-left text-xs font-bold text-black uppercase tracking-wider border border-black"><SortHeader label="Shift" sortKey="shift" sort={sort} onToggle={toggleSort} align="left" /></th>
                <th className="px-6 py-3 text-center text-xs font-bold text-black uppercase tracking-wider border border-black"><SortHeader label="Status" sortKey="completionStatus" sort={sort} onToggle={toggleSort} align="center" /></th>
                <th className="px-6 py-3 text-right text-xs font-bold text-black uppercase tracking-wider border border-black"><SortHeader label="Quantity" sortKey="qty" sort={sort} onToggle={toggleSort} align="right" /></th>
                <th className="px-6 py-3 text-right text-xs font-bold text-black uppercase tracking-wider border border-black">Actions</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-black">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={14} className="px-6 py-8 text-center text-slate-500 font-medium border border-black">No reporting records found.</td>
                </tr>
              ) : (
                pagedReports.map((item) => {
                  const isEditing = editingId === item.id;
                  const editMachineName = normalizeMachineName(machineOptions.find((option) => option.value === editDraft.machineId)?.label);
                  const editCompletionStatus = item.completionStatus || "Full";
                  const showEditCorrugationWastage = editMachineName === "Corrugation Liner" && editCompletionStatus === "Full";
                  const showEditPrintingWastage = editMachineName === "Printing" && editCompletionStatus === "Full";
                  const linkedProduction = jobById.get(item.productionId);
                  const linkedFirmId = String(linkedProduction?.firmId || linkedProduction?.orderFirmId || "");
                  const firmName = getFirmDisplayNameById(linkedFirmId, firms);

                  return (
                    <tr key={item.id} className="hover:bg-slate-50 transition-colors divide-x divide-black">
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-black border border-black">
                        {isEditing ? (
                          <input
                            type="date"
                            value={editDraft.date}
                            onChange={(e) => setEditDraft((prev) => ({ ...prev, date: e.target.value }))}
                            className="w-36 rounded border border-black bg-white px-2 py-1.5 text-xs font-semibold outline-none"
                          />
                        ) : (
                          formatDate(item.date)
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-bold text-black border border-black">
                        {isEditing ? (
                          <select
                            value={editDraft.productionId}
                            onChange={(e) => setEditDraft((prev) => ({ ...prev, productionId: e.target.value }))}
                            className="w-56 rounded border border-black bg-white px-2 py-1.5 text-xs font-semibold outline-none"
                          >
                            <option value="">Select job...</option>
                            {productionOptions.map((option) => (
                              <option key={option.value} value={option.value}>{option.label}</option>
                            ))}
                          </select>
                        ) : (
                          <span title={item.jobNo}>{displayJobNo(item.jobNo)}</span>
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-semibold text-black border border-black">{scheduleOfReport(item)?.scheduleNo || "-"}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-black border border-black">{scheduleOfReport(item)?.scheduledDate ? formatDate(scheduleOfReport(item)!.scheduledDate) : "-"}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-semibold text-black border border-black">{firmName}</td>
                      <td className="px-6 py-4 text-sm text-black border border-black">{item.itemName || "-"}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-black border border-black">{item.erp || "-"}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-black border border-black">{item.boxType || "-"}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-black border border-black">
                        {isEditing ? (
                          <select
                            value={editDraft.machineId}
                            onChange={(e) => setEditDraft((prev) => ({ ...prev, machineId: e.target.value }))}
                            className="w-44 rounded border border-black bg-white px-2 py-1.5 text-xs font-semibold outline-none"
                          >
                            <option value="">Select machine...</option>
                            {machineOptions.map((option) => (
                              <option key={option.value} value={option.value}>{option.label}</option>
                            ))}
                          </select>
                        ) : (
                          item.machineName
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-black border border-black">
                        {isEditing && editMachineName === "Printing" ? (
                          <select
                            value={editDraft.printingMachine}
                            onChange={(e) => setEditDraft((prev) => ({ ...prev, printingMachine: e.target.value }))}
                            className={`w-40 rounded border px-2 py-1.5 text-xs font-semibold outline-none ${editDraft.printingMachine ? "border-black bg-white" : "border-red-600 bg-red-50"}`}
                          >
                            <option value="">Select printer...</option>
                            {PRINTING_MACHINES.map((name) => <option key={name} value={name}>{name}</option>)}
                          </select>
                        ) : isEditing ? "-" : (item.printingMachine || "-")}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-bold text-black border border-black">
                        {isEditing ? (
                          <select
                            value={editDraft.shift}
                            onChange={(e) => setEditDraft((prev) => ({ ...prev, shift: e.target.value as "" | "Day" | "Night" }))}
                            className="w-28 rounded border border-black bg-white px-2 py-1.5 text-xs font-semibold outline-none"
                          >
                            <option value="">Shift...</option>
                            <option value="Day">Day</option>
                            <option value="Night">Night</option>
                          </select>
                        ) : (
                          item.shift || "Day"
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-center text-sm font-bold border border-black">
                        {(() => {
                          const completionStatus = item.completionStatus || "Full";
                          return (
                            <span
                              className={`inline-flex min-w-[52px] items-center justify-center rounded-full border px-2.5 py-1 text-xs font-bold uppercase tracking-wide ${
                                completionStatus === "Part"
                                  ? "border-amber-300 bg-amber-100 text-amber-800"
                                  : "border-emerald-300 bg-emerald-100 text-emerald-800"
                              }`}
                            >
                              {completionStatusLabel(completionStatus)}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-bold text-right text-emerald-700 border border-black">
                        {isEditing ? (
                          <input
                            type="number"
                            min="0"
                            step="0.00001"
                            value={editDraft.qty}
                            onChange={(e) => setEditDraft((prev) => ({ ...prev, qty: e.target.value }))}
                            className="w-28 rounded border border-black bg-white px-2 py-1.5 text-right text-xs font-semibold outline-none"
                          />
                        ) : (
                          Number(item.qty || 0).toLocaleString()
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium border border-black">
                        {isEditing ? (
                          <div className="space-y-3">
                            {showEditCorrugationWastage ? (
                              <CorrugationWastageFields
                                compact
                                draft={editDraft.wastage}
                                production={productions.find((production) => production.id === editDraft.productionId)}
                                onChange={(key, value) => setEditDraft((current) => ({ ...current, wastage: { ...current.wastage, [key]: value } }))}
                              />
                            ) : null}
                            {showEditPrintingWastage ? (
                              <PrintingWastageFields
                                compact
                                draft={editDraft.printingWastage}
                                onChange={(key, value) => setEditDraft((current) => ({ ...current, printingWastage: { ...current.printingWastage, [key]: value } }))}
                              />
                            ) : null}
                            <div className="inline-flex items-center justify-end gap-3">
                              <button
                                type="button"
                                onClick={() => handleSaveEdit(item.id)}
                                className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:text-emerald-900"
                              >
                                <Save size={16} /> Save
                              </button>
                              <button
                                type="button"
                                onClick={cancelEdit}
                                className="inline-flex items-center gap-1 font-bold text-slate-600 hover:text-black"
                              >
                                <X size={16} /> Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="inline-flex items-center justify-end gap-3">
                            {canManage ? <button
                              type="button"
                              onClick={() => startEdit(item)}
                              className="inline-flex items-center gap-1 font-bold text-indigo-600 hover:text-indigo-900"
                            >
                              <Pencil size={16} /> Edit
                            </button> : null}
                            {canManage ? <button
                              type="button"
                              onClick={() => handleDelete(item.id)} 
                              className={`${deletingId === item.id ? "text-amber-600 animate-pulse" : "text-red-600"} hover:text-red-900 font-bold inline-flex items-center min-w-[80px] justify-end`}
                            >
                              <Trash2 size={16} className="mr-1" /> {deletingId === item.id ? "Confirm?" : "Delete"}
                            </button> : null}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      <ClientPagination
        page={page}
        pageSize={pageSize}
        totalItems={totalItems}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        pageSizeOptions={[100, 250, 500]}
      />
    </div>
  );
}
