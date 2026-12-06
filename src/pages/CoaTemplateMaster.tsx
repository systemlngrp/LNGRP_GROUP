import { ArrowDown, ArrowUp, Archive, CheckCircle2, Copy, Edit, Plus, Save, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Select } from "../components/Select";
import { useData } from "../hooks/useData";
import { useAuth } from "../auth/AuthContext";
import { canManageMasterRecords } from "../lib/masterPermissions";
import { COMMON_COA_KEY, COMMON_COA_NAME, coaParameterRowParts, defaultCoaLayout } from "../lib/coa";
import { COA_CHECK_OPTIONS, COA_READING_OPTIONS, coaParameterForLabel, coaParameterToRecord, describeObservationSource, mergeCoaParameters, observationSourceFromText, plainRuleFromText, type CoaParameter, type CoaParameterRecord } from "../lib/coaParameters";
import { buildCoaParameterRow, coaParameterCodeFromName } from "../lib/coaTemplateRows";
import { COA_HEADER_FIELDS, bindCoaHeaderByLabel, buildCoaHeaderRow, readCoaHeaderRow } from "../lib/coaHeaderFields";
import type { Company, CoaTemplate, CoaTemplateCell, CoaTemplateRow, Firm } from "../types";

const input = "w-full rounded border-2 border-black bg-white px-2 py-2 text-sm";
const actor = (user: any) => String(user?.userId || user?.name || "System User");
const cleanParameterName = (name: string) => String(name || "").replace(/\\s*\\(already in template\\)\\s*/gi, "").trim();
const cloneLayout = (template: CoaTemplate) => {
  const layout = bindCoaHeaderByLabel(JSON.parse(JSON.stringify(template.layout)));
  layout.parameterRows = (layout.parameterRows || []).map((row: CoaTemplateRow) => ({
    ...row,
    cells: row.cells.map((cell, index) => index === 1 ? { ...cell, label: cleanParameterName(cell.label || "") } : cell),
  }));
  return layout;
};

// Renumber the Sl. No. column only where the first cell really is a serial number. Templates without a
// Sl. No. column (e.g. Anmol: Parameters | Units | …) keep their parameter names (fix, 6-Dec-2026).
const renumberSerials = (rows: CoaTemplateRow[]) => {
  let serial = 0;
  return rows.map((row) => {
    const first = row.cells[0];
    if (!first || first.kind !== "static" || !/^\d+\.?$/.test(String(first.label || "").trim())) return row;
    serial += 1;
    return { ...row, cells: row.cells.map((cell, index) => (index === 0 ? { ...cell, label: String(serial) } : cell)) };
  });
};

export function CoaTemplateMaster() {
  const { user } = useAuth();
  const canManage = canManageMasterRecords(user?.role);
  const isAdmin = String(user?.role || "").trim().toLowerCase() === "admin";
  const [templates, , loading, api] = useData<CoaTemplate>("coa-templates", []);
  const [companies] = useData<Company>("companies", []);
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  const [selectedId, setSelectedId] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [templateFilter, setTemplateFilter] = useState("");
  const [creationMode, setCreationMode] = useState<"blank" | "copy">("blank");
  const [copyTemplateId, setCopyTemplateId] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [selectedCellId, setSelectedCellId] = useState("");
  const [layout, setLayout] = useState(defaultCoaLayout());
  const [message, setMessage] = useState("");
  // COA Parameter Master: pick a parameter to add its row, or "+" to create a new parameter.
  const [parameterRecords, , , parameterApi] = useData<CoaParameterRecord>("coa_parameters", [], { firmScope: "all" });
  const parameters = useMemo(() => mergeCoaParameters(parameterRecords), [parameterRecords]);
  const [pickParameter, setPickParameter] = useState("");
  const [newParameter, setNewParameter] = useState<null | { name: string; standard: string; source: string; rule: string; ruleNumber: string; rowIndex?: number; busy?: boolean; error?: string }>(null);
  const selected = templates.find((template) => template.id === selectedId);
  // One visible template per company: prefer the active template, otherwise the latest non-archived one.
  const latestTemplates = useMemo(() => {
    const byCompany = new Map<string, CoaTemplate>();
    [...templates].filter((template) => template.status !== "Archived").sort((a, b) =>
      Number(b.status === "Active") - Number(a.status === "Active") ||
      b.version - a.version ||
      String(b.updateTimestamp || "").localeCompare(String(a.updateTimestamp || ""))
    ).forEach((template) => { if (!byCompany.has(template.companyId)) byCompany.set(template.companyId, template); });
    return [...byCompany.values()].sort((a, b) => a.companyName.localeCompare(b.companyName));
  }, [templates]);
  const activeCompanyTemplates = useMemo(() => templates.filter((template) => template.status === "Active"), [templates]);
  const activeCompanies = companies.filter((company) => company.active !== "No").sort((a, b) => a.name.localeCompare(b.name));
  const companyOptions = [{ value: COMMON_COA_KEY, label: COMMON_COA_NAME }, ...activeCompanies.map((company) => ({ value: company.id, label: company.name }))];
  const [alsoFilter, setAlsoFilter] = useState("");
  const alsoApplyTo = layout.applyToCompanyIds || [];
  const toggleAlsoApply = (id: string) => setLayout((current) => {
    const list = current.applyToCompanyIds || [];
    return { ...current, applyToCompanyIds: list.includes(id) ? list.filter((value) => value !== id) : [...list, id] };
  });
  const allCells = [...layout.metadataRows, ...layout.parameterRows, ...layout.footerRows].flatMap((row) => row.cells);
  const selectedCell = allCells.find((cell) => cell.id === selectedCellId);

  if (!canManage) return <div className="rounded border-2 border-red-700 bg-red-50 p-6 font-bold">Only Admin or QC Manager can manage COA templates.</div>;

  const reset = () => { setCreationMode("blank"); setCopyTemplateId(""); setEditorOpen(true); setSelectedId(""); setCompanyId(""); setTemplateName(""); setEffectiveFrom(new Date().toLocaleDateString("en-CA")); setSelectedCellId(""); setLayout(defaultCoaLayout()); setMessage(""); };
  const startFrom = (template?: CoaTemplate) => {
    if (!template) return reset();
    setCreationMode("blank");
    setCopyTemplateId("");
    setEditorOpen(true);
    setSelectedId(template.id);
    setCompanyId(template.companyId);
    setTemplateName(template.templateName);
    setEffectiveFrom(template.effectiveFrom || "");
    setSelectedCellId("");
    setLayout(cloneLayout(template));
    setMessage("Template loaded for editing.");
  };
  const copyFrom = (templateId: string) => {
    setCopyTemplateId(templateId);
    const source = latestTemplates.find((template) => template.id === templateId);
    if (!source) { setLayout(defaultCoaLayout()); return; }
    // Copy the structure and formatting, but do not copy cross-company assignments.
    setLayout({ ...cloneLayout(source), applyToCompanyIds: [] });
    setTemplateName(source.templateName);
    setSelectedCellId("");
    setMessage("");
  };
  const updateRow = (rowIndex: number, updater: (row: CoaTemplateRow) => CoaTemplateRow) => setLayout((current) => ({ ...current, parameterRows: current.parameterRows.map((row, index) => index === rowIndex ? updater(row) : row) }));
  const updateCell = (rowIndex: number, cellIndex: number, patch: Partial<CoaTemplateCell>) => updateRow(rowIndex, (row) => ({ ...row, cells: row.cells.map((cell, index) => index === cellIndex ? { ...cell, ...patch } : cell) }));
  const updateSelectedCell = (patch: Partial<CoaTemplateCell>) => setLayout((current) => {
    const updateRows = (rows: CoaTemplateRow[]) => rows.map((row) => ({ ...row, cells: row.cells.map((cell) => cell.id === selectedCellId ? { ...cell, ...patch } : cell) }));
    return { ...current, metadataRows: updateRows(current.metadataRows), parameterRows: updateRows(current.parameterRows), footerRows: updateRows(current.footerRows) };
  });
  const moveRow = (index: number, direction: -1 | 1) => setLayout((current) => { const rows = [...current.parameterRows]; const target = index + direction; if (target < 0 || target >= rows.length) return current; [rows[index], rows[target]] = [rows[target], rows[index]]; return { ...current, parameterRows: rows }; });
  const addRow = () => setLayout((current) => { const stamp = Date.now(); return { ...current, parameterRows: [...current.parameterRows, { id: `row-${stamp}`, cells: [{ id: `sl-${stamp}`, label: String(current.parameterRows.length), kind: "static", align: "center", bold: true }, { id: `label-${stamp}`, label: "", kind: "static", colSpan: 2, bold: true }, { id: `standard-${stamp}`, label: "", kind: "input", inputType: "text", colSpan: 2, background: "#f4d7e5" }, { id: `observation-${stamp}`, label: "", kind: "input", inputType: "text", background: "#f4d7e5" }] }] }; });
  // Header Rows (top data part of the COA), 6-Dec-2026: pick fields, edit labels, editable tick,
  // one or two fields per row, reorder, remove.
  type HeaderEntry = ReturnType<typeof readCoaHeaderRow>[number];
  const headerFieldOptions = COA_HEADER_FIELDS.map((field) => ({ value: field.code, label: `${field.label.replace(/:$/, "")} — ${field.source}` }));
  const setHeaderRow = (rowIndex: number, entries: HeaderEntry[]) => setLayout((current) => ({ ...current, metadataRows: current.metadataRows.map((row, index) => index === rowIndex ? { ...buildCoaHeaderRow(entries), id: row.id } : row) }));
  const updateHeaderEntry = (rowIndex: number, entryIndex: number, patch: Partial<HeaderEntry>) => {
    const entries = readCoaHeaderRow(layout.metadataRows[rowIndex]);
    entries[entryIndex] = { ...entries[entryIndex], ...patch };
    setHeaderRow(rowIndex, entries);
  };
  const addHeaderRow = () => setLayout((current) => ({ ...current, metadataRows: [...current.metadataRows, buildCoaHeaderRow([{ field: COA_HEADER_FIELDS[0] }])] }));
  const moveHeaderRow = (index: number, direction: -1 | 1) => setLayout((current) => { const rows = [...current.metadataRows]; const target = index + direction; if (target < 0 || target >= rows.length) return current; [rows[index], rows[target]] = [rows[target], rows[index]]; return { ...current, metadataRows: rows }; });
  const removeHeaderRow = (index: number) => setLayout((current) => ({ ...current, metadataRows: current.metadataRows.filter((_, rowIndex) => rowIndex !== index) }));

  const usedParameterCodes = new Set(coaParameterRowParts(layout).map((parts) => coaParameterForLabel(parts.label, parameters)?.code).filter(Boolean) as string[]);
  const parameterOptions = [...parameters]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((parameter) => ({ value: parameter.code, label: cleanParameterName(parameter.name) }));
  // Choosing a parameter in a row's Parameter dropdown rebuilds that row from the master (SL No. kept).
  const setRowParameter = (rowIndex: number, parameter: CoaParameter, standardText?: string, list: CoaParameter[] = parameters) => {
    setLayout((current) => {
      const old = current.parameterRows[rowIndex];
      if (!old) return current;
      const others = { ...current, parameterRows: current.parameterRows.filter((_, index) => index !== rowIndex) };
      const row = buildCoaParameterRow(others, parameter, list, { standardText });
      const oldSl = old.cells.find((cell) => cell.kind === "static")?.label;
      const firstStatic = row.cells.find((cell) => cell.kind === "static");
      if (firstStatic && oldSl && /^\d+$/.test(String(oldSl).trim()) && /^\d+$/.test(String(firstStatic.label).trim())) firstStatic.label = oldSl;
      return { ...current, parameterRows: current.parameterRows.map((value, index) => (index === rowIndex ? row : value)) };
    });
    setMessage(`Row set to ${cleanParameterName(parameter.name)}. Check its Standard / Observation values, then save.`);
  };
  const isHeaderRow = (row: CoaTemplateRow) => row.cells.some((cell) => cell.kind === "static" && /OBSERVATION|TEST RESULT/i.test(String(cell.label || "")));
  const rowParameterOptions = (row: CoaTemplateRow) => {
    const label = cleanParameterName(row.cells[1]?.label || "");
    const matched = coaParameterForLabel(label, parameters);
    return matched || !label ? parameterOptions : [{ value: "__custom__", label: label }, ...parameterOptions];
  };
  const rowParameterValue = (row: CoaTemplateRow) => {
    const label = cleanParameterName(row.cells[1]?.label || "");
    return coaParameterForLabel(label, parameters)?.code || (label ? "__custom__" : "");
  };
  // A parameter whose standard has a fixed source (e.g. Colour of Printing, from NPD): the
  // template only carries the instruction; the real value appears on the COA Form.
  const fixedCellText = (row: CoaTemplateRow, cellIndex: number) => {
    if (isHeaderRow(row) || row.cells.length !== 4 || cellIndex < 2) return "";
    const parameter = coaParameterForLabel(String(row.cells[1]?.label || "").trim(), parameters);
    if (!parameter?.standardBinding) return "";
    if (cellIndex === 2) return parameter.standardBindingLabel || "Auto";
    return "standard" in parameter.observation ? "Same as standard" : "";
  };
  const addParameterRow = (parameter: CoaParameter, standardText?: string, list: CoaParameter[] = parameters) => {
    setLayout((current) => ({ ...current, parameterRows: [...current.parameterRows, buildCoaParameterRow(current, parameter, list, { standardText })] }));
    setMessage(`${parameter.name} added. Check its Standard / Observation boxes below, then save the draft.`);
  };
  const sourceOptions = [
    { value: "manual", label: "Typed by QC" },
    ...COA_READING_OPTIONS.map((option) => ({ value: `readings:${option.value}`, label: `Reading – ${option.label}` })),
    ...COA_CHECK_OPTIONS.map((option) => ({ value: `check:${option.value}`, label: `Check – ${option.label}` })),
    { value: "standard", label: "Same as standard" },
  ];
  const ruleOptions = [
    { value: "none", label: "No check" }, { value: "min", label: "At least the standard (min)" }, { value: "max", label: "At most the standard (max)" },
    { value: "equal", label: "Equal to the standard" }, { value: "tol", label: "Within ± value" }, { value: "pct", label: "Within ± %" },
  ];
  const saveNewParameter = async () => {
    if (!newParameter) return;
    const name = newParameter.name.trim();
    if (!name) return setNewParameter({ ...newParameter, error: "Parameter name is required." });
    const label = name.toUpperCase().replace(/\s+/g, " ");
    const existing = coaParameterForLabel(label, parameters) || parameters.find((parameter) => parameter.name.trim().toLowerCase() === name.toLowerCase());
    if (existing) return setNewParameter({ ...newParameter, error: `"${existing.name}" is already in the COA Parameter Master. Pick it from the list instead.` });
    const code = coaParameterCodeFromName(name, new Set(parameters.map((parameter) => parameter.code)));
    const observation = observationSourceFromText(newParameter.source, { manual: true });
    const ruleText = ["tol", "pct"].includes(newParameter.rule) ? `${newParameter.rule}:${Number(newParameter.ruleNumber) || 0}` : newParameter.rule;
    const parameter: CoaParameter = {
      code, name, standard: newParameter.standard.trim(), observation, observationLabel: describeObservationSource(observation),
      plain: plainRuleFromText(ruleText, "none"), passRule: ruleOptions.find((option) => option.value === newParameter.rule)?.label || "", labels: [label],
    };
    setNewParameter({ ...newParameter, busy: true, error: "" });
    try {
      await parameterApi.addItem(coaParameterToRecord(parameter, String(user?.name || user?.email || "System User")));
      if (newParameter.rowIndex !== undefined) setRowParameter(newParameter.rowIndex, parameter, newParameter.standard.trim(), [...parameters, parameter]);
      else addParameterRow(parameter, newParameter.standard.trim(), [...parameters, parameter]);
      setNewParameter(null);
      setMessage(`${name} saved in COA Parameter Master and added to this template. Save the draft to keep the row.`);
    } catch (error) {
      setNewParameter({ ...newParameter, busy: false, error: error instanceof Error ? error.message : "Unable to save the parameter." });
    }
  };
  const removeRow = (index: number) => setLayout((current) => ({ ...current, parameterRows: current.parameterRows.filter((_, rowIndex) => rowIndex !== index) }));
  const save = async () => {
    const company = companyId === COMMON_COA_KEY ? { id: COMMON_COA_KEY, name: COMMON_COA_NAME } : companies.find((value) => value.id === companyId);
    if (!company || !templateName.trim()) return setMessage("Company and template name are required.");
    if (!effectiveFrom) return setMessage("Effective From date is mandatory.");
    if (!selectedId && creationMode === "copy" && !copyTemplateId) return setMessage("Select an existing template to copy.");
    const now = new Date().toISOString();
    const existing = selected || latestTemplates.find((template) => template.companyId === company.id);
    if (!selectedId && existing) return setMessage("This customer already has a template. Use Edit in the table to update it.");
    const payload: CoaTemplate = { id: existing?.id || crypto.randomUUID(), templateKey: existing?.templateKey || company.id, companyId: company.id, companyName: company.name, templateName: templateName.trim(), version: existing?.version || 1, status: "Active", effectiveFrom: effectiveFrom, layout: { ...layout, title: "CERTIFICATE OF ANALYSIS (COA)", subtitle: "", logoEnabled: true, parameterRows: renumberSerials(layout.parameterRows) }, createdBy: existing?.createdBy || actor(user), createdTimestamp: existing?.createdTimestamp || now, updatedBy: actor(user), updateTimestamp: now };
    try {
      // The COA API interprets a supplied id as an UPDATE. A new template must
      // be posted without an id so the server can create its own record.
      const body = existing ? payload : { ...payload, id: undefined };
      const response = await fetch("/api/coa-templates", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${window.localStorage.getItem("authToken") || ""}` },
        body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || `Unable to save template (HTTP ${response.status}).`);
      setEditorOpen(false);
      setSelectedId("");
      setCreationMode("blank");
      setCopyTemplateId("");
      setMessage("COA template saved successfully.");
      void api.refresh({ force: true });
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to save template."); }
  };
  const displayDate = (value?: string) => {
    const raw = String(value || "").trim();
    const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : raw || "—";
  };
  const action = async (id: string, verb: "activate" | "archive") => { const response = await fetch(`/api/coa-templates/${id}/${verb}`, { method: "POST", headers: { Authorization: `Bearer ${window.localStorage.getItem("authToken") || ""}` } }); const data = await response.json().catch(() => ({})); if (!response.ok) return setMessage(data.error || `Unable to ${verb} template.`); await api.refresh({ force: true }); setMessage(`Template ${verb}d.`); };
  const deleteTemplate = async (template: CoaTemplate) => {
    if (!isAdmin) return setMessage("Only Admin can delete COA templates.");
    if (!window.confirm(`Delete COA template "${template.templateName}" for ${template.companyName}? It will be removed from the template list. Existing COA records will remain unchanged.`)) return;
    try {
      // Archive is the supported template removal endpoint; it preserves historical COA references.
      const response = await fetch(`/api/coa-templates/${encodeURIComponent(template.id)}/archive`, {
        method: "POST",
        headers: { Authorization: `Bearer ${window.localStorage.getItem("authToken") || ""}` },
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Unable to delete template.");
      await api.refresh({ force: true });
      setMessage("COA template removed from the list.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to delete template."); }
  };
  const cellOptions = allCells.map((cell) => ({ value: cell.id, label: `${cell.id}${cell.label ? ` — ${cell.label}` : ""}` }));

  return <div className="space-y-5 text-black">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-black pb-3"><div><h2 className="text-xl font-bold uppercase">COA Template Master</h2></div><button type="button" onClick={reset} className="inline-flex items-center gap-2 rounded border-2 border-black bg-white px-3 py-2 font-bold"><Plus size={16} /> Add Template</button></div>
    {message && <div className="rounded border-2 border-indigo-700 bg-indigo-50 p-3 font-bold">{message}</div>}
    {!editorOpen ? <section className="overflow-hidden rounded-md border border-black bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black bg-gradient-to-r from-indigo-50 via-white to-sky-50 px-3 py-3">
        <div className="flex items-center gap-3 rounded-lg border border-indigo-200 bg-white px-3 py-2 shadow-sm"><div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-white"><Copy size={17} /></div><div><div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">COA Templates</div><div className="text-xl font-bold leading-tight text-slate-900">{latestTemplates.length}</div></div></div>
        <input className="w-full max-w-xs rounded border border-black px-2.5 py-1.5 text-xs" value={templateFilter} onChange={(event) => setTemplateFilter(event.target.value)} placeholder="Search company or template..." aria-label="Search COA templates" />
      </div>
      <div className="overflow-x-auto"><table className="w-full min-w-[680px] border-collapse border border-black text-left text-xs">
        <thead className="bg-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-700"><tr>
          <th className="border border-black px-2.5 py-2">Sl. No.</th><th className="border border-black px-2.5 py-2">Customer Company</th><th className="border border-black px-2.5 py-2">Template Name</th><th className="border border-black px-2.5 py-2">Effective From</th><th className="border border-black px-2.5 py-2 text-right">Actions</th>
        </tr></thead>
        <tbody>{loading ? <tr><td colSpan={5} className="px-3 py-6 text-center">Loading templates...</td></tr> : latestTemplates.filter((template) => [template.companyName, template.templateName].some((value) => String(value || "").toLowerCase().includes(templateFilter.toLowerCase().trim()))).sort((a, b) => a.companyName.localeCompare(b.companyName)).map((template, index) => <tr key={template.id} className="even:bg-slate-50/60 hover:bg-sky-50">
          <td className="border border-black px-2.5 py-1.5">{index + 1}</td>
          <td className="border border-black px-2.5 py-1.5 font-semibold">{template.companyName}</td>
          <td className="border border-black px-2.5 py-1.5">{template.templateName}</td>
          
          <td className="border border-black px-2.5 py-1.5">{displayDate(template.effectiveFrom)}</td>
          
          <td className="border border-black px-2.5 py-1.5"><div className="flex items-center justify-between gap-2">
            <button type="button" onClick={() => startFrom(template)} className="inline-flex h-7 w-7 items-center justify-center rounded border border-black text-slate-800 hover:bg-slate-100" title="Edit template" aria-label="Edit template"><Edit size={14} /></button>
            {isAdmin && <button type="button" onClick={() => void deleteTemplate(template)} className="inline-flex h-7 w-7 items-center justify-center rounded border border-red-600 text-red-700 hover:bg-red-50" title="Delete template" aria-label="Delete template"><X size={14} /></button>}

          </div></td>
        </tr>)}</tbody>
      </table></div>
      {!loading && templates.length === 0 && <p className="p-4 text-sm text-slate-600">No COA templates yet. Select Add Template to create one.</p>}
    </section> : <div className="space-y-4">
      <div className="flex items-center justify-between"><h3 className="font-bold uppercase">{selectedId ? "Edit COA Template" : "Create COA Template"}</h3><button type="button" onClick={() => setEditorOpen(false)} className="rounded border border-slate-400 bg-white px-3 py-2 text-sm font-bold">Back to Templates</button></div>
      <section className="rounded border-2 border-black bg-white p-4">
        {!selectedId && <div className="mb-4 rounded border border-slate-200 bg-slate-50 p-3">
          <div className="mb-2 text-sm font-bold">Start with</div>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="radio" name="coa-creation-mode" checked={creationMode === "blank"} onChange={() => { setCreationMode("blank"); setCopyTemplateId(""); setLayout(defaultCoaLayout()); setTemplateName(""); setSelectedCellId(""); setMessage(""); }} /> Blank Template</label>
            <label className="flex items-center gap-2"><input type="radio" name="coa-creation-mode" checked={creationMode === "copy"} onChange={() => { setCreationMode("copy"); setCopyTemplateId(""); setLayout(defaultCoaLayout()); setSelectedCellId(""); }} /> Copy Existing Template</label>
          </div>
          {creationMode === "copy" && <label className="mt-3 block space-y-1"><span className="text-sm font-semibold">Select Existing Template *</span><Select value={copyTemplateId} onChange={copyFrom} options={latestTemplates.map((template) => ({ value: template.id, label: `${template.companyName} — ${template.templateName}` }))} placeholder="Select template to copy" /></label>}
        </div>}
        <div className="grid gap-3 md:grid-cols-2"><label className="space-y-1"><span className="font-bold">Customer Company *</span><Select value={companyId} onChange={setCompanyId} options={companyOptions} placeholder="Select company" /></label><label className="space-y-1"><span className="font-bold">Template Name *</span><input className={input} value={templateName} onChange={(event) => setTemplateName(event.target.value)} /></label><label className="space-y-1"><span className="font-bold">Firm Name (on COA)</span><Select value={layout.pdfFirmId || ""} onChange={(value) => { const firm = firms.find((row) => row.id === value); setLayout((current) => ({ ...current, pdfFirmId: value || "", pdfFirmName: firm?.firmName || "" })); }} options={[{ value: "", label: "Default (job firm)" }, ...[...firms].sort((a, b) => String(a.firmName).localeCompare(String(b.firmName))).map((firm) => ({ value: firm.id, label: firm.firmName }))]} placeholder="Default (job firm)" /></label><label className="space-y-1"><span className="font-bold">Effective From *</span><input type="date" className={input} value={effectiveFrom} required onChange={(event) => setEffectiveFrom(event.target.value)} /></label>{companyId && companyId !== COMMON_COA_KEY ? <div className="space-y-1 md:col-span-2"><span className="font-bold">Also applies to (other customers / units)</span><input className={input} value={alsoFilter} onChange={(event) => setAlsoFilter(event.target.value)} placeholder="Search companies" /><div className="max-h-40 overflow-auto rounded border-2 border-slate-300 p-2">{activeCompanies.filter((company) => company.id !== companyId && (alsoApplyTo.includes(company.id) || (alsoFilter.trim() && company.name.toLowerCase().includes(alsoFilter.trim().toLowerCase())))).map((company) => <label key={company.id} className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={alsoApplyTo.includes(company.id)} onChange={() => toggleAlsoApply(company.id)} /> {company.name}</label>)}{alsoApplyTo.length === 0 && !alsoFilter.trim() ? <p className="text-xs font-semibold text-slate-500">Search to add other company records that should use this COA.</p> : null}</div></div> : null}<div className="md:col-span-2 rounded-md bg-slate-800 px-4 py-3 text-center text-sm font-bold uppercase tracking-wider text-white">Certificate of Analysis (COA)</div></div>
        <div className="mt-5 flex items-center justify-between border-b-2 border-black pb-2"><h3 className="font-black uppercase">Header Rows (top of the COA)</h3><button type="button" onClick={addHeaderRow} className="inline-flex items-center gap-1 rounded border-2 border-black bg-white px-3 py-1.5 text-sm font-bold"><Plus size={14} /> Add Header Row</button></div>
        <div className="mt-3 overflow-x-auto rounded-md border border-slate-800 bg-white shadow-sm">
          <table className="w-full min-w-[900px] border-collapse text-sm">
            <thead className="bg-slate-800 text-white"><tr>
              <th className="w-10 border border-slate-800 px-2 py-2">#</th>
              <th className="border border-slate-800 px-2 py-2 text-left">Field (comes from)</th>
              <th className="border border-slate-800 px-2 py-2 text-left">Label on the COA</th>
              <th className="w-24 border border-slate-800 px-2 py-2">Editable</th>
              <th className="w-40 border border-slate-800 px-2 py-2">Actions</th>
            </tr></thead>
            <tbody>{layout.metadataRows.map((row, rowIndex) => {
              const entries = readCoaHeaderRow(row);
              return <tr key={row.id} className="align-top even:bg-slate-50/70">
                <td className="border border-slate-700 px-2 py-1 text-center font-semibold">{rowIndex + 1}</td>
                <td className="border border-slate-700 px-1 py-1">{entries.map((entry, entryIndex) => <div key={entryIndex} className={entryIndex ? "mt-1 border-t border-dashed border-slate-300 pt-1" : ""}><Select compact minimal wrapLabels value={entry.field.code} options={headerFieldOptions} onChange={(code) => { const field = COA_HEADER_FIELDS.find((value) => value.code === code); if (field) updateHeaderEntry(rowIndex, entryIndex, { field, label: field.label }); }} /></div>)}</td>
                <td className="border border-slate-700 px-1 py-1">{entries.map((entry, entryIndex) => <input key={entryIndex} value={entry.label} onChange={(event) => updateHeaderEntry(rowIndex, entryIndex, { label: event.target.value })} className={`${input} ${entryIndex ? "mt-1" : ""}`} />)}</td>
                <td className="border border-slate-700 px-1 py-1 text-center">{entries.map((entry, entryIndex) => <div key={entryIndex} className={`flex h-[38px] items-center justify-center ${entryIndex ? "mt-1" : ""}`}>{entry.field.binding && entry.field.binding !== "coaDate" ? <input type="checkbox" className="h-4 w-4" checked={entry.editable} onChange={(event) => updateHeaderEntry(rowIndex, entryIndex, { editable: event.target.checked })} title="QC can type over the fetched value" /> : <span className="text-xs text-slate-500">Always</span>}</div>)}</td>
                <td className="border border-slate-700 px-1 py-1"><div className="flex flex-wrap items-center justify-center gap-1">
                  {entries.length < 2 ? <button type="button" onClick={() => setHeaderRow(rowIndex, [...entries, { field: COA_HEADER_FIELDS[0], label: COA_HEADER_FIELDS[0].label, editable: false }])} className="rounded border border-black px-1.5 py-0.5 text-xs font-bold" title="Put a second field next to this one">+ 2nd field</button> : <button type="button" onClick={() => setHeaderRow(rowIndex, entries.slice(0, 1))} className="rounded border border-black px-1.5 py-0.5 text-xs font-bold" title="Keep only the first field">− 2nd field</button>}
                  <button type="button" onClick={() => moveHeaderRow(rowIndex, -1)} className="rounded p-1 hover:bg-slate-200" title="Move up"><ArrowUp size={16} /></button>
                  <button type="button" onClick={() => moveHeaderRow(rowIndex, 1)} className="rounded p-1 hover:bg-slate-200" title="Move down"><ArrowDown size={16} /></button>
                  <button type="button" onClick={() => removeHeaderRow(rowIndex)} className="rounded p-1 hover:bg-red-50 hover:text-red-700" title="Remove header row"><X size={16} /></button>
                </div></td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        {layout.metadataRows.some((row) => readCoaHeaderRow(row).some((entry) => entry.field.code === "EXP_DATE")) ? <label className="mt-2 flex max-w-sm items-center gap-2 text-sm font-bold">Shelf life for EXP DATE (months)
          <input type="number" min={1} value={layout.expiryMonths ?? ""} onChange={(event) => setLayout((current) => ({ ...current, expiryMonths: event.target.value ? Math.max(1, Math.round(Number(event.target.value))) : undefined }))} className="w-24 rounded border-2 border-black px-2 py-1" placeholder="12" />
        </label> : null}
        <div className="mt-5 flex items-center justify-between border-b-2 border-black pb-2"><h3 className="font-black uppercase">Parameter Rows</h3><div className="flex flex-wrap items-center gap-2"><div className="w-72"><Select compact value={pickParameter} options={parameterOptions} placeholder="Add parameter from master…" onChange={(code) => { const parameter = parameters.find((value) => value.code === code); if (parameter) addParameterRow(parameter); setPickParameter(""); }} /></div><button type="button" title="New parameter (adds it to COA Parameter Master)" onClick={() => setNewParameter({ name: "", standard: "", source: "manual", rule: "none", ruleNumber: "" })} className="inline-flex h-9 w-9 items-center justify-center rounded border-2 border-emerald-700 bg-emerald-50 font-bold text-emerald-800 hover:bg-emerald-100"><Plus size={16} /></button><button type="button" onClick={addRow} className="inline-flex items-center gap-1 rounded border-2 border-black bg-white px-3 py-2 text-sm font-bold"><Plus size={15} /> Blank Row</button></div></div>
        <div className="mt-3 overflow-x-auto rounded-md border border-slate-800 bg-white shadow-sm">
          <table className="w-full min-w-[760px] table-fixed border-collapse text-sm">
            <thead className="bg-slate-800 text-white"><tr>
              <th className="w-14 border border-slate-800 px-2 py-2.5 text-center">Sl. No.</th>
              <th className="border border-slate-800 px-2 py-2.5 text-left">Parameter</th>
              <th className="border border-slate-800 px-2 py-2.5 text-left">Standard</th>
              <th className="border border-slate-800 px-2 py-2.5 text-left">Observation</th>
              <th className="w-24 border border-slate-800 px-2 py-2.5 text-center">Actions</th>
            </tr></thead>
            <tbody>{layout.parameterRows.filter((row) => !isHeaderRow(row)).map((row, rowIndex) => {
              const originalIndex = layout.parameterRows.findIndex((item) => item.id === row.id);
              return <tr key={row.id} className="even:bg-slate-50/70 hover:bg-sky-50">
                <td className="border border-slate-700 px-2 py-1 text-center font-semibold">{rowIndex + 1}</td>
                <td className="w-[36%] border border-slate-700 px-1 py-0.5 text-left"><Select compact minimal wrapLabels value={rowParameterValue(row)} options={rowParameterOptions(row)} onChange={(code) => { const parameter = parameters.find((value) => value.code === code); if (parameter) setRowParameter(originalIndex, parameter); }} /></td>
                {[2, 3].map((cellIndex) => <td key={cellIndex} className="w-[25%] border border-slate-700 px-1 py-0.5 text-left">{fixedCellText(row, cellIndex) ? <span className="block whitespace-normal break-words px-2 py-1.5 text-left font-semibold text-slate-700">{fixedCellText(row, cellIndex)}</span> : <textarea aria-label={cellIndex === 2 ? "Standard" : "Observation"} rows={1} className="block min-h-[30px] w-full resize-y overflow-hidden whitespace-pre-wrap break-words border-0 bg-transparent px-2 py-1.5 text-left text-sm outline-none focus:bg-indigo-50 focus:ring-1 focus:ring-indigo-400" value={row.cells[cellIndex]?.label || ""} onChange={(event) => updateCell(originalIndex, cellIndex, { label: event.target.value })} />}</td>)}
                <td className="border border-slate-700 px-1 py-0.5"><div className="flex items-center justify-center gap-1 text-black">
                  <button type="button" onClick={() => moveRow(originalIndex, -1)} className="rounded p-1 text-black hover:bg-slate-200" title="Move up"><ArrowUp size={16} /></button>
                  <button type="button" onClick={() => moveRow(originalIndex, 1)} className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900" title="Move down"><ArrowDown size={16} /></button>
                  <button type="button" onClick={() => removeRow(originalIndex)} className="rounded p-1 text-black hover:bg-red-50 hover:text-red-700" title="Remove parameter"><X size={16} /></button>
                </div></td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <div className="mt-5 flex flex-wrap gap-2 border-t-2 border-black pt-3"><button type="button" onClick={() => void save()} className="inline-flex items-center gap-2 rounded bg-indigo-700 px-4 py-2 font-bold text-white"><Save size={16} /> Save</button></div>
      </section>
    </div>}
    {newParameter ? <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-lg space-y-3 rounded border-2 border-black bg-white p-4 shadow-xl">
        <div className="flex items-center justify-between border-b-2 border-black pb-2"><h3 className="font-black uppercase">New COA Parameter</h3><button type="button" onClick={() => setNewParameter(null)} className="rounded border-2 border-black p-1"><X size={14} /></button></div>
        <p className="text-xs font-semibold text-slate-600">Saved in COA Parameter Master (available to every template) and added to this template.</p>
        <label className="block text-xs font-black uppercase">Parameter name<input autoFocus className="mt-1 w-full rounded border-2 border-black bg-yellow-50 px-2 py-1.5 text-sm font-bold normal-case" value={newParameter.name} onChange={(e) => setNewParameter({ ...newParameter, name: e.target.value, error: "" })} placeholder="e.g. Ink Rub Test" /></label>
        <label className="block text-xs font-black uppercase">Standard (shown on the COA)<input className="mt-1 w-full rounded border-2 border-black bg-yellow-50 px-2 py-1.5 text-sm font-bold normal-case" value={newParameter.standard} onChange={(e) => setNewParameter({ ...newParameter, standard: e.target.value })} placeholder="e.g. Min 50 rubs (optional)" /></label>
        <div className="text-xs font-black uppercase">Observation comes from<div className="mt-1 normal-case"><Select compact value={newParameter.source} options={sourceOptions} onChange={(value) => setNewParameter({ ...newParameter, source: value || "manual" })} /></div></div>
        <div className="grid grid-cols-[1fr_7rem] gap-2"><div className="text-xs font-black uppercase">PASS rule<div className="mt-1 normal-case"><Select compact value={newParameter.rule} options={ruleOptions} onChange={(value) => setNewParameter({ ...newParameter, rule: value || "none" })} /></div></div>{["tol", "pct"].includes(newParameter.rule) ? <label className="block text-xs font-black uppercase">{newParameter.rule === "pct" ? "± %" : "± value"}<input type="number" className="mt-1 w-full rounded border-2 border-black bg-yellow-50 px-2 py-1.5 text-sm font-bold" value={newParameter.ruleNumber} onChange={(e) => setNewParameter({ ...newParameter, ruleNumber: e.target.value })} /></label> : null}</div>
        {newParameter.error ? <div className="rounded border-2 border-red-700 bg-red-50 p-2 text-sm font-bold text-red-800">{newParameter.error}</div> : null}
        <div className="flex justify-end gap-2 border-t-2 border-black pt-3"><button type="button" onClick={() => setNewParameter(null)} className="rounded border-2 border-black bg-white px-3 py-1.5 text-sm font-bold">Cancel</button><button type="button" disabled={newParameter.busy} onClick={saveNewParameter} className="inline-flex items-center gap-1 rounded border-2 border-black bg-emerald-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-60"><Save size={14} /> {newParameter.busy ? "Saving…" : "Save & Add"}</button></div>
      </div>
    </div> : null}
  </div>;
}
