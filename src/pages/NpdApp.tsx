import { partPly } from "../lib/npdPartPly";
import { supplyFromGst } from "../lib/gstSupply";
import React, { useMemo, useState } from "react";
import { DEFAULT_NPD_PARAMS, applyFormulaOverrides, getNpdParams, useNpdParams } from "../lib/npdParams";
import { NpdAppForm, type NpdField } from "../components/NpdAppForm";
import { NpdAppLinkedList, NpdAppList, type NpdAppColumn } from "../components/NpdAppList";
import { useData } from "../hooks/useData";
import { isExportGstRateMaster } from "../lib/gstExport";
import { useNpdItemNames, useNpdItemsWithoutStockState } from "../hooks/useNpdItems";
import { useNavigate } from "react-router-dom";
import { NPD_COLUMNS } from "../lib/npdCardConfig";
import { PHP_ITEM_MASTER_COLUMNS, PLATE_ITEM_MASTER_COLUMNS } from "../lib/sheetMasterConfigs";
import type { Company } from "../types";
import { useAuth } from "../auth/AuthContext";
import { hasSpecialPermission, PERMISSION_APPROVE_PHP_PLATE } from "../lib/specialPermissions";

// NPD APP menu (owner, 9-Dec-2026): Companies, NPD Item, PHP Item and Plate Item, laid out like the
// AppSheet NPD app. Step 1 = view only (list, search, filters, full details, linked records).

const s = (value: unknown) => String(value ?? "").trim();
const norm = (value: unknown) => s(value).replace(/\s+/g, " ").toUpperCase();
const size = (l: unknown, b: unknown, h: unknown) => [l, b, h].map(s).filter(Boolean).join(" × ");
const NPD_HIDDEN_KEYS = new Set(["approvedRateOfSupplier", "poPdf", "chargeableToCustomer", "amount", "poPdfApproval", "emailSentToSupplier", "emailTimestamp", "invoiceNo", "invoiceDate", "invoiceAmount", "geNo", "mrrNo", "dateOfReceipt", "supplierInvoiceNoMrr", "itemValueMrr", "invoiceValueMrr", "approvalStatus", "debitNoteNo", "debitNoteDate", "debitNoteAmount", "customerPoNo", "customerPoDate", "orderQuantity", "orderRate", "customerPoAmount", "colorId1", "colorId2"]);
// Owner, 9-Dec-2026: Artwork Upload and URL always come last (table and details).
const NPD_LAST_KEYS = ["artworkUpload", "url"];
// Owner, 02-Jan-2027: PHP / Plate items save for real (trial mode removed).
async function savePartItem(kind: "PHP" | "PLATE", row: any, user: any) {
  const clean = Object.fromEntries(Object.entries(row).filter(([k, v]) => !k.startsWith("__") && k !== "draftKey" && !STOCK_KEYS.has(k) && (v === null || typeof v !== "object")));
  const by = String(user?.name || user?.email || "User").trim();
  const now = new Date().toISOString();
  const ist = new Date(Date.now() + 19800000).toISOString();
  const editStamp = `${ist.slice(8, 10)}/${ist.slice(5, 7)}/${ist.slice(0, 4)} ${ist.slice(11, 19)}`;
  const isNew = !String(row.id || "").trim();
  const body = { ...clean, id: String(row.id || "").trim() || crypto.randomUUID(), syncSource: String(row.syncSource || "app"), syncStatus: String(row.syncStatus || "active"), updatedBy: by, updateTimestamp: now, item9001: editStamp, item9002: editStamp, item9003: editStamp, item9004: editStamp, ...(isNew ? { timestamp: now, createdBy: by } : {}) };
  const r = await fetch(kind === "PHP" ? "/api/php-item-master" : "/api/plate-item-master", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` }, body: JSON.stringify(body) });
  if (r.status === 401) { window.alert("Your login has expired. Please log in again, then save the item."); window.localStorage.removeItem("authToken"); window.location.hash = "#/login"; window.location.reload(); throw new Error("Login expired"); }
  if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || `Save failed (${r.status})`); }
  window.dispatchEvent(new CustomEvent(kind === "PHP" ? "sync-data-php_item_master" : "sync-data-plate_item_master"));
}
const STOCK_KEYS = new Set(["opening", "receipt", "production", "invoiced", "balance", "tallyStock", "tallyTimestamp", "stockValue", "output", "loadedQty", "openingQty", "hostingerSync", "syncInItemMaster", "planQty"]);

function useNpdAppData(light = false) {
  // light (NPD Item Form page, owner 14-Dec-2026): only ids / names / ERPs are needed, from the small catalog.
  const { items: fullItems, loading: fullLoading } = useNpdItemsWithoutStockState({ enabled: !light });
  const lightItems = useNpdItemNames({ enabled: light });
  const npdItems = light ? lightItems : fullItems;
  const npdLoading = light ? lightItems.length === 0 : fullLoading;
  const [phpItems, , phpLoading] = useData<any>("php_item_master", []);
  const [plateItems, , plateLoading] = useData<any>("plate_item_master", []);
  const overlay = useNpdOverlay();
  const npdWithOverlay = React.useMemo(() => (npdItems as any[]).map((item) => withNpdOverlay(item, overlay)), [npdItems, overlay]);
  return { npdItems: npdWithOverlay as any[], phpItems, plateItems, overlay, loading: Boolean(npdLoading || phpLoading || plateLoading) };
}

const childrenOf = (npd: any, rows: any[]) => rows.filter((row) => (s(row.npdId) && s(row.npdId) === s(npd.id)) || (s(npd.erp) && s(row.masterItemNameErpCode) === s(npd.erp)));
const parentOf = (row: any, npdItems: any[]) => npdItems.find((npd) => (s(row.npdId) && s(row.npdId) === s(npd.id)) || (s(row.masterItemNameErpCode) && s(row.masterItemNameErpCode) === s(npd.erp)));
// Owner, 14-Dec-2026: first column = the item's status in the NPD menu masters (Removed when the
// master marks it removed, else its own Active / Inactive status).
const masterStatus = (row: any) => {
  if (s(row.syncStatus).toLowerCase() === "removed") return "Removed";
  const own = s(row.status);
  return own ? own.charAt(0).toUpperCase() + own.slice(1).toLowerCase() : "Active";
};
const statusColumn: NpdAppColumn<any> = {
  key: "npdMasterStatus",
  label: "Status",
  value: masterStatus,
  render: (row) => {
    const value = masterStatus(row);
    const cls = value === "Active" ? "bg-emerald-100 text-emerald-800 border-emerald-300" : "bg-red-100 text-red-800 border-red-300";
    return <span className={`inline-block rounded border px-2 py-0.5 text-xs font-bold ${cls}`}>{value}</span>;
  },
};
const childLabel = (row: any) => <><b>{s(row.erpItemCode) || "-"}</b> · {s(row.itemName)} {s(row.category) ? <span className="text-slate-500">({s(row.category)})</span> : null}</>;

// Companies_Form in AppSheet: same order, required fields and options.
function companyFields(states: string[]): NpdField[] {
  return [
    { key: "name", label: "Company", required: true },
    { key: "email", label: "Email", type: "email", validIf: (row) => (s(row.email) && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s(row.email)) ? "Email is not valid." : "") },
    { key: "contactPerson", label: "Contact Person", required: true },
    { key: "contactNumber", label: "Contact Number", type: "number", required: true },
    { key: "salesPerson", label: "Sales Person", required: true },
    { key: "address", label: "Address", type: "longtext", required: true },
    { key: "district", label: "District", required: true },
    { key: "pin", label: "PIN", type: "number", required: true },
    { key: "state", label: "State", type: "enum", options: states, required: true },
    { key: "gstType", label: "GST Type", type: "enum", options: ["Registered", "Un-Registered"], required: true },
    { key: "panNo", label: "PAN No" },
    { key: "gstNo", label: "GST NO", required: true, validIf: (row) => (supplyFromGst(row.gstNo) ? "" : "Enter a valid 15-character GST number.") },
    { key: "gstSupplyType", label: "GST Supply Type", formula: (row) => supplyFromGst(row.gstNo) || "" },
    { key: "paymentTerms", label: "Payment Terms", type: "number" },
    { key: "openingBalance", label: "Opening Balance", type: "number" },
    { key: "overdues", label: "Overdues" },
    { key: "target", label: "Target" },
    { key: "reffPerson", label: "Reff. Person" },
    { key: "priority", label: "Priority" },
    { key: "followupFrequency", label: "Followup Frequency" },
    { key: "autoEmail", label: "Auto Email", type: "email" },
    { key: "followupApproval", label: "Followup Approval" },
  ];
}

export function NpdAppCompanies() {
  const [companies, , loading] = useData<Company>("companies", []);
  const [form, setForm] = useState<{ record: Company | null } | null>(null);
  const states = useMemo(() => [...new Set(companies.map((company) => s(company.state)).filter(Boolean))].sort(), [companies]);
  const fields = useMemo(() => companyFields(states), [states]);
  const { npdItems } = useNpdAppData();
  // Owner, 9-Dec-2026: same columns, in the same order, as Companies Master.
  const [firms] = useData<any>("firms", []);
  const firmNameById = useMemo(() => new Map((firms as any[]).map((firm) => [String(firm.id), String(firm.firmName || "")])), [firms]);
  const columns: NpdAppColumn<Company>[] = [
    { key: "name", label: "Company" },
    { key: "allowedFirm", label: "Allowed Firm", value: (c: any) => (c.orderFirmId ? firmNameById.get(String(c.orderFirmId)) || String(c.orderFirmId) : "All firms") },
    { key: "poApplicable", label: "PO Applicable", value: (c: any) => (c.poApplicable === "Yes" ? "Yes" : "No") },
    { key: "contactPerson", label: "Contact Person" },
    { key: "contactNumber", label: "Contact Number" },
    { key: "email", label: "Email Id" },
    { key: "address", label: "Address" },
    { key: "district", label: "District" },
    { key: "state", label: "State" },
    { key: "pin", label: "PIN" },
    { key: "gstNo", label: "GST No" },
    { key: "gstType", label: "GST Type" },
    { key: "gstSupplyType", label: "GST Supply Type", value: (c: any) => c.gstSupplyType || "INTRA_STATE" },
    { key: "panNo", label: "PAN No" },
    { key: "salesPerson", label: "Sales Person" },
    { key: "paymentTerms", label: "Payment Terms" },
    { key: "openingBalance", label: "Opening Balance" },
    { key: "overdues", label: "Overdues" },
    { key: "target", label: "Target" },
    { key: "reffPerson", label: "Reff. Person" },
    { key: "priority", label: "Priority" },
    { key: "followupFrequency", label: "Followup Frequency" },
    { key: "autoEmail", label: "Auto Email" },
    { key: "followupApproval", label: "Followup Approval" },
    { key: "deviationAllowed", label: "Deviation Allowed (%)" },
    { key: "toleranceAllowed", label: "Tolerance Allowed (%)" },
    { key: "tcs", label: "TCS on Sales", value: (c: any) => (String(c.tcsApplicable || "").toLowerCase() === "yes" ? `Yes (${Number(c.tcsRate || 0)}%)` : "No") },
    { key: "active", label: "Active", value: (c: any) => (c.active === "No" ? "No" : "Yes") },
    // Owner, 29-Dec-2026: Created By / Creation Timestamp (older companies came from AppSheet without them).
    { key: "createdBy", label: "Created By", value: (c: any) => String(c.createdBy || "").trim() || (String(c.updatedBy || "") === "Google Sheets Sync" ? "AppSheet" : "-") },
    { key: "createdAt", label: "Creation Timestamp", sortValue: (c: any) => String(c.createdAt || ""), value: (c: any) => { const d = c.createdAt ? new Date(c.createdAt) : null; return d && !isNaN(d.getTime()) ? d.toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-"; } },
  ];
  const sorted = useMemo(() => [...companies].sort((a, b) => s(a.name).localeCompare(s(b.name))), [companies]);
  return (
    <>
    {form && <NpdAppForm title="Company" fields={fields} record={form.record as any} onClose={() => setForm(null)} />}
    <NpdAppList
      onAdd={() => setForm({ record: null })}
      onEdit={(row) => setForm({ record: row })}
      title="NPD APP – Companies"
      rows={sorted}
      loading={Boolean(loading)}
      columns={columns}
      detailColumns={columns}
      searchPlaceholder="Search company, contact, email, GST…"
      titleOf={(row) => s(row.name)}
      linked={[{
        title: "NPD Items",
        render: (company) => {
          const rows = npdItems.filter((npd) => (s(npd.companyId) && s(npd.companyId) === s(company.id)) || norm(npd.customerName) === norm(company.name));
          return <NpdAppLinkedList rows={rows} empty="No NPD items for this company." label={(npd) => <><b>{s(npd.erp) || "-"}</b> · {s(npd.itemName || npd.name)}</>} />;
        },
      }]}
    />
    </>
  );
}

// NPD Item form = AppSheet "Add Item" form, with the owner's fixes (9-Dec-2026): B+B flute is 5 ply,
// B+C take-up 1.33, cutting size (L + B) OD x 2 + 40.
export const TAKE_UP: Record<string, number> = DEFAULT_NPD_PARAMS.takeUp; // defaults; live values: getNpdParams().takeUp
const P = () => getNpdParams();
export const BOX_TYPES = ["RSC", "DIE CUT", "NON - CONVENTIONAL", "ONE SIDE FLAP", "2 PLY ROLL", "SEPARATOR PLATE"];
const YES_NO = ["Yes", "No"];
const up = (value: unknown) => s(value).toUpperCase();
const n = (value: unknown) => { const parsed = Number(String(value ?? "").replace(/,/g, "")); return Number.isFinite(parsed) ? parsed : 0; };
const has = (value: unknown) => s(value) !== "";
const partPlyOf = (row: any) => partPly(row);
const plyOf = (row: any) => (["A", "B", "C", "E"].includes(up(row.fluteType)) ? 3 : ["B+C", "B+E", "B+B"].includes(up(row.fluteType)) ? 5 : "");
const odOf = (row: any, id: unknown) => (has(id) ? n(id) + (Number(row.ply) === 3 ? getNpdParams().odAdd3 : Number(row.ply) === 5 ? getNpdParams().odAdd5 : 0) : "");

export type NpdPartLinks = { phpItems: any[]; plateItems: any[]; open: (kind: "PHP" | "PLATE", record: any | null, npd: any) => void; remove?: (draftKey: string) => void };

// AppSheet "Related PLATE / PHP ITEM MASTERs" (owner, 9-Dec-2026): linked items listed inside the NPD form,
// with Edit and + Add (filled with this NPD's ERP and company); needed when the item says Yes.
function RelatedParts({ kind, npd, links }: { kind: "PHP" | "PLATE"; npd: any; links: NpdPartLinks }) {
  const rows = childrenOf(npd, kind === "PHP" ? links.phpItems : links.plateItems);
  const name = kind === "PHP" ? "PHP" : "Plate";
  return (
    <div className="rounded-lg border border-slate-300">
      {rows.length ? (
        <ul className="divide-y divide-slate-200">
          {rows.map((part) => (
            <li key={s(part.draftKey) || s(part.id) || s(part.erpItemCode)} className={`flex items-start justify-between gap-2 p-2 text-sm text-black ${part.draftKey ? "bg-yellow-50" : ""}`}>
              <div>
                <div>{childLabel(part)}{part.draftKey ? <span className="ml-2 rounded bg-amber-200 px-1.5 py-0.5 text-[11px] font-bold text-black">New line</span> : null}</div>
                <div className="text-xs text-black">Size {size(part.length, part.breadth, part.height) || "-"} · Ply {s(part.noOfPly) || "-"} · Rate {s(part.rate) || "-"}</div>
              </div>
              <div className="flex shrink-0 gap-1">
                <button type="button" onClick={() => links.open(kind, part, npd)} className="rounded border border-orange-600 px-2 py-1 text-xs font-bold text-orange-700">Edit</button>
                {part.draftKey && links.remove ? <button type="button" onClick={() => links.remove!(s(part.draftKey))} className="rounded border border-red-600 px-2 py-1 text-xs font-bold text-red-700">Remove</button> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : <div className="p-2 text-sm text-slate-700">No {name} item linked yet.</div>}
      <div className="border-t border-slate-200 p-2">
        <button type="button" onClick={() => links.open(kind, null, npd)} className="rounded bg-orange-600 px-3 py-1.5 text-xs font-bold text-white">+ Add {name} Item</button>
      </div>
    </div>
  );
}

export function npdFields(args: { companies: Company[]; npdItems: any[]; colours: string[]; links?: NpdPartLinks; gstRates?: string[]; materialErps?: Set<string>; qcRecords?: QcRec[]; qcFileNos?: string[]; qcLocations?: string[] }): NpdField[] {
  const { companies, npdItems, colours } = args;
  const gstRates = args.gstRates && args.gstRates.length ? args.gstRates : ["0", "5", "12", "18", "28"];
  const companyOptions = companies.map((company) => s(company.name)).filter(Boolean).sort();
  const company = (row: any) => companies.find((entry) => norm(entry.name) === norm(row.customerName));
  const boxType = (row: any) => up(row.boxType);
  const sec = (section: string, list: NpdField[]) => list.map((field) => ({ ...field, section }));
  const req = true;
  const notRoll = (row: any) => boxType(row) !== "2 PLY ROLL";
  // Owner, 26-Dec-2026: an Inactive NPD item saves without the other required fields.
  const inactive = (row: any) => s(row.status).toLowerCase() === "inactive";
  return applyFormulaOverrides("NPD", [
    ...sec("Item", [
      { key: "boxType", label: "Box Type", type: "enum", options: BOX_TYPES, required: req },
      // Owner, 31-Dec-2026: HSN Code from the box type (NPD Parameters › HSN by box type).
      { key: "hsnCode", label: "HSN Code", formula: (row) => s(getNpdParams().hsnByBoxType?.[boxType(row)]) || s(row.hsnCode) },
      { key: "customerName", label: "Company Name", type: "enum", options: companyOptions, required: req },
      { key: "contactPerson", label: "Contact Person", formula: (row) => s(company(row)?.contactPerson) },
      { key: "contactNumber", label: "Contact Number", formula: (row) => s(company(row)?.contactNumber) },
      { key: "email", label: "Email", formula: (row) => s(company(row)?.email) },
      // Owner, 26-Dec-2026 (option B): Nick Name + Upload Artwork / Spec Card, saved at once in the app.
      // Owner, 28-Dec-2026: Nick Name or Item Name — one of the two is enough.
      { key: "nickName", label: "Nick Name", required: (row) => !s(row.itemName) },
      {
        key: "itemName", label: "Item Name", required: (row) => !s(row.nickName),
        // Owner, 14-Dec-2026: no duplicate Item Name (spaces and capital/small letters ignored, removed items included).
        validIf: (row) => {
          const name = norm(row.itemName);
          if (!name) return "";
          const clash = npdItems.find((item) => norm(item.itemName || item.name) === name && s(item.id) !== s(row.id));
          return clash ? `Item Name already exists under ERP ${s(clash.erp)}.` : "";
        },
      },
      {
        key: "erp", label: "ERP", required: req,
        // Owner, 14-Dec-2026: ERP is locked = highest 8-digit ERP + 1 for a new item; an existing item keeps its ERP.
        formula: (row) => {
          if (s(row.id) && s(row.erp)) return s(row.erp);
          const max = Math.max(94960026, ...npdItems.filter((item) => s(item.id) !== s(row.id)).map((item) => n(item.erp)).filter((value) => value > 0 && value < 100000000));
          // Owner, 29-Dec-2026: skip an ERP a store material already uses.
          let next = max + 1;
          while (args.materialErps?.has(String(next))) next += 1;
          return String(next);
        },
        validIf: (row) => {
          const erp = s(row.erp);
          const clash = erp ? npdItems.find((item) => s(item.erp) === erp && s(item.id) !== s(row.id)) : null;
          return clash ? `ERP ${erp} already exists (${s(clash.itemName || clash.name)}).` : "";
        },
      },
      // Owner, 14-Dec-2026: GST Rate is mandatory; options from the GST Rate Master, 5% for a new item.
      { key: "gstRate", label: "GST Rate (%)", type: "enum", options: gstRates, required: req, initial: () => (gstRates.includes("5") ? "5" : "") },
      { key: "uom", label: "UOM", type: "enum", options: ["PCS", "KGS"], required: req },
      { key: "status", label: "Status", type: "enum", options: ["Active", "Inactive"], required: req, initial: () => "Active" },
    ]),
    ...sec("Size", [
      { key: "fluteType", label: "Flute Type", type: "enum", options: Object.keys(P().takeUp), required: req },
      { key: "ply", label: "Ply", formula: plyOf },
      { key: "noOfParts", label: "No Of Parts", type: "number", required: req },
      { key: "idToOd2", label: "Id to Od 2", formula: (row) => (Number(row.ply) === 3 ? P().idToOd3 : Number(row.ply) === 5 ? P().idToOd5 : "") },
      { key: "lengthId", label: "Length (ID)", labelFor: (row) => (["DIE CUT", "NON - CONVENTIONAL"].includes(boxType(row)) ? "Open Length" : "Length (ID)"), type: "number", required: notRoll },
      { key: "breadthId", label: "Breadth (ID)", labelFor: (row) => (["DIE CUT", "NON - CONVENTIONAL"].includes(boxType(row)) ? "Open Breadth" : "Breadth (ID)"), type: "number", required: notRoll },
      { key: "heightId", label: "Height (ID)", type: "number", required: notRoll, showIf: (row) => boxType(row) !== "DIE CUT" },
      { key: "lengthOd", label: "Length (OD)", formula: (row) => odOf(row, row.lengthId) },
      { key: "breadthOd", label: "Breadth (OD)", formula: (row) => odOf(row, row.breadthId) },
      { key: "heightOd", label: "Height (OD)", formula: (row) => odOf(row, row.heightId) },
      // Owner, 21-Dec-2026: Flap Size is rounded UP to a whole number (150.5 -> 151), everywhere in the app.
      { key: "flapSize", label: "Flap Size", formula: (row) => (boxType(row) === "DIE CUT" ? 0 : Number(row.ply) === 5 ? Math.ceil(n(row.breadthOd) / 2 + 1) : Number(row.ply) === 3 ? Math.ceil(n(row.breadthOd) / 2) : "") },
    ]),
    ...sec("Paper Spec", [
      { key: "psL1", label: "PS-L1", type: "number", required: req }, { key: "psL1Bf", label: "PS L1-BF", type: "number", required: req },
      { key: "psF1", label: "PS F1", type: "number", required: req }, { key: "psF1Bf", label: "PS F1-BF", type: "number", required: req },
      { key: "psL2", label: "PS L2", type: "number", required: req }, { key: "psL2Bf", label: "PS L2-BF", type: "number", required: req },
      { key: "psF2", label: "PS F2", type: "number", required: req }, { key: "psF2Bf", label: "PS F2-BF", type: "number", required: req },
      { key: "psL3", label: "PS L3", type: "number", required: req }, { key: "psL3Bf", label: "PS L3-BF", type: "number", required: req },
      { key: "takeUpFactor", label: "Take up Factor", formula: (row) => P().takeUp[up(row.fluteType)] ?? "" },
      // AppSheet stores Calculated B GSM and Calculated Weight per Box as whole numbers (column type Number).
      { key: "calculatedBGsm", label: "Calculated B GSM", formula: (row) => (has(row.erp) ? Math.round(n(row.psL1) + n(row.psF1) * n(row.takeUpFactor) + n(row.psL2) + n(row.psF2) * n(row.takeUpFactor) + n(row.psL3)) : "") },
      { key: "standardBGsm", label: "Standard B GSM", type: "number", required: req },
    ]),
    ...sec("Strength", [
      { key: "materialWeightInsideInOneBox", label: "Material Weight inside in One Box", type: "number", required: req },
      { key: "stackHeight", label: "Stack Height", type: "number", required: req },
      { key: "safetyFactor", label: "Safety Factor", type: "number" },
      { key: "csKgStd", label: "CS (Kg) Std", type: "number", required: req },
      { key: "csKgTarget", label: "CS (Kg) Target", type: "number", required: req },
      { key: "bsKgCm2Std", label: "BS (kg/cm2) Std", type: "number", required: req },
      {
        // AppSheet: initial value, editable (owner, 10-Dec-2026): follows the formula until typed in.
        key: "bsKgCm2Calculated", label: "BS (kg/cm2) Calculated", type: "number",
        suggest: (row) => Math.round(((has(row.psL1) ? n(row.psL1) * n(row.psL1Bf) / 1000 : 0) + (has(row.psF1) ? n(row.psF1) * n(row.psF1Bf) / 2000 : 0) + (has(row.psF2) ? n(row.psF2) * n(row.psF2Bf) / 2000 : 0) + (has(row.psL2) ? n(row.psL2) * n(row.psL2Bf) / 1000 : 0) + (has(row.psL3) ? n(row.psL3) * n(row.psL3Bf) / 1000 : 0)) * 100) / 100,
      },
    ]),
    ...sec("Weight", [
      { key: "standardWeightGms", label: "Standard Weight (gms)", type: "number", required: req },
      {
        key: "calculatedWeightPerBox", label: "Calculated Sheet Weight For One Box",
        formula: (row) => (boxType(row) === "RSC"
          ? Math.round((2 * (n(row.lengthOd) + n(row.breadthOd) + 40)) * (2 * n(row.flapSize) + n(row.heightOd) + 16) * n(row.calculatedBGsm) / 1000000)
          : boxType(row) === "DIE CUT" && n(row.dieCutUps) > 0 ? Math.round(n(row.lengthOd) * n(row.breadthOd) * n(row.calculatedBGsm) / (1000000 * n(row.dieCutUps))) : 0),
      },
      { key: "stitchingGluing", label: "Stitching / Gluing", type: "enum", options: ["Stitching", "Gluing"], required: req },
      { key: "weightAndPackDetails", label: "Weight and Pack Details" },
    ]),
    ...sec("Reel Spec", [
      { key: "rsl1", label: "RSL1", type: "number", required: req }, { key: "rsl1Bf", label: "RSL1-BF", type: "number", required: req },
      { key: "rsf2", label: "RSF2", type: "number", required: req }, { key: "rsf2Bf", label: "RSF2-BF", type: "number", required: req },
      { key: "rsl3", label: "RSL3", type: "number", required: req }, { key: "rsl3Bf", label: "RSL3-BF", type: "number", required: req },
      { key: "rsf4", label: "RSF4", type: "number", required: req }, { key: "rsf4Bf", label: "RSF4-BF", type: "number", required: req },
      { key: "rsl5", label: "RSL5", type: "number", required: req }, { key: "rsf5Bf", label: "RSF5-BF", type: "number", required: req },
    ]),
    ...sec("Printing", [
      { key: "printingColour1", label: "Printing Color 1", type: "enum", options: colours },
      { key: "printingColour2", label: "Printing Color 2", type: "enum", options: colours },
      { key: "printingColour3", label: "Printing Color 3", type: "enum", options: colours },
      { key: "plainBox", label: "Non Printed Box", type: "enum", options: ["Non Printed"], showIf: (row) => !has(row.printingColour1) && !has(row.printingColour2) && !has(row.printingColour3) },
      { key: "printingBlockItemName", label: "Printing Block Item Name", formula: (row) => (has(row.itemName) ? `${s(row.itemName)} Printing Block` : "") },
    ]),
    ...sec("Plate / PHP", [
      { key: "whetherPlateApplicable", label: "Whether Plate Applicable", type: "enum", options: YES_NO, required: req },
      { key: "whetherPhpApplicable", label: "Whether PHP Applicable", type: "enum", options: YES_NO, required: req },
      ...(args.links ? [
        { key: "relatedPlateItems", label: "Add Plate Items", type: "custom", showIf: (row) => s(row.whetherPlateApplicable) === "Yes",
          validIf: (row) => (s(row.whetherPlateApplicable) === "Yes" && !childrenOf(row, args.links!.plateItems).length ? "Whether Plate Applicable is Yes: add at least one Plate item." : ""),
          render: (row) => <RelatedParts kind="PLATE" npd={row} links={args.links!} /> } as NpdField,
        { key: "relatedPhpItems", label: "Add PHP Item", type: "custom", showIf: (row) => s(row.whetherPhpApplicable) === "Yes",
          validIf: (row) => (s(row.whetherPhpApplicable) === "Yes" && !childrenOf(row, args.links!.phpItems).length ? "Whether PHP Applicable is Yes: add at least one PHP item." : ""),
          render: (row) => <RelatedParts kind="PHP" npd={row} links={args.links!} /> } as NpdField,
      ] : []),
    ]),
    ...sec("Production", [
      // Owner 11-Dec-2026: as AppSheet, Die Cut Ups always shown; Boxes per Sheet shown only for DIE CUT.
      { key: "dieCutUps", label: "No Of Die Cut Ups (No Of Boxes In One Die Sheet)", type: "number" },
      { key: "boxesPerSheetDieCut", label: "No. of Boxes per Sheet in case of Die Cut Box", type: "number", showIf: (row) => boxType(row) === "DIE CUT" },
      { key: "manualRapc", label: "Manual RAPC", type: "number", showIf: (row) => boxType(row) === "2 PLY ROLL", required: (row) => boxType(row) === "2 PLY ROLL" },
      {
        key: "rapcForSingleBox", label: "RAPC for single box",
        // Owner, 10-Dec-2026: DIE CUT has no Height, so RAPC for single box / UPS / Cutting with Trimming /
        // Reel Size stay blank (AppSheet gave meaningless numbers, e.g. UPS 117).
        // Owner, 26-Dec-2026: match AppSheet again — DIE CUT calculates like RSC / ONE SIDE FLAP.
        formula: (row) => (["RSC", "DIE CUT"].includes(boxType(row)) ? 2 * n(row.flapSize) + P().singleBoxAdd + n(row.heightOd)
          : boxType(row) === "ONE SIDE FLAP" ? n(row.flapSize) + n(row.heightOd) + P().singleBoxAdd
          : boxType(row) === "NON - CONVENTIONAL" ? 2 * (n(row.lengthOd) + n(row.breadthOd)) + P().nonConvAdd + P().singleBoxAdd : ""),
      },
      // AppSheet: initial value, editable (owner, 10-Dec-2026): 2230 / RAPC for single box until typed in.
      { key: "ups", label: "UPS", type: "number", suggest: (row) => (n(row.rapcForSingleBox) > 0 ? Math.floor(P().reelWidth / n(row.rapcForSingleBox)) : "") },
      {
        key: "rapc", label: "RAPC",
        formula: (row) => (!has(row.erp) ? "" : boxType(row) === "2 PLY ROLL" ? n(row.manualRapc)
          : boxType(row) === "NON - CONVENTIONAL" ? ((n(row.lengthOd) + n(row.breadthOd)) * 2 + P().nonConvAdd) * n(row.ups) + P().reelAdd
          : boxType(row) === "ONE SIDE FLAP" ? (n(row.flapSize) + n(row.heightOd)) * n(row.ups) + P().reelAdd
          : ["RSC", "DIE CUT"].includes(boxType(row)) ? (n(row.lengthOd) + n(row.breadthOd)) * 2 + P().rapcAdd : ""),
      },
      {
        key: "cuttingWithTrimming", label: "Cutting with Trimming",
        formula: (row) => (["ONE SIDE FLAP", "DIE CUT"].includes(boxType(row)) ? (n(row.lengthId) + 10) * n(row.ups) + 16
          : !n(row.breadthId) ? n(row.lengthId)
          : n(row.noOfParts) === 1 ? (n(row.lengthId) + n(row.breadthId)) * 2 + n(row.idToOd2) + P().trimAdd
          : n(row.noOfParts) === 2 ? n(row.lengthId) + n(row.breadthId) + n(row.idToOd2) + P().trimAdd : ""),
      },
      {
        key: "cuttingSize", label: "Cutting Size",
        formula: (row) => (!has(row.erp) ? "" : boxType(row) === "NON - CONVENTIONAL" ? 2 * n(row.flapSize) + n(row.heightOd) + 20
          : ["RSC", "DIE CUT", "ONE SIDE FLAP"].includes(boxType(row)) ? (n(row.lengthOd) + n(row.breadthOd)) * 2 + P().rapcAdd : ""),
      },
      { key: "reelSize", label: "Reel Size", formula: (row) => ((2 * n(row.flapSize) + n(row.heightOd)) * n(row.ups) + P().reelAdd) },
    ]),
    // Owner, 28-Dec-2026: Spec Card / Artwork links typed in the form (saved with Save); upload box removed.
    ...sec("Spec Card & Artwork", [
      { key: "artworkUpload", label: "Spec Card (paste link)", validIf: (row) => (s(row.artworkUpload) && !/^https?:\/\//i.test(s(row.artworkUpload)) ? "Spec Card link must start with http:// or https://" : "") },
      { key: "url", label: "Artwork (paste link)", validIf: (row) => (s(row.url) && !/^https?:\/\//i.test(s(row.url)) ? "Artwork link must start with http:// or https://" : "") },
    ]),
    // Owner, 02-Jan-2027: QC File No. / Index No. / Zone / Sample No. — same records as QC › QC Update Form.
    ...(args.qcRecords ? sec("QC Details", [
      { key: "qcFileNo", label: "File No.", type: "enum", options: (row) => { const list = args.qcFileNos || []; return s(row.qcFileNo) && !list.includes(s(row.qcFileNo)) ? [...list, s(row.qcFileNo)] : list; } },
      { key: "qcIndexNo", label: "Index No. (auto, next in the file)", formula: (row) => indexFor(args.qcRecords || [], row) },
      { key: "qcZoneNo", label: "Control Sample Zone", type: "enum", options: (row) => (s(row.qcZoneNo) && !QC_ZONES.includes(s(row.qcZoneNo)) ? [...QC_ZONES, s(row.qcZoneNo)] : QC_ZONES) },
      { key: "qcSampleNo", label: "Control Sample No. (suggested)", suggest: (row) => sampleFor(args.qcRecords || [], row) },
      { key: "qcLocation", label: "Sample Location", type: "enum", options: (row) => { const list = args.qcLocations || []; return s(row.qcLocation) && !list.includes(s(row.qcLocation)) ? [...list, s(row.qcLocation)] : list; } },
    ] as NpdField[]) : []),
  ]).map((field) => (field.key === "status" || !field.required ? field : { ...field, required: (row: any) => !inactive(row) && (typeof field.required === "function" ? Boolean((field.required as any)(row)) : Boolean(field.required)) }));
}

// AppSheet slice "Incomplete Item" (owner, 10-Dec-2026): AND(ISBLANK([BOX TYPE]), ISBLANK([RAPC])).
export { isIncompleteNpd } from "../lib/npdIncomplete";
import { QC_ZONES, indexFor, latestQcFor, sampleFor, type QcRec } from "../lib/npdQcDetails";
import { saveNpdOverlay, uploadNpdFile, useNpdOverlay, withNpdOverlay } from "../lib/npdOverlay";
import { npdMissingFields } from "../lib/npdIncomplete";

export function NpdAppNpdItems({ incomplete = false, openForm = false }: { incomplete?: boolean; openForm?: boolean } = {}) {
  const { npdItems, phpItems, plateItems, loading } = useNpdAppData(openForm);
  const navigate = useNavigate();
  const [companies] = useData<Company>("companies", []);
  const [form, setFormState] = useState<{ record: any | null } | null>(null);
  // Owner, 14-Dec-2026: "NPD Item Form" menu opens a new NPD Item form straight away (once data is loaded).
  const openedRef = React.useRef(false);
  const [formKey, setFormKey] = useState(0);
  React.useEffect(() => {
    if (!openForm || openedRef.current || loading || !npdItems.length) return;
    openedRef.current = true;
    setFormState({ record: null });
  }, [openForm, loading, npdItems.length]);
  // Child line items (owner, 9-Dec-2026): PHP / Plate items added inside the open NPD form; any number
  // of each. In trial mode they live only in the open form; at switch-over they save with the NPD.
  const [drafts, setDrafts] = useState<Array<{ draftKey: string; kind: "PHP" | "PLATE"; row: any }>>([]);
  const setForm = (next: { record: any | null } | null) => { setDrafts([]); setFormState(next); };
  // Printing colours come from the Printing Colour Master (NPD APP), plus any colour already used on an item.
  const [colourMaster] = useData<any>("printing_color_masters", []);
  const colours = useMemo(() => [...new Set([...colourMaster.map((row: any) => s(row.name)), ...npdItems.flatMap((item) => [s(item.printingColour1), s(item.printingColour2), s(item.printingColour3)])].filter(Boolean))].sort(), [colourMaster, npdItems]);
  const [partForm, setPartForm] = useState<{ kind: "PHP" | "PLATE"; record: any | null; prefill?: any } | null>(null);
  const draftRows = (kind: "PHP" | "PLATE") => drafts.filter((draft) => draft.kind === kind).map((draft) => ({ ...draft.row, draftKey: draft.draftKey }));
  const allPhp = useMemo(() => [...phpItems, ...draftRows("PHP")], [phpItems, drafts]);
  const allPlate = useMemo(() => [...plateItems, ...draftRows("PLATE")], [plateItems, drafts]);
  const links = useMemo<NpdPartLinks>(() => ({
    phpItems: allPhp,
    plateItems: allPlate,
    open: (kind, record, npd) => setPartForm({ kind, record, prefill: record ? undefined : { masterItemNameErpCode: s(npd.erp), company: s(npd.customerName), npdId: s(npd.id), npdItemName: s(npd.itemName || npd.name), boxType: s(npd.boxType) } }),
    remove: (draftKey) => setDrafts((prev) => prev.filter((draft) => draft.draftKey !== draftKey)),
  }), [allPhp, allPlate]);
  const acceptPart = (row: any) => {
    if (!partForm) return;
    const kind = partForm.kind;
    const key = s(partForm.record?.draftKey) || `draft-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setDrafts((prev) => {
      const line = { draftKey: key, kind, row: { ...row, draftKey: key } };
      return prev.some((draft) => draft.draftKey === key) ? prev.map((draft) => (draft.draftKey === key ? line : draft)) : [...prev, line];
    });
    setPartForm(null);
  };
  // Owner, 28-Dec-2026: trial mode removed — the NPD item (and its new PHP / Plate lines) save in the ERP.
  // The AppSheet sync stays on; Nick Name goes to the app's own table.
  const { user } = useAuth();
  const saveNpd = async (row: any) => {
    const clean = (r: any) => Object.fromEntries(Object.entries(r).filter(([k, v]) => !k.startsWith("__") && k !== "draftKey" && k !== "npdExtras" && (v === null || typeof v !== "object")));
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` };
    const post = async (url: string, body: any) => {
      const r = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
      if (r.status === 401) {
        // Owner, 31-Dec-2026: the login lasts 24 hours; a page left open longer still shows data but cannot save.
        window.alert("Your login has expired. Please log in again, then save the item.");
        window.localStorage.removeItem("authToken");
        window.location.hash = "#/login";
        window.location.reload();
        throw new Error("Login expired");
      }
      if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || `Save failed (${r.status})`); }
    };
    const by = s((user as any)?.name || (user as any)?.email || "User");
    const now = new Date().toISOString();
    const id = s(row.id) || crypto.randomUUID();
    const erp = s(row.erp);
    if (!erp) throw new Error("ERP is missing.");
    // Owner, 28-Dec-2026: the form's own 9001–9004 values are not sent (they blanked them); the edit time is set below.
    const { nickName, url, artworkUpload, item9001: _a, item9002: _b, item9003: _c, item9004: _d, qcFileNo, qcIndexNo: _qi, qcZoneNo, qcSampleNo, qcLocation, ...rest } = clean(row) as any;
    // Owner, 31-Dec-2026: 9001–9004 = time of this edit (dd/mm/yyyy hh:mm:ss, India time).
    const ist = new Date(Date.now() + 19800000).toISOString();
    const editStamp = `${ist.slice(8, 10)}/${ist.slice(5, 7)}/${ist.slice(0, 4)} ${ist.slice(11, 19)}`;
    await post("/api/npd", { ...rest, id, erp, syncSource: s(row.syncSource) || "app", syncStatus: s(row.syncStatus) || "active", updatedBy: by, updateTimestamp: now, item9001: editStamp, item9002: editStamp, item9003: editStamp, item9004: editStamp, ...(s(row.id) ? {} : { timestamp: now, createdBy: by }) });
    for (const draft of drafts) {
      const table = draft.kind === "PHP" ? "/api/php-item-master" : "/api/plate-item-master";
      await post(table, { ...clean(draft.row), id: crypto.randomUUID(), npdId: id, masterItemNameErpCode: erp, syncSource: "app", syncStatus: "active", updatedBy: by, updateTimestamp: now, timestamp: now, createdBy: by, item9001: editStamp, item9002: editStamp, item9003: editStamp, item9004: editStamp });
    }
    const overlayUpdates: Record<string, string> = {};
    if (s(nickName) !== s(form?.record?.nickName)) overlayUpdates.nickName = s(nickName);
    if (s(url) !== s(form?.record?.url)) overlayUpdates.url = s(url);
    if (s(artworkUpload) !== s(form?.record?.artworkUpload)) overlayUpdates.artworkUpload = s(artworkUpload);
    if (Object.keys(overlayUpdates).length) await saveNpdOverlay("NPD", erp, overlayUpdates);
    // QC Details → the same QC update record as QC › QC Update Form; the server keeps numbers unique.
    const ownQc = latestQcFor(qcRecords, id, erp) as any;
    const qcChanged = ["fileNo", "zoneNo", "sampleNo", "location"].some((f) => s(({ fileNo: qcFileNo, zoneNo: qcZoneNo, sampleNo: qcSampleNo, location: qcLocation } as any)[f]) !== s(ownQc?.[f]));
    if ((s(qcFileNo) || s(qcZoneNo) || s(qcLocation)) && qcChanged) {
      const rowForNumbers = { id, erp, qcFileNo, qcZoneNo };
      const r = await fetch("/api/qc-update-records/save", { method: "POST", headers, body: JSON.stringify({ id: crypto.randomUUID(), npdId: id, erpNo: erp, itemName: s(row.itemName || row.name), fileNo: s(qcFileNo), indexNo: s(qcFileNo) ? indexFor(qcRecords, rowForNumbers) : "", zoneNo: s(qcZoneNo), sampleNo: s(qcSampleNo) || (s(qcZoneNo) ? sampleFor(qcRecords, rowForNumbers) : ""), location: s(qcLocation), remarks: s(ownQc?.remarks), updateDate: now.slice(0, 10) }) });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`Item saved, but QC details not saved: ${body.error || r.status}`);
      if (Array.isArray(body.notes) && body.notes.length) window.alert(body.notes.join("\n"));
      window.dispatchEvent(new CustomEvent("sync-data-qc_update_records"));
    }
    ["npd", "php_item_master", "plate_item_master"].forEach((k) => window.dispatchEvent(new CustomEvent(`sync-data-${k}`)));
    setDrafts([]);
  };
  const paramsVersion = useNpdParams();
  const [gstMasters] = useData<any>("gst_rate_masters", []);
  const gstRates = useMemo(() => [...new Set(gstMasters.filter((entry: any) => entry.active !== "No" && !isExportGstRateMaster(entry)).map((entry: any) => Number(entry.rate || 0)).filter((rate: number) => Number.isFinite(rate)))].sort((a, b) => a - b).map(String), [gstMasters]);
  const [materialRows] = useData<any>("materials", [], { firmScope: "all", fields: ["id", "erpCode"], storageKey: "material-erps" });
  const materialErps = useMemo(() => new Set((materialRows as any[]).map((m) => String(m.erpCode || "").trim()).filter(Boolean)), [materialRows]);
  const [qcRecords] = useData<any>("qc_update_records", [], { firmScope: "all" });
  const [qcFileNoRows] = useData<any>("qc_file_no_masters", [], { firmScope: "all" });
  const [qcLocationRows] = useData<any>("qc_block_location_masters", [], { firmScope: "all" });
  const qcFileNos = useMemo(() => [...new Set((qcFileNoRows as any[]).filter((r) => s(r.active || "Yes").toLowerCase() !== "no").map((r) => s(r.fileNo)).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [qcFileNoRows]);
  const qcLocations = useMemo(() => [...new Set((qcLocationRows as any[]).filter((r) => s(r.active || "Yes").toLowerCase() === "yes").map((r) => s(r.name)).filter(Boolean))].sort(), [qcLocationRows]);
  const fields = useMemo(() => npdFields({ companies, npdItems, colours, links, gstRates, materialErps, qcRecords, qcFileNos, qcLocations }), [companies, npdItems, colours, links, paramsVersion, gstRates, materialErps, qcRecords, qcFileNos, qcLocations]);
  const partCategories = useMemo(() => [...new Set([...phpItems, ...plateItems].map((row: any) => s(row.category)).filter(Boolean))].sort(), [phpItems, plateItems]);
  const partFormFields = useMemo(() => (partForm ? partFields({ kind: partForm.kind, npdItems, rows: partForm.kind === "PHP" ? allPhp : allPlate, categories: partCategories }) : []), [partForm, npdItems, allPhp, allPlate, partCategories, paramsVersion]);
  const columns: NpdAppColumn<any>[] = [
    statusColumn,
    ...(incomplete ? [{ key: "npdMissing", label: "Missing", value: (row: any) => npdMissingFields(row).join(", "), render: (row: any) => <span className="font-bold text-red-700">{npdMissingFields(row).join(", ")}</span> } as NpdAppColumn<any>] : []),
    { key: "erp", label: "ERP" },
    { key: "itemName", label: "Item Name", value: (row) => row.itemName || row.name },
    { key: "nickName", label: "Nick Name" },
    { key: "customerName", label: "Customer" },
    { key: "boxType", label: "Box Type" },
    { key: "fluteType", label: "Flute" },
    { key: "ply", label: "Ply" },
    { key: "idSize", label: "Size ID (L × B × H)", value: (row) => size(row.lengthId, row.breadthId, row.heightId) },
    { key: "uom", label: "UOM" },
  ];
  // Owner, 9-Dec-2026: the table shows every NPD column except the printing-block PO / MRR / debit note /
  // customer PO columns below (also left out of the details).
  const detail = useMemo(() => { const shown = NPD_COLUMNS.filter((column) => !STOCK_KEYS.has(column.key) && !NPD_HIDDEN_KEYS.has(column.key)); return [...shown.filter((column) => !NPD_LAST_KEYS.includes(column.key)), ...NPD_LAST_KEYS.map((key) => shown.find((column) => column.key === key)).filter((column): column is (typeof shown)[number] => Boolean(column))]; }, []);
  // Owner, 26-Dec-2026: all columns back in the table; pages of 50 keep it smooth.
  // Owner, 26-Dec-2026: Spec Card / Artwork show an Open button instead of the long link.
  // Owner, 28-Dec-2026: Spec Card / Artwork links are edited right here (Open + paste link + Save).
  const openLink = (key: string): NpdAppColumn<any> => ({ key, label: key === "url" ? "Artwork" : "Spec Card", render: (row) => (
    <div onClick={(event) => event.stopPropagation()}><LinkEditCell erp={s(row.erp)} field={key as "url" | "artworkUpload"} value={s(row[key])} /></div>
  ) });
  const tableColumns = useMemo<NpdAppColumn<any>[]>(() => [...columns, ...detail.filter((column) => !columns.some((shown) => shown.key === column.key))].map((column) => (column.key === "artworkUpload" || column.key === "url" ? { ...column, ...openLink(column.key), label: column.label } : column)).concat([
    { key: "hsnCode", label: "HSN Code", value: (row: any) => s(row.hsnCode) },
    // Owner, 28-Dec-2026: Created By and Time at the end.
    { key: "createdBy", label: "Created By", value: (row: any) => s(row.createdBy) || (s(row.syncSource) === "google_sheets" ? "AppSheet" : s(row.updatedBy)) },
    { key: "timestamp", label: "Time", sortValue: (row: any) => String(row.timestamp || ""), value: (row: any) => { const t = s(row.timestamp); const d = t ? new Date(t) : null; return d && !isNaN(d.getTime()) ? d.toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : t; } },
    // Owner, 31-Dec-2026: who edited last and when (the list opens sorted by this, newest first).
    { key: "updatedBy", label: "Last Edited By", value: (row: any) => s(row.updatedBy) === "Google Sheets Sync" ? "AppSheet" : s(row.updatedBy) },
    { key: "updateTimestamp", label: "Last Edited", sortValue: (row: any) => String(row.updateTimestamp || row.timestamp || ""), value: (row: any) => { const t = s(row.updateTimestamp); const d = t ? new Date(t) : null; return d && !isNaN(d.getTime()) ? d.toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : t; } },
    // Owner, 29-Dec-2026: open this item's New Spec card.
    { key: "newSpec", label: "Spec Card", render: (row: any) => s(row.erp) ? <a href={`#/masters/spec?erp=${encodeURIComponent(s(row.erp))}`} target="_blank" rel="noopener noreferrer" onClick={(event) => event.stopPropagation()} className="inline-block whitespace-nowrap rounded border border-indigo-700 bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-800">New Spec</a> : null },
  ] as NpdAppColumn<any>[]), [detail]);
  const sorted = useMemo(() => [...npdItems].filter((row) => !incomplete || (masterStatus(row) !== "Removed" && npdMissingFields(row).length > 0)).sort((a, b) => Number(s(b.erp)) - Number(s(a.erp))), [npdItems, incomplete]);
  return (
    <>
    {form && <NpdAppForm asPage key={formKey} title="NPD Item" fields={fields} record={form.record} saveEnabled onSave={saveNpd} onClose={() => { if (openForm) { setForm(null); if (window.history.length > 1) navigate(-1); else navigate("/"); } else setForm(null); }} />}
    {openForm && !form && <div className="p-6 text-sm font-semibold text-slate-700">Loading NPD Item form…</div>}
    {partForm && <NpdAppForm key={`${partForm.kind}-${s(partForm.record?.id) || "new"}`} title={partForm.kind === "PHP" ? "PHP Item" : "Plate Item"} fields={partFormFields} record={partForm.record} prefill={partForm.prefill} onClose={() => setPartForm(null)} saveEnabled={Boolean(s(partForm.record?.id))} onSave={s(partForm.record?.id) ? (row: any) => savePartItem(partForm.kind, row, user) : undefined} onAccept={s(partForm.record?.id) ? undefined : acceptPart} acceptLabel={partForm.record?.draftKey ? "Update line" : "Add to NPD"} />}
    {!openForm && !form && (
    <NpdAppList
      onAdd={incomplete ? undefined : () => setForm({ record: null })}
      onEdit={(row) => { const qc = latestQcFor(qcRecords, row.id, row.erp) as any; setForm({ record: { ...row, itemName: row.itemName || row.name, status: s(row.status) || "Active", qcFileNo: s(qc?.fileNo), qcZoneNo: s(qc?.zoneNo), qcSampleNo: s(qc?.sampleNo), qcLocation: s(qc?.location) } }); }}
      title={incomplete ? "NPD APP – Incomplete Items" : "NPD APP – NPD Item"}
      subtitle={undefined}
      initialSort={{ key: "updateTimestamp", dir: -1 }}
      rows={sorted}
      loading={loading}
      columns={tableColumns}
      detailColumns={detail}
      searchPlaceholder="Search ERP, item, customer…"
      titleOf={(row) => `${s(row.erp)} · ${s(row.itemName || row.name)}`}
      linked={[
        { title: "PHP Items", render: (npd) => <NpdAppLinkedList rows={childrenOf(npd, phpItems)} empty={s(npd.whetherPhpApplicable) === "Yes" ? "PHP is applicable, but no PHP item is made yet." : "No PHP item."} label={childLabel} /> },
        { title: "Plate Items", render: (npd) => <NpdAppLinkedList rows={childrenOf(npd, plateItems)} empty={s(npd.whetherPlateApplicable) === "Yes" ? "Plate is applicable, but no Plate item is made yet." : "No Plate item."} label={childLabel} /> },
      ]}
    />
    )}
    </>
  );
}

// PHP / Plate Item forms = AppSheet PHP / PLATE ITEM MASTER forms, with the owner's fixes (9-Dec-2026):
// Board GSM = L1 + F1 x take-up + L2 + F2 x take-up + L3 (AppSheet counted flutes twice and missed L3),
// BS divides both flutes by 2000, B+C take-up 1.33, creasors show for C / U / Z plates (AppSheet's AND
// never matched), cutter location = (RAPC - 16) / 2 (AppSheet read the FOC text as a number).
export function partFields(args: { kind: "PHP" | "PLATE"; npdItems: any[]; rows: any[]; categories: string[] }): NpdField[] {
  const { kind, npdItems, rows, categories } = args;
  const npdOf = (row: any) => npdItems.find((npd) => s(npd.erp) && s(npd.erp) === s(row.masterItemNameErpCode));
  const cat = (row: any) => up(row.category);
  const plyAdd = (row: any) => (Number(row.noOfPly) === 3 ? P().partPlyAdd3 : Number(row.noOfPly) === 5 ? P().partPlyAdd5 : 0);
  // H Plate has no Height (hidden, as in AppSheet), so its Ups / RAPC use Breadth; AppSheet used the
  // blank Height and gave RAPC 16 (owner, 10-Dec-2026).
  const side = (row: any) => (kind === "PLATE" && cat(row) === "H PLATE" ? n(row.breadth) : n(row.height));
  const upsFor = (row: any, width: number, minimum: number) => {
    if (!has(row.length)) return "";
    const value = n(row.length) === 0
      ? (side(row) > 0 ? Math.floor(width / side(row)) : 0)
      : Math.floor((width - P().partRapcAdd) / (n(row.length) + side(row) + n(row.takeUp) + plyAdd(row)));
    return Math.max(minimum, Math.min(P().partMaxUps, value));
  };
  const boardGsm = (row: any) => Math.round((n(row.l1) + n(row.f1) * n(row.takeUp) + n(row.l2) + n(row.f2) * n(row.takeUp) + n(row.l3)) * 100) / 100;
  const firstErp = kind === "PHP" ? 78000007 : 77000014;
  const series = kind === "PHP" ? "78" : "77";
  const sec = (section: string, list: NpdField[]) => list.map((field) => ({ ...field, section }));
  return applyFormulaOverrides(kind, [
    ...sec("Item", [
      // Owner, 9-Dec-2026: ERP Item Code is locked = last code of its own series + 1 (PHP 78…, Plate 77…);
      // a saved item keeps its code. Master ERP is locked to the NPD the item was added from.
      {
        key: "erpItemCode", label: kind === "PLATE" ? "ERP Code" : "ERP Item Code",
        formula: (row) => (has(row.id) || has(row.draftKey) ? s(row.erpItemCode) : String(Math.max(firstErp - 1, ...rows.map((part) => s(part.erpItemCode)).filter((code) => code.startsWith(series) && code.length === 8).map(Number)) + 1)),
      },
      { key: "masterItemNameErpCode", label: "Master Item Name ERP Code", formula: (row) => s(row.masterItemNameErpCode) },
      { key: "npdItemName", label: "NPD Item Name", formula: (row) => s(npdOf(row)?.itemName || npdOf(row)?.name) || s(row.npdItemName) },
      { key: "company", label: "Company", formula: (row) => s(npdOf(row)?.customerName) || s(row.company) },
      { key: "boxType", label: "Box Type", formula: (row) => s(npdOf(row)?.boxType) || s(row.boxType) },
      {
        key: "category", label: "Category", type: "enum", required: true,
        options: kind === "PHP" ? categories.filter((value) => value.toUpperCase().includes("PHP")) : categories,
      },
      ...(kind === "PLATE" ? [{ key: "typeOfPlate", label: "Type of Plate" } as NpdField] : []),
      {
        key: "itemName", label: "Item Name", required: kind === "PHP",
        // AppSheet initial value: NPD item name - Category. Editable: follows the formula until typed in;
        // a saved item keeps its own name (owner, 9-Dec-2026).
        suggest: (row) => [s(npdOf(row)?.itemName || npdOf(row)?.name) || s(row.npdItemName), s(row.category)].filter(Boolean).join(" - "),
      },
      { key: "rate", label: "Rate" },
    ]),
    ...sec("Size", [
      { key: "length", label: "Length", type: "number", required: kind === "PHP" },
      { key: "breadth", label: "Breadth", type: "number", required: kind === "PHP", showIf: kind === "PLATE" ? (row) => cat(row) === "H PLATE" : undefined },
      { key: "height", label: "Height", type: "number", required: kind === "PHP", showIf: kind === "PLATE" ? (row) => cat(row) !== "H PLATE" : undefined },
      {
        key: "creasor1", label: "Creasor 1", type: kind === "PHP" ? "number" : "text",
        showIf: (row) => (kind === "PHP" ? ["C PLATE", "U PLATE", "Z PLATE"].includes(cat(row)) : !["H PLATE", "V PLATE"].includes(cat(row))),
      },
      {
        key: "creasor2", label: "Creasor 2", type: kind === "PHP" ? "number" : "text",
        showIf: (row) => (kind === "PHP" ? ["C PLATE", "U PLATE", "Z PLATE"].includes(cat(row)) : !["H PLATE", "V PLATE"].includes(cat(row))),
      },
      { key: "numberOfSetsPerBox", label: "Number of Sets / Pcs per Box", type: "number", required: kind === "PHP" },
    ]),
    ...sec("Board", [
      { key: "fluteType", label: "Flute Type", type: "enum", options: ["A", "B", "C", "E", "B+C", "B+E"] },
      // Owner, 02-Jan-2027: a 2 PLY LINER is 2 ply; otherwise from the flute.
      { key: "noOfPly", label: "No. of Ply", formula: partPlyOf },
      { key: "takeUp", label: "Take Up", formula: (row) => P().takeUp[up(row.fluteType)] ?? "" },
      { key: "l1", label: "L1", type: "number", required: kind === "PHP" }, { key: "l1Bf", label: "L1 BF", type: "number", required: kind === "PHP" },
      { key: "f1", label: "F1", type: "number", required: kind === "PHP" }, { key: "f1Bf", label: "F1 BF", type: "number", required: kind === "PHP" },
      { key: "l2", label: "L2", type: "number", required: kind === "PHP" }, { key: "l2Bf", label: "L2 BF", type: "number", required: kind === "PHP" },
      { key: "f2", label: "F2", type: "number", required: kind === "PHP", showIf: kind === "PHP" ? (row) => Number(row.noOfPly) === 5 : undefined },
      { key: "f2Bf", label: "F2 BF", type: "number", required: kind === "PHP", showIf: kind === "PHP" ? (row) => Number(row.noOfPly) === 5 : undefined },
      { key: "l3", label: "L3", type: "number", required: kind === "PHP", showIf: kind === "PHP" ? (row) => Number(row.noOfPly) === 5 : undefined },
      { key: "l3Bf", label: "L3 BF", type: "number", required: kind === "PHP", showIf: kind === "PHP" ? (row) => Number(row.noOfPly) === 5 : undefined },
      // PHP: AppSheet initial value, editable (owner, 10-Dec-2026); Plate: automatic.
      {
        key: "boardGsmReq", label: "Board GSM (req) GM/m2", ...(kind === "PHP" ? { type: "number" as const, suggest: boardGsm } : { formula: boardGsm }),
      },
      { key: "brustingStrengthReq", label: "Bursting Strength (Req) kg/cm2", formula: (row) => Math.round((n(row.l1) * n(row.l1Bf) / 1000 + n(row.f1) * n(row.f1Bf) / 2000 + n(row.l2) * n(row.l2Bf) / 1000 + n(row.f2) * n(row.f2Bf) / 2000 + n(row.l3) * n(row.l3Bf) / 1000) * 100) / 100 },
      { key: "weightPerPcReq", label: "Weight Per Pc / Set (req)", type: "number" },
      { key: "calculatedWeightPerPcReq", label: "Calculated Weight Per Pc / Set (req)", formula: (row) => Math.round(n(row.length) * n(row.breadth) * n(row.boardGsmReq) / 1000000000 * 10000) / 10000 },
    ]),
    ...(kind === "PHP" ? sec("Holes", [
      { key: "holesOrientationL", label: "Holes Orientation (L)", type: "number" },
      { key: "holesOrientationW", label: "Holes Orientation (W)", type: "number" },
      { key: "numberOfHolesInPhp", label: "Number of Holes in PHP", formula: (row) => n(row.holesOrientationL) * n(row.holesOrientationW), showIf: (row) => cat(row) === "PHP" },
      { key: "noOfLengthPlates", label: "No. of Length Plates", formula: (row) => (has(row.holesOrientationW) ? n(row.holesOrientationW) - 1 : "") },
      { key: "noOfWidthPlates", label: "No. of Width Plates", formula: (row) => (has(row.holesOrientationL) ? n(row.holesOrientationL) - 1 : "") },
    ]) : []),
    ...sec("Production", [
      { key: "noOfUpsForRapc", label: "No. of Ups for RAPC", formula: (row) => upsFor(row, P().partRapcWidth, 0) },
      { key: "rapc", label: "RAPC", formula: (row) => (has(row.noOfUpsForRapc) ? n(row.noOfUpsForRapc) * side(row) + P().partRapcAdd : "") },
      ...(kind === "PHP" ? [
        { key: "noOfUpsForCuttingLengthPiece", label: "No. of Ups for Cutting Length (Length Piece)", formula: (row: any) => upsFor(row, P().partCutWidth, 1) },
        { key: "cuttingSizeLengthPiece", label: "Cutting Size (Length Piece)", formula: (row: any) => (has(row.noOfUpsForCuttingLengthPiece) ? n(row.noOfUpsForCuttingLengthPiece) * n(row.length) + 10 : "") },
        { key: "noOfUpsForCuttingWidthPiece", label: "No. of Ups for Cutting Length (Width Piece)", formula: (row: any) => upsFor(row, P().partCutWidth, 1) },
        { key: "cuttingSizeWidthPiece", label: "Cutting Size (Width Piece)", formula: (row: any) => (has(row.noOfUpsForCuttingWidthPiece) ? n(row.noOfUpsForCuttingWidthPiece) * n(row.height) : "") },
      ] as NpdField[] : [
        { key: "noOfUpsForCutting", label: "No. of Ups for Cutting", formula: (row: any) => upsFor(row, P().partRapcWidth, 0) },
        { key: "cuttingSizeLengthPiece", label: "Cutting Size (Length Piece)", type: "number" },
      ] as NpdField[]),
      { key: "cutterLocation", label: "Cutter Location", formula: (row) => (n(row.rapc) > 0 ? (n(row.rapc) - 16) / 2 : 0) },
    ]),
    ...sec("Commercial", [
      { key: "focOrNonFoc", label: "FOC or Non FOC", type: "enum", options: ["FOC", "NON FOC"], required: kind === "PHP" },
      // AppSheet (11-Dec read): PHP shows/requires it only for NON FOC; PLATE always shows it, never required.
      { key: "nonFocRate", label: "If Non FOC then Rate", type: "number", ...(kind === "PHP" ? { showIf: (row: any) => up(row.focOrNonFoc) === "NON FOC", required: (row: any) => up(row.focOrNonFoc) === "NON FOC" } : {}) },
      ...(kind === "PLATE" ? [{ key: "deviation", label: "Deviation" } as NpdField] : []),
    ]),
  ]);
}

function PartItems({ kind }: { kind: "PHP" | "PLATE" }) {
  const { npdItems, phpItems, plateItems, loading } = useNpdAppData();
  const rows = kind === "PHP" ? phpItems : plateItems;
  const [form, setForm] = useState<{ record: any | null } | null>(null);
  const { user: partUser } = useAuth();
  const categories = useMemo(() => [...new Set([...phpItems, ...plateItems].map((row) => s(row.category)).filter(Boolean))].sort(), [phpItems, plateItems]);
  const paramsVersion = useNpdParams();
  const fields = useMemo(() => partFields({ kind, npdItems, rows, categories }), [kind, npdItems, rows, categories, paramsVersion]);
  const columns: NpdAppColumn<any>[] = [
    statusColumn,
    { key: "erpItemCode", label: "ERP Item Code" },
    { key: "itemName", label: "Item Name" },
    { key: "company", label: "Company" },
    { key: "masterItemNameErpCode", label: "Master ERP (NPD)" },
    { key: "category", label: "Category" },
    { key: "fluteType", label: "Flute" },
    { key: "noOfPly", label: "Ply" },
    { key: "size", label: "Size (L × B × H)", value: (row) => size(row.length, row.breadth, row.height) },
  ];
  const detail = useMemo(() => (kind === "PHP" ? PHP_ITEM_MASTER_COLUMNS : PLATE_ITEM_MASTER_COLUMNS).filter((column) => !STOCK_KEYS.has(column.key) && column.key !== "gstRate"), [kind]);
  // Owner, 9-Dec-2026: the table shows every column of the master (main ones first), like NPD Item.
  const tableColumns = useMemo<NpdAppColumn<any>[]>(() => [...columns, ...detail.filter((column) => !columns.some((shown) => shown.key === column.key)),
    // Owner, 29-Dec-2026: Created By and Created Timestamp at the end (AppSheet items show "AppSheet").
    { key: "createdBy", label: "Created By", value: (row: any) => s(row.createdBy) || (s(row.syncSource) === "app" ? s(row.updatedBy) : "AppSheet") },
    { key: "createdTimestamp", label: "Created Timestamp", sortValue: (row: any) => String(row.timestamp || ""), value: (row: any) => { const t = s(row.timestamp); const d = t ? new Date(t) : null; return d && !isNaN(d.getTime()) ? d.toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : t; } },
  ], [detail]);
  const sorted = useMemo(() => [...rows].sort((a, b) => Number(s(b.erpItemCode)) - Number(s(a.erpItemCode))), [rows]);
  return (
    <>
    {form && <NpdAppForm asPage title={kind === "PHP" ? "PHP Item" : "Plate Item"} fields={fields} record={form.record} saveEnabled onSave={(row) => savePartItem(kind, row, partUser)} onClose={() => setForm(null)} />}
    {!form && <NpdAppList
      onEdit={(row) => setForm({ record: row })}
      title={`NPD APP – ${kind === "PHP" ? "PHP" : "Plate"} Item`}
      rows={sorted}
      loading={loading}
      columns={tableColumns}
      detailColumns={detail as NpdAppColumn<any>[]}
      searchPlaceholder="Search ERP, item, company…"
      titleOf={(row) => `${s(row.erpItemCode)} · ${s(row.itemName)}`}
      linked={[{
        title: "NPD Item",
        render: (row) => {
          const npd = parentOf(row, npdItems);
          return <NpdAppLinkedList rows={npd ? [npd] : []} empty="NPD item not found." label={(item) => <><b>{s(item.erp)}</b> · {s(item.itemName || item.name)} <span className="text-slate-500">({s(item.customerName)})</span></>} />;
        },
      }]}
    />}
    </>
  );
}

export const NpdAppPhpItems = () => <PartItems kind="PHP" />;
export const NpdAppPlateItems = () => <PartItems kind="PLATE" />;


// Item Pending Approval (owner, 10-Dec-2026): every PHP and Plate item with no Approval Timestamp.
// Approve / Reject (with reason) for Admin and users given the permission. Trial mode: decisions stay
// on this screen only; nothing is saved until switch-over from AppSheet.
function NpdExtras({ row }: { row: any }) {
  const erp = s(row.erp);
  const overlay = useNpdOverlay();
  const saved = overlay.get(`NPD|${erp}`) || {};
  const nick = s(row.nickName);
  const [msg, setMsg] = useState("");
  if (!erp || !row.id) return <div className="rounded border border-slate-300 bg-slate-50 p-2 text-xs font-bold text-slate-600">Artwork / Spec Card upload opens once the item has an ERP (saved items only).</div>;
  const saveNick = async () => { try { await saveNpdOverlay("NPD", erp, { nickName: nick }); setMsg("Nick Name saved"); } catch (e) { setMsg((e as Error).message); } };
  const upload = async (field: "url" | "artworkUpload", file?: File | null) => {
    if (!file) return; setMsg("Uploading…");
    try { await uploadNpdFile(erp, field, file); setMsg(`${field === "url" ? "Artwork" : "Spec Card"} uploaded`); } catch (e) { setMsg((e as Error).message); }
  };
  const link = (v?: string) => (v && /^https?:\/\//i.test(v) ? <a href={v} target="_blank" rel="noreferrer" className="text-xs font-bold text-indigo-700 underline">Open</a> : <span className="text-xs text-slate-400">none</span>);
  return (
    <div className="grid grid-cols-1 gap-3 rounded-lg border-2 border-indigo-200 bg-indigo-50 p-3 sm:grid-cols-3">
      <div className="text-xs font-black uppercase text-black">Nick Name (saved item)
        <button type="button" onClick={() => void saveNick()} className="mt-1 flex h-9 w-full items-center justify-center rounded bg-indigo-700 px-3 text-xs font-bold text-white">Save Nick Name now</button>
      </div>
      {(["artworkUpload", "url"] as const).map((field) => (
        <div key={field} className="text-xs font-black uppercase text-black">{field === "url" ? "Artwork" : "Spec Card"} <span className="ml-1 normal-case">{link(saved[field] || s(row[field]))}</span>
          <label className="mt-1 flex h-9 cursor-pointer items-center justify-center rounded border-2 border-indigo-700 bg-white text-xs font-bold text-indigo-800">Upload {field === "url" ? "Artwork" : "Spec Card"}
            <input type="file" accept="application/pdf,image/*" className="hidden" onChange={(e) => { void upload(field, e.target.files?.[0]); e.target.value = ""; }} />
          </label>
        </div>
      ))}
      {msg ? <div className="text-xs font-bold text-indigo-900 sm:col-span-3">{msg}</div> : null}
    </div>
  );
}

// Owner, 26-Dec-2026: Inactive Item Master — NPD items that are Inactive / Removed, and PHP / Plate
// items that are inactive themselves or belong to such an NPD item; each row tagged NPD / PHP / PLATE.
export function NpdAppInactiveItems() {
  const { npdItems, phpItems, plateItems, loading } = useNpdAppData();
  const [tag, setTag] = useState<"ALL" | "NPD" | "PHP" | "PLATE">("ALL");
  const ownInactive = (row: any) => ["inactive", "removed"].includes(s(row.syncStatus).toLowerCase()) || s(row.status).toLowerCase() === "inactive";
  const rows = useMemo(() => {
    const npdOff = npdItems.filter((row) => masterStatus(row) !== "Active").map((row) => ({ ...row, __tag: "NPD", __erp: s(row.erp), __name: s(row.itemName || row.name), __company: s(row.customerName), __status: masterStatus(row) }));
    const offIds = new Set(npdOff.map((row) => s(row.id)));
    const offErps = new Set(npdOff.map((row) => s(row.erp)).filter(Boolean));
    const part = (list: any[], kind: string) => list
      .filter((row) => ownInactive(row) || offIds.has(s(row.npdId)) || offErps.has(s(row.masterItemNameErpCode)))
      .map((row) => ({ ...row, __tag: kind, __erp: s(row.erpItemCode), __name: s(row.itemName), __company: s(row.company), __status: ownInactive(row) ? "Inactive" : "NPD inactive" }));
    return [...npdOff, ...part(phpItems, "PHP"), ...part(plateItems, "PLATE")].sort((a, b) => Number(b.__erp) - Number(a.__erp));
  }, [npdItems, phpItems, plateItems]);
  const shown = rows.filter((row) => tag === "ALL" || row.__tag === tag);
  const count = (t: string) => rows.filter((row) => row.__tag === t).length;
  const tagCls: Record<string, string> = { NPD: "bg-orange-100 text-orange-800 border-orange-500", PHP: "bg-sky-100 text-sky-800 border-sky-500", PLATE: "bg-amber-100 text-amber-900 border-amber-600" };
  const columns: NpdAppColumn<any>[] = [
    { key: "__tag", label: "Tag", render: (row) => <span className={`rounded border px-2 py-0.5 text-[11px] font-black ${tagCls[row.__tag]}`}>{row.__tag}</span> },
    { key: "__erp", label: "ERP" },
    { key: "__name", label: "Item Name" },
    { key: "__company", label: "Customer" },
    { key: "masterItemNameErpCode", label: "NPD ERP", value: (row) => (row.__tag === "NPD" ? "" : s(row.masterItemNameErpCode)) },
    { key: "__status", label: "Status", render: (row) => <span className="font-bold text-red-700">{row.__status}</span> },
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {(["ALL", "NPD", "PHP", "PLATE"] as const).map((t) => (
          <button key={t} type="button" onClick={() => setTag(t)} className={`rounded-full border-2 px-4 py-1.5 text-sm font-black ${tag === t ? "border-orange-600 bg-orange-600 text-white" : "border-slate-400 bg-white text-slate-800"}`}>{t === "ALL" ? "All" : t} ({t === "ALL" ? rows.length : count(t)})</button>
        ))}
      </div>
      <NpdAppList key={tag} title="NPD APP – Inactive Item Master" rows={shown} loading={loading} columns={columns} detailColumns={columns} searchPlaceholder="Search ERP, item, customer…" titleOf={(row) => `${row.__tag} · ${row.__erp} · ${row.__name}`} />
    </div>
  );
}

export function NpdAppPendingApproval() {
  const { npdItems, phpItems, plateItems, overlay, loading } = useNpdAppData();
  const { user } = useAuth();
  const canApprove = user?.role === "Admin" || hasSpecialPermission(user as any, PERMISSION_APPROVE_PHP_PLATE);
  // Owner, 26-Dec-2026 (option B): decisions are saved in the app (npd_app_overlay), with tabs.
  const ov = (row: any) => overlay.get(`${row.__type === "PHP" ? "PHP" : "PLATE"}|${s(row.erpItemCode)}`) || {};
  const statusOf = (row: any) => ov(row).approval || "Pending";
  const [statusTab, setStatusTab] = useState<"Pending" | "Approved" | "Rejected">("Pending");
  const [saveError, setSaveError] = useState("");
  const [decided, setDecided] = useState<Record<string, { action: "Approved" | "Rejected"; reason?: string }>>({});
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [rejecting, setRejecting] = useState<string[] | null>(null);
  const [reason, setReason] = useState("");
  const [view, setView] = useState<any | null>(null);
  const keyOf = (row: any) => `${row.__type}:${s(row.id) || s(row.erpItemCode)}`;
  const pending = useMemo(() => [
    ...phpItems.map((row: any) => ({ ...row, __type: "PHP" })),
    ...plateItems.map((row: any) => ({ ...row, __type: "Plate" })),
  ].filter((row) => !s(row.approvalTimestamp)).sort((a, b) => Number(s(b.erpItemCode)) - Number(s(a.erpItemCode))), [phpItems, plateItems]);
  const allRows = pending.filter((row) => statusOf(row) === statusTab);
  // Owner, 26-Dec-2026: tabs All / PHP / Plate.
  const [typeTab, setTypeTab] = useState<"All" | "PHP" | "Plate">("All");
  const rows = typeTab === "All" ? allRows : allRows.filter((row) => row.__type === typeTab);
  const decide = async (keys: string[], action: "Approved" | "Rejected", why?: string) => {
    setSaveError("");
    try {
      for (const key of keys) {
        const row = pending.find((item) => keyOf(item) === key);
        if (row) await saveNpdOverlay(row.__type === "PHP" ? "PHP" : "PLATE", s(row.erpItemCode), { approval: action, approvalReason: why || "" });
      }
      setDecided((prev) => { const next = { ...prev }; keys.forEach((key) => { next[key] = { action, reason: why }; }); return next; });
    } catch (error) { setSaveError((error as Error).message); }
    setTicked(new Set());
  };
  const doneCount = Object.keys(decided).length;
  const columns: NpdAppColumn<any>[] = [
    ...(canApprove ? [{ key: "__tick", label: "✓", render: (row: any) => (
      <input type="checkbox" checked={ticked.has(keyOf(row))} onClick={(event) => event.stopPropagation()} onChange={(event) => setTicked((prev) => { const next = new Set(prev); if (event.target.checked) next.add(keyOf(row)); else next.delete(keyOf(row)); return next; })} className="h-4 w-4" />
    ) } as any] : []),
    { key: "__type", label: "Type" },
    { key: "erpItemCode", label: "ERP Item Code" },
    { key: "itemName", label: "Item Name" },
    { key: "masterItemNameErpCode", label: "Master ERP (NPD)" },
    { key: "company", label: "Company", value: (row: any) => s(row.company) || s(parentOf(row, npdItems)?.customerName) },
    { key: "category", label: "Category" },
    { key: "size", label: "Size (L × B × H)", value: (row: any) => size(row.length, row.breadth, row.height) },
    { key: "noOfPly", label: "Ply" },
    { key: "rate", label: "Rate" },
    { key: "focOrNonFoc", label: "FOC / Non FOC" },
    ...(statusTab !== "Pending" ? [
      { key: "__decidedBy", label: `${statusTab} By`, value: (row: any) => ov(row).approvalBy || "" },
      { key: "__decidedAt", label: `${statusTab} On`, value: (row: any) => (ov(row).approvalAt ? new Date(ov(row).approvalAt).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "") },
      ...(statusTab === "Rejected" ? [{ key: "__reason", label: "Reject Reason", value: (row: any) => ov(row).approvalReason || "" }] : []),
    ] as NpdAppColumn<any>[] : []),
    ...(canApprove && statusTab === "Pending" ? [{ key: "__actions", label: "Approve / Reject", render: (row: any) => (
      <div className="flex gap-1" onClick={(event) => event.stopPropagation()}>
        <button type="button" onClick={() => decide([keyOf(row)], "Approved")} className="rounded border-2 border-emerald-700 bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-800">Approve</button>
        <button type="button" onClick={() => { setReason(""); setRejecting([keyOf(row)]); }} className="rounded border-2 border-red-700 bg-red-50 px-2 py-0.5 text-xs font-bold text-red-700">Reject</button>
      </div>
    ) } as any] : []),
  ];
  return (
    <>
      <div className="mb-2 space-y-2">
        <div className="flex items-center gap-2 rounded-lg border-2 border-amber-400 bg-amber-50 px-3 py-2 text-sm font-bold text-black">
          Approve / Reject are saved in this app (not sent back to AppSheet).{saveError ? <span className="text-red-700"> {saveError}</span> : null}

        </div>
        {canApprove && ticked.size > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-black">{ticked.size} selected</span>
            <button type="button" onClick={() => decide([...ticked], "Approved")} className="rounded bg-emerald-700 px-3 py-1.5 text-sm font-bold text-white">Approve selected</button>
            <button type="button" onClick={() => { setReason(""); setRejecting([...ticked]); }} className="rounded bg-red-700 px-3 py-1.5 text-sm font-bold text-white">Reject selected</button>
          </div>
        )}
        {!canApprove && <div className="text-sm font-bold text-black">You can view this list. Approving needs the "Approve PHP / Plate items" permission.</div>}
        {doneCount > 0 && (
          <div className="rounded-lg border border-slate-300 bg-white p-2 text-sm text-black">
            <b>Decided in this session (trial):</b>{" "}
            {Object.entries(decided).map(([key, value]) => `${pending.find((row) => keyOf(row) === key)?.erpItemCode || key} ${value.action}${value.reason ? ` (${value.reason})` : ""}`).join(" · ")}
          </div>
        )}
      </div>
      <div className="mb-2 flex flex-wrap gap-2">
        {(["Pending", "Approved", "Rejected"] as const).map((t) => (
          <button key={t} type="button" onClick={() => { setStatusTab(t); setTicked(new Set()); }} className={`rounded-lg border-2 px-4 py-1.5 text-sm font-black ${statusTab === t ? (t === "Rejected" ? "border-red-700 bg-red-700 text-white" : t === "Approved" ? "border-emerald-700 bg-emerald-700 text-white" : "border-indigo-700 bg-indigo-700 text-white") : "border-slate-400 bg-white text-slate-800"}`}>{t === "Pending" ? "Pending Approval" : t} ({pending.filter((row) => statusOf(row) === t).length})</button>
        ))}
        <span className="mx-1 self-center text-slate-400">|</span>
        {(["All", "PHP", "Plate"] as const).map((t) => (
          <button key={t} type="button" onClick={() => { setTypeTab(t); setTicked(new Set()); }} className={`rounded-full border-2 px-4 py-1.5 text-sm font-black ${typeTab === t ? "border-orange-600 bg-orange-600 text-white" : "border-slate-400 bg-white text-slate-800"}`}>{t} ({t === "All" ? allRows.length : allRows.filter((row) => row.__type === t).length})</button>
        ))}
      </div>
      <NpdAppList
        key={`${statusTab}-${typeTab}`}
        title="NPD APP – Item Pending Approval"
        rows={rows}
        loading={loading}
        columns={columns}
        detailColumns={columns.filter((column) => !String(column.key).startsWith("__") || column.key === "__type")}
        searchPlaceholder="Search ERP, item, company…"
        titleOf={(row) => `${s(row.erpItemCode)} · ${s(row.itemName)}`}
        onEdit={(row) => setView(row)}
      />
      {view && <NpdAppForm title={view.__type === "PHP" ? "PHP Item" : "Plate Item"} fields={partFields({ kind: view.__type === "PHP" ? "PHP" : "PLATE", npdItems, rows: view.__type === "PHP" ? phpItems : plateItems, categories: [...new Set([...phpItems, ...plateItems].map((row: any) => s(row.category)).filter(Boolean))].sort() })} record={view} onClose={() => setView(null)} />}
      {rejecting && (
        <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/50 p-4" onClick={() => setRejecting(null)}>
          <div className="w-full max-w-md rounded-xl border-2 border-black bg-white p-4" onClick={(event) => event.stopPropagation()}>
            <h3 className="text-lg font-black uppercase text-black">Reject {rejecting.length} item(s)</h3>
            <label className="mt-3 block text-sm font-bold text-black">Reason<input value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1 h-10 w-full rounded-lg border-2 border-slate-400 bg-yellow-50 px-3 text-sm" placeholder="e.g. Wrong size, check GSM" /></label>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setRejecting(null)} className="rounded-lg border-2 border-black px-4 py-2 text-sm font-bold">Close</button>
              <button type="button" disabled={!reason.trim()} onClick={() => { decide(rejecting, "Rejected", reason.trim()); setRejecting(null); }} className="rounded-lg bg-red-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Reject</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// Owner, 28-Dec-2026: update the Spec Card (artworkUpload) and Artwork (url) links of NPD items.
// Saved in the app's own table (npd_app_overlay); the AppSheet sheet stays untouched.
function LinkEditCell({ erp, field, value }: { erp: string; field: "url" | "artworkUpload"; value: string }) {
  const [text, setText] = useState(value);
  const [busy, setBusy] = useState(false);
  React.useEffect(() => setText(value), [value]);
  const dirty = text.trim() !== value.trim();
  const save = async () => {
    const link = text.trim();
    if (link && !/^https?:\/\//i.test(link)) { alert("Please enter a full link starting with http:// or https://"); return; }
    setBusy(true);
    try { await saveNpdOverlay("NPD", erp, { [field]: link }); } catch (e) { alert((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="flex min-w-[260px] items-center gap-1">
      {value ? <a href={value} target="_blank" rel="noopener noreferrer" className="rounded border border-blue-700 px-2 py-0.5 text-[11px] font-bold text-blue-700">Open</a> : null}
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste link" className="min-w-0 flex-1 rounded border border-slate-400 px-1.5 py-1 text-[11px]" />
      <button type="button" disabled={!dirty || busy} onClick={() => void save()} className="rounded bg-emerald-700 px-2 py-1 text-[11px] font-bold text-white disabled:opacity-40">{busy ? "…" : "Save"}</button>
    </div>
  );
}
