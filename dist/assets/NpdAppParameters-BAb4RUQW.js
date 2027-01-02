const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/jspdf.es.min-kSwsnO_a.js","assets/main-r4IyjQjb.js","assets/index-BJ3ZHPcF.js","assets/index-BSe21bs_.css","assets/slicedToArray-Dby63wcm.js","assets/xlsx.min-Dg4uwS82.js"])))=>i.map(i=>d[i]);
import{u as oe,_ as U,a as ae}from"./main-r4IyjQjb.js";import{r as k,j as n,R as se}from"./index-BJ3ZHPcF.js";import{g as S,u as le,n as _,p as M,N as ie,T as de,B as Q,a as pe,b as q,D as me,c as ce,d as ue}from"./NpdApp-DsgEfXZp.js";import"./gstSupply-BaG8S9kr.js";import"./Select-CD4Ds5CX.js";import"./react-select.esm-DnkwYZew.js";import"./defineProperty-BAgxAJIZ.js";import"./slicedToArray-Dby63wcm.js";import"./index-itcv3ep0.js";import"./lock-DheIrXQ8.js";import"./columns-3-WhgQNm_q.js";import"./funnel-BD6uiajY.js";import"./gstExport-IeQ0vpYt.js";import"./useNpdItems-cAcCFXQw.js";import"./internalUps-Ddoxi39l.js";import"./npdCardConfig-BWKVdINl.js";import"./sheetMasterConfigs-BxJO-T6C.js";import"./specialPermissions-Bucjl0Mz.js";import"./npdIncomplete-ClrXR7ou.js";import"./npdOverlay-TvuhT07r.js";const ye=`import { partPly } from "../lib/npdPartPly";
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
const norm = (value: unknown) => s(value).replace(/\\s+/g, " ").toUpperCase();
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
  const editStamp = \`\${ist.slice(8, 10)}/\${ist.slice(5, 7)}/\${ist.slice(0, 4)} \${ist.slice(11, 19)}\`;
  const isNew = !String(row.id || "").trim();
  const body = { ...clean, id: String(row.id || "").trim() || crypto.randomUUID(), syncSource: String(row.syncSource || "app"), syncStatus: String(row.syncStatus || "active"), updatedBy: by, updateTimestamp: now, item9001: editStamp, item9002: editStamp, item9003: editStamp, item9004: editStamp, ...(isNew ? { timestamp: now, createdBy: by } : {}) };
  const r = await fetch(kind === "PHP" ? "/api/php-item-master" : "/api/plate-item-master", { method: "POST", headers: { "Content-Type": "application/json", Authorization: \`Bearer \${localStorage.getItem("authToken") || ""}\` }, body: JSON.stringify(body) });
  if (r.status === 401) { window.alert("Your login has expired. Please log in again, then save the item."); window.localStorage.removeItem("authToken"); window.location.hash = "#/login"; window.location.reload(); throw new Error("Login expired"); }
  if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || \`Save failed (\${r.status})\`); }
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
    return <span className={\`inline-block rounded border px-2 py-0.5 text-xs font-bold \${cls}\`}>{value}</span>;
  },
};
const childLabel = (row: any) => <><b>{s(row.erpItemCode) || "-"}</b> · {s(row.itemName)} {s(row.category) ? <span className="text-slate-500">({s(row.category)})</span> : null}</>;

// Companies_Form in AppSheet: same order, required fields and options.
function companyFields(states: string[]): NpdField[] {
  return [
    { key: "name", label: "Company", required: true },
    { key: "email", label: "Email", type: "email", validIf: (row) => (s(row.email) && !/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(s(row.email)) ? "Email is not valid." : "") },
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
    { key: "tcs", label: "TCS on Sales", value: (c: any) => (String(c.tcsApplicable || "").toLowerCase() === "yes" ? \`Yes (\${Number(c.tcsRate || 0)}%)\` : "No") },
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
            <li key={s(part.draftKey) || s(part.id) || s(part.erpItemCode)} className={\`flex items-start justify-between gap-2 p-2 text-sm text-black \${part.draftKey ? "bg-yellow-50" : ""}\`}>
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
          return clash ? \`Item Name already exists under ERP \${s(clash.erp)}.\` : "";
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
          return clash ? \`ERP \${erp} already exists (\${s(clash.itemName || clash.name)}).\` : "";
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
      { key: "printingBlockItemName", label: "Printing Block Item Name", formula: (row) => (has(row.itemName) ? \`\${s(row.itemName)} Printing Block\` : "") },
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
      { key: "artworkUpload", label: "Spec Card (paste link)", validIf: (row) => (s(row.artworkUpload) && !/^https?:\\/\\//i.test(s(row.artworkUpload)) ? "Spec Card link must start with http:// or https://" : "") },
      { key: "url", label: "Artwork (paste link)", validIf: (row) => (s(row.url) && !/^https?:\\/\\//i.test(s(row.url)) ? "Artwork link must start with http:// or https://" : "") },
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
    const key = s(partForm.record?.draftKey) || \`draft-\${Date.now()}-\${Math.random().toString(36).slice(2, 7)}\`;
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
    const headers = { "Content-Type": "application/json", Authorization: \`Bearer \${localStorage.getItem("authToken") || ""}\` };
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
      if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || \`Save failed (\${r.status})\`); }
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
    const editStamp = \`\${ist.slice(8, 10)}/\${ist.slice(5, 7)}/\${ist.slice(0, 4)} \${ist.slice(11, 19)}\`;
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
      if (!r.ok) throw new Error(\`Item saved, but QC details not saved: \${body.error || r.status}\`);
      if (Array.isArray(body.notes) && body.notes.length) window.alert(body.notes.join("\\n"));
      window.dispatchEvent(new CustomEvent("sync-data-qc_update_records"));
    }
    ["npd", "php_item_master", "plate_item_master"].forEach((k) => window.dispatchEvent(new CustomEvent(\`sync-data-\${k}\`)));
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
    { key: "newSpec", label: "Spec Card", render: (row: any) => s(row.erp) ? <a href={\`#/masters/spec?erp=\${encodeURIComponent(s(row.erp))}\`} target="_blank" rel="noopener noreferrer" onClick={(event) => event.stopPropagation()} className="inline-block whitespace-nowrap rounded border border-indigo-700 bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-800">New Spec</a> : null },
  ] as NpdAppColumn<any>[]), [detail]);
  const sorted = useMemo(() => [...npdItems].filter((row) => !incomplete || (masterStatus(row) !== "Removed" && npdMissingFields(row).length > 0)).sort((a, b) => Number(s(b.erp)) - Number(s(a.erp))), [npdItems, incomplete]);
  return (
    <>
    {form && <NpdAppForm asPage key={formKey} title="NPD Item" fields={fields} record={form.record} saveEnabled onSave={saveNpd} onClose={() => { if (openForm) { setForm(null); if (window.history.length > 1) navigate(-1); else navigate("/"); } else setForm(null); }} />}
    {openForm && !form && <div className="p-6 text-sm font-semibold text-slate-700">Loading NPD Item form…</div>}
    {partForm && <NpdAppForm key={\`\${partForm.kind}-\${s(partForm.record?.id) || "new"}\`} title={partForm.kind === "PHP" ? "PHP Item" : "Plate Item"} fields={partFormFields} record={partForm.record} prefill={partForm.prefill} onClose={() => setPartForm(null)} saveEnabled={Boolean(s(partForm.record?.id))} onSave={s(partForm.record?.id) ? (row: any) => savePartItem(partForm.kind, row, user) : undefined} onAccept={s(partForm.record?.id) ? undefined : acceptPart} acceptLabel={partForm.record?.draftKey ? "Update line" : "Add to NPD"} />}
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
      titleOf={(row) => \`\${s(row.erp)} · \${s(row.itemName || row.name)}\`}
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
      title={\`NPD APP – \${kind === "PHP" ? "PHP" : "Plate"} Item\`}
      rows={sorted}
      loading={loading}
      columns={tableColumns}
      detailColumns={detail as NpdAppColumn<any>[]}
      searchPlaceholder="Search ERP, item, company…"
      titleOf={(row) => \`\${s(row.erpItemCode)} · \${s(row.itemName)}\`}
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
  const saved = overlay.get(\`NPD|\${erp}\`) || {};
  const nick = s(row.nickName);
  const [msg, setMsg] = useState("");
  if (!erp || !row.id) return <div className="rounded border border-slate-300 bg-slate-50 p-2 text-xs font-bold text-slate-600">Artwork / Spec Card upload opens once the item has an ERP (saved items only).</div>;
  const saveNick = async () => { try { await saveNpdOverlay("NPD", erp, { nickName: nick }); setMsg("Nick Name saved"); } catch (e) { setMsg((e as Error).message); } };
  const upload = async (field: "url" | "artworkUpload", file?: File | null) => {
    if (!file) return; setMsg("Uploading…");
    try { await uploadNpdFile(erp, field, file); setMsg(\`\${field === "url" ? "Artwork" : "Spec Card"} uploaded\`); } catch (e) { setMsg((e as Error).message); }
  };
  const link = (v?: string) => (v && /^https?:\\/\\//i.test(v) ? <a href={v} target="_blank" rel="noreferrer" className="text-xs font-bold text-indigo-700 underline">Open</a> : <span className="text-xs text-slate-400">none</span>);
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
    { key: "__tag", label: "Tag", render: (row) => <span className={\`rounded border px-2 py-0.5 text-[11px] font-black \${tagCls[row.__tag]}\`}>{row.__tag}</span> },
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
          <button key={t} type="button" onClick={() => setTag(t)} className={\`rounded-full border-2 px-4 py-1.5 text-sm font-black \${tag === t ? "border-orange-600 bg-orange-600 text-white" : "border-slate-400 bg-white text-slate-800"}\`}>{t === "ALL" ? "All" : t} ({t === "ALL" ? rows.length : count(t)})</button>
        ))}
      </div>
      <NpdAppList key={tag} title="NPD APP – Inactive Item Master" rows={shown} loading={loading} columns={columns} detailColumns={columns} searchPlaceholder="Search ERP, item, customer…" titleOf={(row) => \`\${row.__tag} · \${row.__erp} · \${row.__name}\`} />
    </div>
  );
}

export function NpdAppPendingApproval() {
  const { npdItems, phpItems, plateItems, overlay, loading } = useNpdAppData();
  const { user } = useAuth();
  const canApprove = user?.role === "Admin" || hasSpecialPermission(user as any, PERMISSION_APPROVE_PHP_PLATE);
  // Owner, 26-Dec-2026 (option B): decisions are saved in the app (npd_app_overlay), with tabs.
  const ov = (row: any) => overlay.get(\`\${row.__type === "PHP" ? "PHP" : "PLATE"}|\${s(row.erpItemCode)}\`) || {};
  const statusOf = (row: any) => ov(row).approval || "Pending";
  const [statusTab, setStatusTab] = useState<"Pending" | "Approved" | "Rejected">("Pending");
  const [saveError, setSaveError] = useState("");
  const [decided, setDecided] = useState<Record<string, { action: "Approved" | "Rejected"; reason?: string }>>({});
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [rejecting, setRejecting] = useState<string[] | null>(null);
  const [reason, setReason] = useState("");
  const [view, setView] = useState<any | null>(null);
  const keyOf = (row: any) => \`\${row.__type}:\${s(row.id) || s(row.erpItemCode)}\`;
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
      { key: "__decidedBy", label: \`\${statusTab} By\`, value: (row: any) => ov(row).approvalBy || "" },
      { key: "__decidedAt", label: \`\${statusTab} On\`, value: (row: any) => (ov(row).approvalAt ? new Date(ov(row).approvalAt).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "") },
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
            {Object.entries(decided).map(([key, value]) => \`\${pending.find((row) => keyOf(row) === key)?.erpItemCode || key} \${value.action}\${value.reason ? \` (\${value.reason})\` : ""}\`).join(" · ")}
          </div>
        )}
      </div>
      <div className="mb-2 flex flex-wrap gap-2">
        {(["Pending", "Approved", "Rejected"] as const).map((t) => (
          <button key={t} type="button" onClick={() => { setStatusTab(t); setTicked(new Set()); }} className={\`rounded-lg border-2 px-4 py-1.5 text-sm font-black \${statusTab === t ? (t === "Rejected" ? "border-red-700 bg-red-700 text-white" : t === "Approved" ? "border-emerald-700 bg-emerald-700 text-white" : "border-indigo-700 bg-indigo-700 text-white") : "border-slate-400 bg-white text-slate-800"}\`}>{t === "Pending" ? "Pending Approval" : t} ({pending.filter((row) => statusOf(row) === t).length})</button>
        ))}
        <span className="mx-1 self-center text-slate-400">|</span>
        {(["All", "PHP", "Plate"] as const).map((t) => (
          <button key={t} type="button" onClick={() => { setTypeTab(t); setTicked(new Set()); }} className={\`rounded-full border-2 px-4 py-1.5 text-sm font-black \${typeTab === t ? "border-orange-600 bg-orange-600 text-white" : "border-slate-400 bg-white text-slate-800"}\`}>{t} ({t === "All" ? allRows.length : allRows.filter((row) => row.__type === t).length})</button>
        ))}
      </div>
      <NpdAppList
        key={\`\${statusTab}-\${typeTab}\`}
        title="NPD APP – Item Pending Approval"
        rows={rows}
        loading={loading}
        columns={columns}
        detailColumns={columns.filter((column) => !String(column.key).startsWith("__") || column.key === "__type")}
        searchPlaceholder="Search ERP, item, company…"
        titleOf={(row) => \`\${s(row.erpItemCode)} · \${s(row.itemName)}\`}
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
    if (link && !/^https?:\\/\\//i.test(link)) { alert("Please enter a full link starting with http:// or https://"); return; }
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
`;function he(e,a){let i=0,t="";for(let r=a;r<e.length;r++){const s=e[r];if(t){if(s==="\\"){r++;continue}s===t&&(t="");continue}if(s==='"'||s==="'"||s==="`"){t=s;continue}if(s==="("||s==="["||s==="{")i++;else if(s===")"||s==="]"||s==="}"){if(i===0)return e.slice(a,r).trim();i--}else if(s===","&&i===0)return e.slice(a,r).trim()}return e.slice(a).trim()}function be(e){const a=new Map,i=/\{\s*key:\s*"([A-Za-z0-9_]+)"/g;let t;for(;t=i.exec(e);){const r=t.index;let s=0,p="",g=r;for(let h=r;h<e.length;h++){const y=e[h];if(p){if(y==="\\"){h++;continue}y===p&&(p="");continue}if(y==='"'||y==="'"||y==="`"){p=y;continue}if(y==="{")s++;else if(y==="}"&&(s--,s===0)){g=h+1;break}}a.has(t[1])||a.set(t[1],e.slice(r,g))}return a}const we=[[/\bboxType\(row\)/g,"[BOX TYPE]"],[/\bcat\(row\)/g,"[CATEGORY]"],[/\bplyOf\(row\)/g,"[Ply]"],[/\bplyAdd\(row\)/g,"SWITCH([No. of Ply], 3, 1, 5, 3, 0)"],[/\bside\(row\)/g,'IF([CATEGORY] = "H PLATE", [Breadth], [Height])'],[/\bboardGsm\(row\)/g,"ROUND([L1] + [F1] * [Take Up] + [L2] + [F2] * [Take Up] + [L3], 2)"],[/\bupsFor\(row,\s*(\d+),\s*(\d+)\)/g,'IF(ISBLANK([Length]), "", MAX($2, MIN(5, IF([Length] = 0, FLOOR($1 / IF([CATEGORY] = "H PLATE", [Breadth], [Height])), FLOOR(($1 - 16) / ([Length] + IF([CATEGORY] = "H PLATE", [Breadth], [Height]) + [Take Up] + SWITCH([No. of Ply], 3, 1, 5, 3, 0)))))))']];function j(e,a){let i=0,t="";for(let r=0;r<e.length;r++){const s=e[r];if(t){if(s==="\\"){r++;continue}s===t&&(t="");continue}if(s==='"'){t=s;continue}if("([{".includes(s))i++;else if(")]}".includes(s))i--;else if(i===0&&a(s,r))return}}function fe(e){if(!e.startsWith("(")||!e.endsWith(")"))return!1;let a=0,i="";for(let t=0;t<e.length;t++){const r=e[t];if(i){r===i&&(i="");continue}if(r==='"'){i=r;continue}if(r==="(")a++;else if(r===")"&&(a--,a===0&&t<e.length-1))return!1}return!0}function T(e){let a=e.trim();for(;fe(a);)a=a.slice(1,-1).trim();let i=-1;if(j(a,(c,d)=>{if(c==="?")return i=d,!0}),i<0){let c="",d=0,b=-1,l="";for(let m=0;m<a.length;m++){const f=a[m];if(l){c+=d?"":f,f===l&&(l="");continue}if(f==='"'){l=f,d||(c+=f);continue}if(f==="("){d===0&&(b=m),d++;continue}if(f===")"){d--,d===0&&(c+=`(${T(a.slice(b+1,m))})`);continue}d||(c+=f)}return c}const t=a.slice(0,i).trim(),r=a.slice(i+1);let s=0,p=-1;if(j(r,(c,d)=>{if(c==="?")s++;else if(c===":"){if(s===0)return p=d,!0;s--}}),p<0)return a;const g=T(r.slice(0,p)),h=r.slice(p+1).trim();if(t==="TRUE")return g;if(t==="FALSE")return T(h);const y=T(h);return y.startsWith("IFS(")?`IFS(${T(t)}, ${g}, ${y.slice(4,-1)})`:y.startsWith("IF(")&&!h.startsWith("(")?`IFS(${T(t)}, ${g}, ${y.slice(3,-1).replace(/,([^,]*)$/,", TRUE,$1")})`:`IF(${T(t)}, ${g}, ${y})`}function ge(e,a,i=""){let t=e.replace(/\s+/g," ").trim();if(t=t.replace(/^\(row(?::\s*[A-Za-z]+)?\)\s*=>\s*/,"").replace(/^\(\s*([\s\S]*)\s*\)$/,"$1"),t==="boardGsm"&&(t="boardGsm(row)"),t==="notRoll")return'[BOX TYPE] <> "2 PLY ROLL"';t=t.replace(/(?:P\(\)|getNpdParams\(\))\.takeUp\[[^\]]*\]\s*\?\?\s*""/g,"TAKE_UP([Flute Type])"),t=t.replace(/(?:P\(\)|getNpdParams\(\))\.(\w+)/g,(s,p)=>String(S()[p]??p)),we.forEach(([s,p])=>{t=t.replace(s,p)}),i&&(t=t.replace(/\bkind === "([A-Z]+)"/g,(s,p)=>p===i?"TRUE":"FALSE"));const r=s=>`[${a.get(s)||s}]`;return t=t.replace(/\b(?:n|s|up|Number|String)\(row\.([A-Za-z0-9_]+)\)/g,(s,p)=>r(p)).replace(/\brow\.([A-Za-z0-9_]+)/g,(s,p)=>r(p)).replace(/\bMath\.floor\(/g,"FLOOR(").replace(/\bMath\.round\(/g,"ROUND(").replace(/\bMath\.ceil\(/g,"CEILING(").replace(/\bMath\.max\(/g,"MAX(").replace(/\bMath\.min\(/g,"MIN(").replace(/!has\(\s*(\[[^\]]+\])\s*\)/g,"ISBLANK($1)").replace(/\bhas\(\s*(\[[^\]]+\])\s*\)/g,"ISNOTBLANK($1)").replace(/!(\[[^\]]*\])\.includes\(([^()]*?)\)/g,"NOT(IN($2, {$1}))").replace(/(\[[^\]]*"[^\]]*\])\.includes\(([^()]*?)\)/g,"IN($2, {$1})").replace(/!==/g,"<>").replace(/===/g,"=").replace(/&&/g," AND ").replace(/\|\|/g," OR ").replace(/\{\[([^\]]*)\]\}/g,"{$1}").replace(/\s+/g," ").trim(),T(t).replace(/\s+/g," ").trim()}function Pe(e,a,i,t=""){const r=e.indexOf(`export function ${a}`);if(r<0)return new Map;const s=e.indexOf(`
export function `,r+10),p=e.slice(r,s>0?s:void 0),g=new Map;return be(p).forEach((h,y)=>{const c={},d=/\.\.\.\(kind === "([A-Z]+)" \? \{([^}]*)\} : \{([^}]*)\}\)/.exec(h),b=d&&t?h.replace(d[0],d[1]===t?d[2]:d[3]):h,l=m=>{const f=new RegExp(`\\b${m}:\\s*`).exec(b);if(!f)return;const w=he(b,f.index+f[0].length);return w==="req"?"Yes":!w||w==="true"||w==="false"?w==="true"?"Yes":void 0:ge(w,i,t)};c.formula=l("formula"),c.start=l("suggest"),c.showIf=l("showIf"),c.required=l("required"),g.set(y,c)}),g}const Ne={NPD:[["9001","Text","","","","","",""],["9002","Text","","","","","",""],["9003","Text","","","","","",""],["9004","Text","","","","","",""],["_RowNumber","Number","","n","n","","",""],["NPD ID","Text","","","","Y","UNIQUEID()",""],["Timestamp","DateTime","","","","","NOW()",""],["Date","Date","","","","Y","TODAY()",""],["BOX TYPE","Enum","","","","Y","",""],["Company Id","Ref","","","","Y","","Company Name"],["Customer Name","Text","[Company Id].[Company]","","","Y","",""],["Contact Person","Text","[Company Id].[Contact Person]","","","Y","",""],["Contact Number","Number","[Company Id].[Contact Number]","","","Y","",""],["Email","Email","[Company Id].[Email]","","","Y","",""],["Item Name","Text","","","","Y","",""],["ERP","Number","","","n","Y","IF( ISBLANK(MAX(NPD[ERP])), 94960027, MAX( LIST( MAX(NPD[ERP]), 94960026 ) ) + 1)",""],["Rate","Text","","","","","",""],["Flute Type","Enum","","","","Y","",""],["Ply","Number",'IFS( IN([Flute Type], {"A","B","C","E"}), 3, IN([Flute Type], {"B+C","B+E"}), 5)',"","","Y","",""],["No Of Parts","Number","","","","Y","",""],["No Of Ups","Number","","","","","",""],["Id to Od 2","Number",'IF( [PLY] = 3, 40, IF( [PLY] = 5, 50, "" ))',"","","","",""],["Length (ID)","Number","","","",'[BOX TYPE] <> "2 PLY ROLL"',"",'IF( IN([BOX TYPE], {"DIE CUT", "NON - CONVENTIONAL"}), "Open Length", "Length (ID)")'],["Breadth (ID)","Number","","","",'[BOX TYPE] <> "2 PLY ROLL"',"",'IF( IN([BOX TYPE], {"DIE CUT", "NON - CONVENTIONAL"}), "Open Breadth", "Breadth (ID)")'],["Height (ID)","Number","",'[BOX TYPE]<>"DIE CUT"',"",'[BOX TYPE] <> "2 PLY ROLL"',"",""],["Length (OD)","Number",'SWITCH( [Ply], "3", [Length (ID)] + 3, "5", [Length (ID)] + 5, [Length (ID)] )',"","","Y","",""],["Breadth (OD)","Number",'SWITCH( [Ply], "3", [Breadth (ID)] + 3, "5", [Breadth (ID)] + 5, [Breadth (ID)] )',"","","Y","",""],["Height (OD)","Number",'SWITCH( [Ply], "3", [Height (ID)] + 3, "5", [Height (ID)] + 5, [Height (ID)] )',"","","Y","",""],["PS-L1","Number","","","","Y","",""],["PS L1-BF","Number","","","","Y","",""],["PS F1","Number","","","","Y","",""],["PS F1-BF","Number","","","","Y","",""],["PS L2","Number","","","","Y","",""],["PS L2-BF","Number","","","","Y","",""],["PS F2","Number","","","","Y","",""],["PS F2-BF","Number","","","","Y","",""],["PS L3","Number","","","","Y","",""],["PS L3-BF","Number","","","","Y","",""],["Material Weight inside in One Box","Decimal","","","","Y","",""],["Stack Height","Number","","","","Y","",""],["Safety Factor","Decimal","","","","","",""],["CS (Kg) Std","Decimal","","","","Y","",""],["CS (Kg) Target","Decimal","","","","Y","",""],["BS (kg/cm2) Std","Decimal","","","","Y","",""],["BS (kg/cm2) Calculated","Decimal","","","","","( IF(ISNOTBLANK([PS-L1]), [PS-L1] * [PS L1-BF] / 1000, 0) + IF(ISNOTBLANK([PS F1]), [PS F1] * [PS F1-BF] / 2000, 0) + IF(ISNOTBLANK([PS F2]), [PS F2] * [PS F2-BF] / 2000, 0) + IF(ISNOTBLANK([PS L2]), [PS L2] * [PS L2-BF] / 1000, 0) + IF(ISNOTBLANK([PS L3]), [PS L3] * [PS L3-BF] / 1000, 0))",""],["Take up Factor","Decimal",'IFS( [Flute Type] = "A", 1.5, [Flute Type] = "B", 1.35, [Flute Type] = "C", 1.42, [Flute Type] = "E", 1.26, [Flute Type] = "B+C", 1.33, [Flute Type] = "B+E", 1.3, [Flute Type] = "B+B",1.38, TRUE, "")',"","","","",""],["UPS","Number","","","","","FLOOR(2230 / [Rapc for single box])",""],["RAPC","Number",'IF( ISBLANK([ERP]), "", IF( [Box Type] = "2 PLY ROLL", [MANUAL RAPC], IF( [Box Type] = "NON - CONVENTIONAL", ((([Length (OD)] + [Breadth (OD)]) * 2) + 50) * [UPS] + 16, IF( [Box Type] = "ONE SIDE FLAP", ([Flap Size] + [Height (OD)]) * [UPS] + 16, IF( IN([Box Type], {"RSC", "Die Cut"}), (([Length (OD)] + [Breadth (OD)]) * 2) + 40, "" ) ) ) ))',"","","","",""],["Cutting with Trimming","Number",'IF( IN(UPPER([Box Type]), {"ONE SIDE FLAP", "DIE CUT"}), (([Length (ID)] + 10) * [UPS]) + 16, IF( OR([Breadth (ID)] = 0, ISBLANK([Breadth (ID)])), [Length (ID)], SWITCH( [No Of Parts], 1, (([Length (ID)] + [Breadth (ID)]) * 2) + [ID to OD 2]+40, 2, ([Length (ID)] + [Breadth (ID)]) + [ID to OD 2]+40, "" ) ))',"","","","",""],["Standard Weight(gms)","Number","","","","Y","",""],["Calculated Weight per Box","Number",'IF( [Box Type] = "RSC", ( (2 * ([Length (OD)] + [Breadth (OD)] + 40)) * ((2 * [Flap Size]) + [Height (OD)] + 16) * [Calculated B GSM] ) / 1000000, IF( AND( [Box Type] = "Die Cut", NUMBER([No Of Die Cut Ups(No Of Boxes In One Die Sheet)]) > 0 ), ( [Length (OD)] * [Breadth (OD)] * [Calculated B GSM] ) / (1000000 * NUMBER([No Of Die Cut Ups(No Of Boxes In One Die Sheet)])), 0 ))',"","","","","Calculated Sheet Weight For One Box"],["Standard B GSM","Number","","","","Y","",""],["Calculated B GSM","Number",'IF( ISNOTBLANK([ERP]), [PS-L1] + ([PS F1] * [Take Up Factor]) + [PS L2] + ([PS F2] * [Take Up Factor]) + [PS L3], "")',"","","","",""],["Stitching/Gluing","Enum","","","","Y","",""],["RSL1","Number","","","","Y","",""],["RSL1-BF","Number","","","","Y","",""],["RSF2","Number","","","","Y","",""],["RSF2-BF","Number","","","","Y","",""],["RSL3","Number","","","","Y","",""],["RSL3-BF","Number","","","","Y","",""],["RSF4","Number","","","","Y","",""],["RSF4-BF","Number","","","","Y","",""],["RSL5","Number","","","","Y","",""],["RSF5-BF","Number","","","","Y","",""],["Flap Size","Decimal",'IFS( [Box Type] = "Die Cut", 0, [Ply] = 5, CEILING(([Breadth (OD)] / 2) + 1), [Ply] = 3, CEILING([Breadth (OD)] / 2), TRUE, "")',"","","Y","",""],["Color Id 1","Ref","","","","","","Printing Color 1"],["Printing Colour 1","Text","[Color Id 1].[Color Name]","","","","",""],["Color Id 2","Ref","","","","","","Prinitng Color 2"],["Printing Colour 2","Text","[Color Id 2].[Color Name]","","","","",""],["Printing Colour 3","Text","","","","","",""],["PLAIN BOX","Enum","","AND(ISBLANK([Color Id 1]), ISBLANK([Color Id 2]))","","","","Non Printed Box"],["Whether Plate Applicable","Enum","","","","Y","",""],["Whether PHP Applicable","Enum","","","","Y","",""],["Dimensions Approved","Enum","","","","Y","",""],["Artwork Approved","Enum","","","","Y","",""],["Spec Card","Url","","","","","",""],["Artwork","Url","","","","","",""],["PO Date","Date","","","","Y","",""],["PO Number","Text","","","","Y","",""],["Supplier","Enum","","","","Y","",""],["Printing Block Item Name","Text",'CONCATENATE([Item Name], " Printing Block")',"","","Y","",""],["Block Size (Sq Inch)","Decimal","","","","Y","",""],["Approved Rate of Supplier","Decimal","","","","Y","",""],["PO PDF","File","","","","Y","",""],["Chargeable to Customer","Enum","","","","Y","",""],["Amount","Number","","","","Y","",""],["PO PDF Approval","Enum","","","","Y","",""],["Email Sent to Supplier","Enum","","","","Y","",""],["Email Timestamp","DateTime","","","","Y","",""],["Invoice No.","Number","","","","Y","",""],["Invoice Date","Date","","","","Y","",""],["Invoice Amount","Number","","","","Y","",""],["GE No.","Enum","","","","Y","",""],["MRR No.","Number",'LOOKUP([_thisrow].[GE No.],"MRR FORM","G. E. No.","MRR Number")',"","","Y","",""],["Date of Receipt","Text",'LOOKUP([_thisrow].[GE No.],"MRR FORM","G. E. No.","Dt. of Receipt")',"","","Y","",""],["Supplier Invoice No.(MRR)","Text",'LOOKUP([_thisrow].[GE No.],"MRR FORM","G. E. No.","Sup Doc No.")',"","","Y","",""],["Item Value (MRR)","Number",'LOOKUP([_thisrow].[GE No.],"MRR FORM","G. E. No.","MRR BASIC VALUE")',"","","Y","",""],["Invoice Value (MRR)","Number",'LOOKUP([_thisrow].[GE No.],"MRR FORM","G. E. No.","INVOICE BASIC VALUE")',"","","Y","",""],["Approval Status","Enum","","","","Y","",""],["Debit Note No.","Text","","","","Y","",""],["Debit Note Date","Date","","","","Y","",""],["Debit Note Amount","Number","","","","Y","",""],["Customer PO No.","Number","","","","Y","",""],["Customer PO Date","Date","","","","Y","",""],["Order Quantity","Number","","","","Y","",""],["Order Rate","Decimal","","","","Y","",""],["Customer PO Amount","Number","","","","Y","",""],["No. of Boxes per Sheet in case of Die Cut Box","Number","",'[BOX TYPE]="DIE CUT"',"","","",""],["Reel Size","Number","((2*[Flap Size]+[Height (OD)])*[UPS])+16","","","","",""],["Cutting Size","Number",'IF( ISBLANK([ERP]), "", IF( [Box Type] = "NON - CONVENTIONAL", (2 * [Flap Size]) + [Height (OD)] + 20, IF( IN([Box Type], {"RSC", "Die Cut","ONE SIDE FLAP"}), (([Length (OD)] + [Breadth (OD)]) * 2) + 40, "" ) ))',"","","","",""],["Rapc for single box","Number",'IF( IN([Box Type], {"RSC", "Die Cut"}), (2 * [Flap Size]) + 16 + [Height (OD)], IF( [Box Type] = "ONE SIDE FLAP", ([Flap Size] + [Height (OD)] + 16), IF( [Box Type] = "NON - CONVENTIONAL", (2 * ([Length (OD)] + [Breadth (OD)])) + 50 + 16, "" ) ))',"","","","",""],["No Of Die Cut Ups(No Of Boxes In One Die Sheet)","Number","","","","","",""],["SYNC IN ITEM MASTER","Text","","","","","",""],["PLATE/PHP WEIGHT","Number","","","n","","",""],["HOSTINGER SYNC","Text","","","","","",""],["Weight and Pack Details","Text","","","","","",""],["UOM","Enum","","","","Y","",""],["NPD Update Timestamp","ChangeTimestamp","","","","","",""],["MANUAL RAPC","Number","",'[BOX TYPE] = "2 PLY ROLL"',"",'[BOX TYPE] = "2 PLY ROLL"',"",""],["Status","Enum","","","","Y",'"Active"',""],["Related PLATE ITEM MASTERs","List",'REF_ROWS("PLATE ITEM MASTER", "NPD_ID")',"","n",'[Whether Plate Applicable] ="Yes"',"","Add Plate Items"],["Related PHP ITEM MASTERs","List",'REF_ROWS("PHP ITEM MASTER", "NPD_ID")',"","n",'[Whether PHP Applicable] ="Yes"',"","Add PHP Item"]],PHP:[["9001","Text","","","","","",""],["9002","Text","","","","","",""],["9003","Text","","","","","",""],["9004","Text","","","","","",""],["_RowNumber","Number","","n","n","","",""],["Timestamp","DateTime","","","","Y","NOW()",""],["phpid","Text","","","","","uniqueid()",""],["NPD_ID","Ref","","","","","",""],["ERP Item Code","Number","","","","Y","IF( ISBLANK(MAX(PHP ITEM MASTER[ERP Item Code])), 78000007, MAX( LIST( MAX(PHP ITEM MASTER[ERP Item Code]), 78000006 ) ) + 1)",""],["Master Item Name ERP Code","Number","[NPD_ID].[ERP]","","","","",""],["Item Name","Text","","","","Y",'CONCATENATE( [NPD_ID].[Item Name]& " - "& [Category])',""],["Company","Text","[NPD_ID].[Customer Name]","","","","",""],["Rate","Text","","","","","",""],["Length","Number","","","","Y","",""],["Breadth","Number","","","","Y","",""],["Height","Number","","","","Y","",""],["Creasor 1","Number","",'and([CATEGORY] = "C PLATE", [CATEGORY] ="U PLATE", [CATEGORY] = "Z PLATE")',"","","",""],["Creasor 2","Number","",'and([CATEGORY] = "C PLATE", [CATEGORY] ="U PLATE", [CATEGORY] = "Z PLATE")',"","","",""],["No. of Ply","Number",'IFS( IN([Flute Type], {"A","B","C","E"}), 3, IN([Flute Type], {"B+C","B+E"}), 5)',"","","Y","",""],["Number of Holes in PHP","Number","[Holes Oreintation (L )]* [Holes Oreintation (W)]",'[CATEGORY] = "PHP"',"","Y","",""],["Number of Sets/ Pcs per Box","Number","","","","Y","",""],["Flute Type","Enum","","","","","",""],["Take Up","Decimal",'SWITCH( [Flute Type], "A", 1.5, "B", 1.35, "C", 1.42, "E", 1.26, "B+C", 1.38, "B+E", 1.3, "")',"","","Y","",""],["L1","Number","","","","Y","",""],["L1 BF","Number","","","","Y","",""],["F1","Number","","","","Y","",""],["F1 BF","Number","","","","Y","",""],["L2","Number","","","","Y","",""],["L2 BF","Number","","","","Y","",""],["F2","Number","",'[No. of Ply] ="5"',"","Y","",""],["F2 BF","Number","",'[No. of Ply] ="5"',"","Y","",""],["L3","Number","",'[No. of Ply] ="5"',"","Y","",""],["L3 BF","Number","",'[No. of Ply] ="5"',"","Y","",""],["Board GSM (req) GM/m2","Decimal","","","","","[L1] + [F1] + [L2] + [F2] + ([F1] * [Take Up]) + ([F2] * [Take Up])",""],["Brusting Strength (Req) KG/cm2","Decimal","(([L1]*[L1 BF])/1000) + (([F1]*[F1 BF])/2000) + (([L2]*[L2 BF])/1000) + (([F2]*[F2 BF])/1000) + (([L3]*[L3 BF])/1000)","","","","",""],["Weight Per Pc/ Set (req)","Decimal","","","","","",""],["Calculated Weight Per PC/Set(req)","Decimal","([Length]*[Breadth]*[Board GSM (req) GM/m2])/ 1000000000","","","","",""],["Item Id","Text","","","","","",""],["CATEGORY","Enum","","","","Y","",""],["Holes Oreintation (L )","Number","","","","","",""],["Holes Oreintation (W)","Number","","","","","",""],["No. of Length Plates","Number","[Holes Oreintation (W)]-1","","","","",""],["No. of Width Plates","Number","[Holes Oreintation (L )]-1","","","","",""],["No. of Ups for RAPC","Number",'IF( ISBLANK([Length]), "", IF( [Length] = 0, MIN( LIST( 5, FLOOR(2100 / [Height]) ) ), MIN( LIST( 5, FLOOR( (2100 - 16) / ( [Length] + [Height] + [Take Up] + SWITCH([No. of Ply], 3, 1, 5, 3, 0) ) ) ) ) ))',"","","","",""],["RAPC","Number",'IF( ISNOTBLANK([No. of Ups for RAPC]), ([No. of Ups for RAPC] * [Height]) + 16, "")',"","","","",""],["No. of Ups for Cutting Length (Length piece)","Number",'IF( ISBLANK([Length]), "", MAX( LIST( 1, MIN( LIST( 5, IF( OR([Length]=0, ISBLANK([Length])), FLOOR(1200 / [Height]), FLOOR( (1200 - 16) / ( [Length] + [Height] + [Take Up] + SWITCH([No. of Ply],3,1,5,3,0) ) ) ) ) ) ) ))',"","","","",""],["Cutting Size (Length Piece)","Number","([No. of Ups for Cutting Length (Length piece)] * [Length]) + 10","","","","",""],["No. of Ups for Cutting Length (Width Piece)","Number",'IF( ISBLANK([Length]), "", MAX( LIST( 1, MIN( LIST( 5, IF( OR([Length]=0, ISBLANK([Length])), FLOOR(1200 / [Height]), FLOOR( (1200 - 16) / ( [Length] + [Height] + [Take Up] + SWITCH([No. of Ply],3,1,5,3,0) ) ) ) ) ) ) ))',"","","","",""],["Cutting Size (Width Piece)","Number","[No. of Ups for Cutting Length (Width Piece)] * [Height]","","","","",""],["Plan Qty","Number","","","","","",""],["Sheet Required to Produce (Length Piece)","Number","","","","","",""],["Sheet Required to Produce (Width Piece)","Number","","","","","",""],["Cutter Location","Decimal","IF(ISBLANK([FOC or non FOC]),0,(NUMBER([FOC or non FOC]) - 16) / 2)","","","","",""],["FOC or non FOC","Enum","","","","Y","",""],["If Non FOC then Rate","Number","",'[FOC or non FOC]="NON FOC"',"",'[FOC or non FOC]="NON FOC"',"",""],["Deviation","Number","","","","","",""],["Approval Timestamp","DateTime","","","","","",""],["Approval Email","Email","","","","","",""],["BOX TYPE","Text","[NPD_ID].[BOX TYPE]","","","","",""],["SYNC IN ITEM MASTER","Text","","","","","",""],["Total Weight (Grams","Decimal","","","n","Y","",""],["Calculated B GSM","Decimal","","","n","Y","",""],["Hostinger Sync","DateTime","","","","Y","NOW()",""]],PLATE:[["9001","Text","","","","","",""],["9002","Text","","","","","",""],["9003","Text","","","","","",""],["9004","Text","","","","","",""],["_RowNumber","Number","","n","n","","",""],["Timestamp","DateTime","","","","Y","NOW()",""],["plateid","Text","","","","","UNIQUEID()",""],["NPD_ID","Ref","","","","","",""],["ERP Item Code","Number","","","","","IF( ISBLANK(MAX(PLATE ITEM MASTER[ERP Item Code])), 77000014, MAX( LIST( MAX(PLATE ITEM MASTER[ERP Item Code]), 77000013 ) ) + 1)","ERP Code"],["Master Item Name ERP Code","Text","[NPD_ID].[ERP]","","","","",""],["Item Name","Text","","","","",'CONCATENATE( [NPD_ID].[Item Name]& " - "& [Category])',""],["Company","Text","[NPD_ID].[Customer Name]","","","","",""],["Rate","Text","","","","","",""],["Type of Plate","Text","","","","","",""],["Length","Number","","","","","",""],["Breadth","Number","",'[CATEGORY] ="H Plate"',"","","",""],["Height","Number","",'[CATEGORY] <>"H Plate"',"","","",""],["Creasor 1","Text","",'AND([CATEGORY] <> "H Plate", [CATEGORY] <> "V Plate")',"","","",""],["Creasor 2","Text","",'AND([CATEGORY] <> "H Plate", [CATEGORY] <> "V Plate")',"","","",""],["No. of Ply","Number",'IFS( IN([Flute Type], {"A","B","C","E"}), 3, IN([Flute Type], {"B+C","B+E"}), 5)',"","","","",""],["Number of Sets/ Pcs per Box","Number","","","","","",""],["Flute Type","Enum","","","","","",""],["Take Up","Number",'SWITCH( [Flute Type], "A", 1.5, "B", 1.35, "C", 1.42, "E", 1.26, "B+C", 1.38, "B+E", 1.3, "")',"","","","",""],["L1","Number","","","","","",""],["L1 BF","Number","","","","","",""],["F1","Number","","","","","",""],["F1 BF","Number","","","","","",""],["L2","Number","","","","","",""],["L2 BF","Number","","","","","",""],["F2","Number","","","","","",""],["F2 BF","Number","","","","","",""],["L3","Number","","","","","",""],["L3 BF","Number","","","","","",""],["Board GSM (req) GM/m2","Number","[L1] + [F1] + [L2] + [F2] + ([F1] * [Take Up]) + ([F2] * [Take Up])","","","","",""],["Brusting Strength (Req) KG/cm2","Number","(([L1]*[L1 BF])/1000) + (([F1]*[F1 BF])/2000) + (([L2]*[L2 BF])/1000) + (([F2]*[F2 BF])/1000) + (([L3]*[L3 BF])/1000)","","","","",""],["Weight Per Pc/ Set (req)","Number","","","","","",""],["Calculated Weight Per PC/Set(req)","Number","([Length]*[Breadth]*[Board GSM (req) GM/m2])/ 1000000000","","","","",""],["Item Id","Text","","","","","",""],["CATEGORY","Enum","","","","Y","",""],["No. of Ups for RAPC","Number",'IF( ISBLANK([Length]), "", IF( [Length] = 0, MIN( LIST( 5, FLOOR(2100 / [Height]) ) ), MIN( LIST( 5, FLOOR( (2100 - 16) / ( [Length] + [Height] + [Take Up] + SWITCH([No. of Ply], 3, 1, 5, 3, 0) ) ) ) ) ))',"","","","",""],["RAPC","Number",'IF( ISNOTBLANK([No. of Ups for RAPC]), ([No. of Ups for RAPC] * [Height]) + 16, "")',"","","","",""],["No. of Ups for Cutting","Number",'IF( ISBLANK([Length]), "", IF( OR([Length]=0, ISBLANK([Length])), MIN( LIST( 5, FLOOR(2100 / [Height]) ) ), MIN( LIST( 5, FLOOR( (2100 - 16) / ( [Length] + [Height] + [Take Up] + SWITCH([No. of Ply],3,1,5,3,0) ) ) ) ) ))',"","","","",""],["Cutting Size (Length Piece)","Number","","","","","",""],["Plan Qty","Number","","","","","",""],["Sheet Required to Produce (Length Piece)","Number","","","","","",""],["Cutter Location","Text","","","","","",""],["FOC or non FOC","Enum","","","","","",""],["If Non FOC then Rate","Text","","","","","",""],["Deviation","Text","","","","","",""],["Approval Timestamp","DateTime","","","","","",""],["Approval Email","Email","","","","","",""],["BOX TYPE","Text","[NPD_ID].[BOX TYPE]","","","","",""],["SYNC IN ITEM MASTER","Text","","","","","",""],["Calculted B GSM","Number","","","n","Y","",""],["Total Weight (Grams)","Decimal","","","n","Y","",""],["Hostinger Sync","DateTime","","","","Y","NOW()",""]]},W=e=>e.toLowerCase().replace(/[^a-z0-9]/g,""),ke={boxType:"BOX TYPE",customerName:"Company Id",erp:"ERP",lengthId:"Length (ID)",breadthId:"Breadth (ID)",calculatedWeightPerBox:"Calculated Weight per Box",printingColour1:"Color Id 1",printingColour2:"Color Id 2",printingColour3:"Color Id 3",plainBox:"PLAIN BOX",relatedPlateItems:"Related PLATE ITEM MASTERs",relatedPhpItems:"Related PHP ITEM MASTERs",bsKgCm2Calculated:"BS (kg/cm2) Calculated",dieCutUps:"No Of Die Cut Ups(No Of Boxes In One Die Sheet)",boxesPerSheetDieCut:"No. of Boxes per Sheet in case of Die Cut Box",manualRapc:"MANUAL RAPC",erpItemCode:"ERP Item Code",masterItemNameErpCode:"Master Item Name ERP Code",npdItemName:"NPD_ID",numberOfSetsPerBox:"Number of Sets/ Pcs per Box",brustingStrengthReq:"Brusting Strength (Req) KG/cm2",weightPerPcReq:"Weight Per Pc/ Set (req)",calculatedWeightPerPcReq:"Calculated Weight Per PC/Set(req)",holesOrientationL:"Holes Oreintation (L )",holesOrientationW:"Holes Oreintation (W)",noOfUpsForCuttingLengthPiece:"No. of Ups for Cutting Length (Length piece)",noOfUpsForCuttingWidthPiece:"No. of Ups for Cutting Length (Width Piece)",focOrNonFoc:"FOC or non FOC",nonFocRate:"If Non FOC then Rate",category:"CATEGORY"},H=(e,a)=>e==="Y"?"Yes":e==="n"?"No":e||a,G=e=>e?{asName:e[0],asType:e[1],asFormula:e[2],asShow:H(e[3],"Yes"),asEdit:e[2]?"No (formula)":H(e[4],"Yes"),asRequired:H(e[5],"No"),asInitial:e[6],asDisplay:e[7]}:{asName:"",asType:"",asFormula:"",asShow:"",asEdit:"",asRequired:"",asInitial:"",asDisplay:""},Se={boxType:{rule:"Pick from list ("+Q.join(", ")+")"},customerName:{rule:"Pick a company from Companies"},contactPerson:{rule:"From the company's Contact Person"},contactNumber:{rule:"From the company's Contact Number"},email:{rule:"From the company's Email"},itemName:{rule:"Typed. Must not repeat an existing NPD item name"},erp:{rule:"Starts at highest 8-digit ERP + 1 (series from 94960027)",change:"Only 8-digit ERPs count (a mistyped long code does not jump the series)"},status:{rule:"Starts as Active"},fluteType:{rule:"Pick from list ("+Object.keys(de).join(", ")+")"},ply:{rule:"A, B, C, E = 3 ply; B+C, B+E, B+B = 5 ply",change:"B+B counted as 5 ply (AppSheet left it blank)"},idToOd2:{rule:"3 ply = 40; 5 ply = 50"},lengthId:{required:"Yes, except 2 PLY ROLL"},breadthId:{required:"Yes, except 2 PLY ROLL"},heightId:{required:"Yes, except 2 PLY ROLL",shown:"Hidden for DIE CUT"},lengthOd:{rule:"Length (ID) + 3 for 3 ply, + 5 for 5 ply"},breadthOd:{rule:"Breadth (ID) + 3 for 3 ply, + 5 for 5 ply"},heightOd:{rule:"Height (ID) + 3 for 3 ply, + 5 for 5 ply"},flapSize:{rule:"3 ply: Breadth OD ÷ 2; 5 ply: Breadth OD ÷ 2 + 1; rounded UP to a whole number (150.5 → 151); DIE CUT: 0",change:"Owner 21-Dec: rounded up everywhere (was exact .5 from 11-Dec)"},takeUpFactor:{rule:"From the Take Up table by Flute Type"},calculatedBGsm:{rule:"PS-L1 + PS F1 × Take Up + PS L2 + PS F2 × Take Up + PS L3. Whole number"},bsKgCm2Calculated:{rule:"Starts at L1×BF/1000 + F1×BF/2000 + L2×BF/1000 + F2×BF/2000 + L3×BF/1000 (PS papers); can be typed over"},calculatedWeightPerBox:{rule:"RSC: 2 × (Length OD + Breadth OD + 40) × (2 × Flap + Height OD + 16) × Calculated B GSM ÷ 1,000,000. DIE CUT: Length OD × Breadth OD × GSM ÷ (1,000,000 × Die Cut Ups). Whole number"},plainBox:{shown:"Only when no Printing Colour is chosen"},printingBlockItemName:{rule:'Item Name + " Printing Block"'},boxesPerSheetDieCut:{shown:"Only for DIE CUT"},manualRapc:{required:"Yes for 2 PLY ROLL",shown:"Only for 2 PLY ROLL"},rapcForSingleBox:{rule:"RSC / DIE CUT: 2 × Flap + 16 + Height OD; ONE SIDE FLAP: Flap + Height OD + 16; NON - CONVENTIONAL: 2 × (Length OD + Breadth OD) + 66",change:"Owner 26-Dec: DIE CUT as AppSheet again"},ups:{rule:"Starts at 2230 ÷ RAPC for single box (rounded down); can be typed over",change:"Editable, as AppSheet's initial value"},rapc:{rule:"RSC / DIE CUT: (Length OD + Breadth OD) × 2 + 40; ONE SIDE FLAP: (Flap + Height OD) × UPS + 16; NON - CONVENTIONAL: ((Length OD + Breadth OD) × 2 + 50) × UPS + 16; 2 PLY ROLL: Manual RAPC"},cuttingWithTrimming:{rule:"ONE SIDE FLAP / DIE CUT: (Length ID + 10) × UPS + 16; no Breadth: Length ID; 1 part: (Length ID + Breadth ID) × 2 + Id to Od 2 + 40; 2 parts: Length ID + Breadth ID + Id to Od 2 + 40",change:"Owner 10-Dec: blank for DIE CUT"},cuttingSize:{rule:"NON - CONVENTIONAL: 2 × Flap + Height OD + 20; RSC / DIE CUT / ONE SIDE FLAP: (Length OD + Breadth OD) × 2 + 40"},reelSize:{rule:"(2 × Flap + Height OD) × UPS + 16",change:"Owner 26-Dec: DIE CUT as AppSheet again"},whetherPlateApplicable:{rule:"Yes / No. Yes needs at least one Plate line"},whetherPhpApplicable:{rule:"Yes / No. Yes needs at least one PHP line"}},Ie=e=>({erpItemCode:{rule:e==="PHP"?"Last PHP code (78…) + 1. Locked":"Last Plate code (77…) + 1. Locked",change:"Owner 9-Dec: locked to own series"},masterItemNameErpCode:{rule:"ERP of the NPD item it is added from. Locked",change:"Owner 9-Dec: locked"},npdItemName:{rule:"From the NPD item"},company:{rule:"Customer of the NPD item"},boxType:{rule:"Box Type of the NPD item"},itemName:{rule:"Starts as NPD Item Name - Category; can be typed over"},breadth:e==="PLATE"?{shown:"Only for H PLATE"}:{},height:e==="PLATE"?{shown:"Hidden for H PLATE"}:{},creasor1:{shown:e==="PHP"?"Only for C / U / Z PLATE":"Hidden for H PLATE and V PLATE",change:e==="PHP"?"AppSheet's AND never matched":void 0},creasor2:{shown:e==="PHP"?"Only for C / U / Z PLATE":"Hidden for H PLATE and V PLATE",change:e==="PHP"?"AppSheet's AND never matched":void 0},noOfPly:{rule:"A, B, C, E = 3; B+C, B+E = 5"},takeUp:{rule:"From the Take Up table by Flute Type",change:e==="PLATE"?"AppSheet stored Plate Take Up as a whole number (1 / 2); app keeps the real value":"B+C 1.33 (AppSheet 1.38)"},f2:e==="PHP"?{shown:"Only for 5 ply"}:{},f2Bf:e==="PHP"?{shown:"Only for 5 ply"}:{},l3:e==="PHP"?{shown:"Only for 5 ply"}:{},l3Bf:e==="PHP"?{shown:"Only for 5 ply"}:{},boardGsmReq:{rule:"L1 + F1 × Take Up + L2 + F2 × Take Up + L3"+(e==="PHP"?"; can be typed over":""),change:"Owner 9-Dec: AppSheet counted flutes twice and missed L3"},brustingStrengthReq:{rule:"L1×BF/1000 + F1×BF/2000 + L2×BF/1000 + F2×BF/2000 + L3×BF/1000",change:"Owner 9-Dec: F2 ÷ 2000 (AppSheet ÷ 1000)"},calculatedWeightPerPcReq:{rule:"Length × Breadth × Board GSM ÷ 1,000,000,000"},numberOfHolesInPhp:{rule:"Holes (L) × Holes (W)",shown:"Only for category PHP"},noOfLengthPlates:{rule:"Holes (W) − 1"},noOfWidthPlates:{rule:"Holes (L) − 1"},noOfUpsForRapc:{rule:e==="PLATE"?"(2100 − 16) ÷ (Length + Height + Take Up + ply add), max 5. H PLATE uses Breadth in place of Height":"(2100 − 16) ÷ (Length + Height + Take Up + ply add), max 5",change:e==="PLATE"?"Owner 10-Dec: H PLATE uses Breadth (AppSheet gave RAPC 16)":void 0},rapc:{rule:e==="PLATE"?"Ups for RAPC × Height + 16 (H PLATE: × Breadth)":"Ups for RAPC × Height + 16"},noOfUpsForCuttingLengthPiece:{rule:"(1200 − 16) ÷ (Length + Height + Take Up + ply add), between 1 and 5"},cuttingSizeLengthPiece:e==="PHP"?{rule:"Ups (Length piece) × Length + 10"}:{rule:"Typed"},noOfUpsForCuttingWidthPiece:{rule:"Same as Length piece ups"},cuttingSizeWidthPiece:{rule:"Ups (Width piece) × Height"},noOfUpsForCutting:{rule:"Same as Ups for RAPC (H PLATE uses Breadth)"},cutterLocation:{rule:"(RAPC − 16) ÷ 2",change:e==="PHP"?"Owner 9-Dec: AppSheet used the FOC text (always −8)":"AppSheet: typed by hand"},nonFocRate:e==="PHP"?{required:"Yes when NON FOC",shown:"Only when NON FOC"}:{required:"No",shown:"Always (as AppSheet)"}}),K="Old items keep their saved values. Old rules seen in old rows: B+C Take Up 1.38 (now 1.33); Cutting with Trimming +52 (3 ply) / +60 (5 ply) (now Id to Od 2 + allowance). Opening an old item shows its saved values; editing it uses today's numbers.",J=(e,a)=>{const i=Object.entries(a.takeUp).filter(([t])=>e==="NPD"||t!=="B+B").map(([t,r])=>`${t} ${r}`).join(" · ");return e==="NPD"?[["Take Up table",i],["Id to Od 2",`3 ply ${a.idToOd3} · 5 ply ${a.idToOd5}`],["OD allowance",`3 ply +${a.odAdd3} mm · 5 ply +${a.odAdd5} mm`],["Reel width for UPS",String(a.reelWidth)],["Allowances",`RAPC / cutting size +${a.rapcAdd} · single box +${a.singleBoxAdd} · reel +${a.reelAdd} · cutting with trimming +${a.trimAdd} · NON - CONVENTIONAL +${a.nonConvAdd}`],["Flap Size","Rounded UP to a whole number: 3 ply Breadth (OD) ÷ 2 · 5 ply ÷ 2 + 1 · DIE CUT 0"],["Box Types",Q.join(" · ")],["Old items",K]]:[["Take Up table",i],["RAPC width",`${a.partRapcWidth} (− ${a.partRapcAdd} trim)`],...e==="PHP"?[["Cutting width",`${a.partCutWidth} (− ${a.partRapcAdd} trim)`]]:[],["Ply add in ups",`3 ply +${a.partPlyAdd3} · 5 ply +${a.partPlyAdd5}`],["Ups limit",`max ${a.partMaxUps}${e==="PHP"?" (cutting: min 1)":""}`],...e==="PLATE"?[["H PLATE","Ups / RAPC use Breadth (Height is hidden)"]]:[],["Old items",K]]};function Ce({onClose:e}){const[a,,,i]=ae("settings",[],{cacheToLocalStorage:!1}),[t,r]=k.useState(()=>JSON.parse(JSON.stringify(S()))),[s,p]=k.useState(!1),[g,h]=k.useState(""),y="w-28 rounded border-2 border-slate-300 px-2 py-1 text-right text-sm text-black",c=async()=>{const l=S(),m=[];if(Object.entries(t.takeUp).forEach(([w,N])=>{l.takeUp[w]!==N&&m.push(`Take Up ${w}: ${l.takeUp[w]} → ${N}`)}),q.forEach(([w,N])=>{l[w]!==t[w]&&m.push(`${N}: ${l[w]} → ${t[w]}`)}),Object.entries(t.hsnByBoxType||{}).forEach(([w,N])=>{String(l.hsnByBoxType?.[w]||"")!==String(N||"")&&m.push(`HSN ${w}: ${l.hsnByBoxType?.[w]||"-"} → ${N||"-"}`)}),!m.length){h("Nothing changed.");return}if([...Object.values(t.takeUp),...q.map(([w])=>t[w])].some(w=>!Number.isFinite(Number(w)))){h("Every value must be a number.");return}p(!0);try{const w=await fetch("/api/npd-params",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${localStorage.getItem("authToken")||""}`},body:JSON.stringify({params:t,changes:m.join("; ")})}),N=await w.json().catch(()=>({}));if(!w.ok)throw new Error(N?.error||"Could not save.");await i?.refresh?.({force:!0}),h(`Saved: ${m.join("; ")}${N?.hsnUpdated?` · HSN set on ${N.hsnUpdated} NPD items`:""}`),setTimeout(()=>window.location.reload(),900)}catch(w){h(w.message)}finally{p(!1)}},d=pe(a[0]?.npdParams),b=l=>l===""?"":Number(l);return n.jsxs("div",{className:"space-y-3 rounded-xl border-2 border-orange-500 bg-orange-50 p-4",children:[n.jsx("div",{className:"text-sm font-black uppercase text-black",children:"Edit fixed numbers (Admin) – the NPD / PHP / Plate formulas use these straight away"}),n.jsxs("div",{className:"grid gap-2 sm:grid-cols-2 lg:grid-cols-4",children:[Object.keys(t.takeUp).map(l=>n.jsxs("label",{className:"flex items-center justify-between gap-2 text-sm font-bold text-black",children:["Take Up ",l,n.jsx("input",{className:y,value:String(t.takeUp[l]),onChange:m=>r({...t,takeUp:{...t.takeUp,[l]:b(m.target.value)}})})]},l)),Object.keys(t.hsnByBoxType||{}).map(l=>n.jsxs("label",{className:"flex items-center justify-between gap-2 text-sm font-bold text-black",children:["HSN ",l,n.jsx("input",{className:y,value:String(t.hsnByBoxType[l]||""),onChange:m=>r({...t,hsnByBoxType:{...t.hsnByBoxType,[l]:m.target.value.trim()}})})]},`hsn-${l}`)),q.map(([l,m])=>n.jsxs("label",{className:"flex items-center justify-between gap-2 text-sm font-bold text-black",children:[m,n.jsx("input",{className:y,value:String(t[l]),onChange:f=>r({...t,[l]:b(f.target.value)})})]},l))]}),n.jsxs("div",{className:"flex flex-wrap items-center gap-2",children:[n.jsx("button",{type:"button",disabled:s,onClick:c,className:"rounded bg-black px-4 py-2 text-sm font-bold text-white disabled:opacity-50",children:s?"Saving…":"Save"}),n.jsx("button",{type:"button",onClick:()=>r(JSON.parse(JSON.stringify(me))),className:"rounded border-2 border-black px-4 py-2 text-sm font-bold",children:"Reset to default values"}),n.jsx("button",{type:"button",onClick:e,className:"rounded border-2 border-slate-400 px-4 py-2 text-sm font-bold",children:"Cancel"}),g&&n.jsx("span",{className:"text-sm font-bold text-orange-900",children:g})]}),d.length>0&&n.jsxs("div",{className:"max-h-40 overflow-auto text-xs text-black",children:[n.jsx("div",{className:"font-black uppercase",children:"Change history"}),d.slice(0,30).map((l,m)=>n.jsxs("div",{children:[String(l.at).slice(0,16).replace("T"," ")," · ",l.by,": ",l.changes]},m))]})]})}const z={erp:"IF(saved item, keep its ERP, MAX(all NPD ERP, 94960026) + 1)",erpItemCode:"IF(saved item, keep its code, MAX(all codes of this series, first code − 1) + 1)  (PHP from 78000007, Plate from 77000014)"};function V(e,a){return a&&(z[e]&&/=>|\.map\(|\.filter\(/.test(a)?z[e]:a.replace(/odOf\(row,\s*(\[[^\]]+\])\)/g,(i,t)=>`SWITCH([Ply], 3, ${t} + 3, 5, ${t} + 5, ${t})`).replace(/^plyOf$/,'IFS(IN([Flute Type], {"A","B","C","E"}), 3, IN([Flute Type], {"B+C","B+E","B+B"}), 5)').replace(/TAKE_UP\(\[Flute Type\]\)/g,()=>`IFS(${Object.entries(S().takeUp||{}).map(([i,t])=>`[Flute Type] = "${i}", ${t}`).join(", ")})  (values from the Take Up table in Parameters)`).replace(/s\(company\(row\)\?\.(\w+)\)/g,(i,t)=>`[Company Id].[${t.replace(/([A-Z])/g," $1").replace(/^./,r=>r.toUpperCase())}]`).replace(/s\(npdOf\(row\)\?\.itemName OR npdOf\(row\)\?\.name\)/g,"[NPD].[Item Name]").replace(/s\(npdOf\(row\)\?\.(\w+)\)/g,(i,t)=>`[NPD].[${t.replace(/([A-Z])/g," $1").replace(/^./,r=>r.toUpperCase())}]`).replace(/^\[(.+), \[Category\]\]\.filter\(Boolean\)\.join\(" - "\)$/,(i,t)=>`CONCATENATE(${t}, " - ", [Category])`))}function X(e,a){const i=Pe(ye,e==="NPD"?"npdFields":"partFields",a,e==="NPD"?"":e);return i.forEach((t,r)=>{t.formula=V(r,t.formula),t.start=V(r,t.start)}),i}const Z={NPD:{erp:"94960060",boxType:"RSC",fluteType:"A",noOfParts:1,lengthId:543,breadthId:258,heightId:215,psL1:170,psL1Bf:22,psF1:140,psF1Bf:22,psL2:170,psL2Bf:22},PHP:{category:"PHP",fluteType:"B",length:285,breadth:213,height:60,l1:120,l1Bf:18,f1:120,f1Bf:18,l2:120,l2Bf:18,holesOrientationL:4,holesOrientationW:3,focOrNonFoc:"FOC"},PLATE:{category:"V PLATE",fluteType:"B+C",length:335,height:158,l1:150,l1Bf:20,f1:150,f1Bf:20,l2:150,l2Bf:20,f2:150,f2Bf:20,l3:150,l3Bf:20}};function Oe({tab:e,exactByKey:a,onClose:i,initialKey:t}){const r=k.useMemo(()=>e==="NPD"?_({companies:[],npdItems:[],colours:[]}):M({kind:e,npdItems:[],rows:[],categories:[]}),[e]),s=r.filter(o=>o.type!=="custom"),[p,g]=k.useState(t),h=(S().formulas||{})[`${e}.${p}`]||{},y=a.get(p)||{},c=r.find(o=>o.key===p),[d,b]=k.useState({formula:"",showIf:"",required:"",options:"",hidden:!1});k.useEffect(()=>{b({formula:h.formula||y.formula||"",showIf:h.showIf||y.showIf||"",required:h.required||y.required||"",options:h.options||(Array.isArray(c?.options)?c.options.join(`
`):""),hidden:h.hidden==="Yes"})},[p,e]);const[l,m]=k.useState(""),[f,w]=k.useState(!1),N=k.useMemo(()=>ce(r,Z[e]),[r,e]),E=o=>{if(!o.trim())return{ok:!0,value:"(not changed)"};try{const P=ue(o,r)(N);return{ok:!0,value:String(typeof P=="number"?Math.round(P*1e3)/1e3:P)}}catch(P){return{ok:!1,value:P.message}}},R=o=>/\b(row|s|n|up|npdOf|company)\(|\?\.|=>/.test(String(o||"")),L=!!(c?.formula||c?.suggest)&&!R(y.formula),u=o=>d[o].trim()===(h[o]||y[o]||"").trim()&&!h[o]?{ok:!0,value:"app formula (not changed)"}:E(d[o]),C=c?.type==="enum"&&Array.isArray(c?.options)&&!["customerName","printingColour1","printingColour2","printingColour3","category","npdId"].includes(p),I={formula:L?u("formula"):{ok:!0,value:""},showIf:u("showIf"),required:u("required")},O=async(o,P)=>{w(!0);try{const x={...S(),formulas:o},A=await fetch("/api/npd-params",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${localStorage.getItem("authToken")||""}`},body:JSON.stringify({params:x,changes:P})}),D=await A.json().catch(()=>({}));if(!A.ok)throw new Error(D?.error||"Could not save.");m("Saved. Reloading…"),setTimeout(()=>window.location.reload(),800)}catch(x){m(x.message)}finally{w(!1)}},F=()=>{if(!I.formula.ok||!I.showIf.ok||!I.required.ok){m("Fix the formula errors first.");return}const o={};L&&d.formula.trim()&&d.formula.trim()!==(y.formula||"")&&(o.formula=d.formula.trim()),d.showIf.trim()&&d.showIf.trim()!==(y.showIf||"")&&(o.showIf=d.showIf.trim()),d.required.trim()&&d.required.trim()!==(y.required||"")&&(o.required=d.required.trim());const P=Array.isArray(c?.options)?r.find(A=>A.key===p)?.adminOverride?"":c.options.join(`
`):"";C&&d.options.trim()&&d.options.trim()!==P.trim()&&d.options.trim()!==(h.options||"").trim()?o.options=d.options.trim():C&&h.options&&d.options.trim()===(h.options||"").trim()&&(o.options=h.options),d.hidden&&(o.hidden="Yes");const x={...S().formulas||{}};Object.keys(o).length?x[`${e}.${p}`]=o:delete x[`${e}.${p}`],O(x,`${e} ${c?.label}: ${Object.keys(o).length?Object.entries(o).map(([A,D])=>`${A} = ${D}`).join(" | "):"back to app formula"}`)},ee=()=>{const o={...S().formulas||{}};delete o[`${e}.${p}`],O(o,`${e} ${c?.label}: reset to app formula`)},Y="w-full rounded-lg border-2 border-slate-300 bg-white p-2 font-mono text-xs text-black focus:border-indigo-600 focus:outline-none",[v,te]=k.useState("formula"),ne=o=>{o&&b(P=>({...P,[v]:`${P[v]||""}${P[v]&&!/\s$/.test(P[v])?" ":""}[${o}]`}))},re=o=>n.jsx("span",{className:`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-black ${o.ok?/not changed/.test(o.value)?"bg-slate-100 text-slate-600":"bg-emerald-100 text-emerald-800":"bg-red-100 text-red-800"}`,children:o.ok?/not changed/.test(o.value)?"App formula":`Sample result: ${o.value}`:`Error: ${o.value}`}),$=!!(S().formulas||{})[`${e}.${p}`],B=(o,P,x,A)=>n.jsxs("div",{className:"rounded-lg border border-slate-300 bg-white p-3",children:[n.jsxs("div",{className:"mb-1 flex flex-wrap items-center justify-between gap-2",children:[n.jsxs("div",{className:"text-xs font-black uppercase text-slate-800",children:[P," ",n.jsx("span",{className:"font-semibold normal-case text-slate-500",children:x})]}),re(I[o])]}),n.jsx("textarea",{rows:A,className:Y,value:d[o],onFocus:()=>te(o),onChange:D=>b({...d,[o]:D.target.value})})]});return n.jsx("div",{className:"fixed inset-0 z-[130] flex items-start justify-center overflow-auto bg-black/40 p-4",onClick:i,children:n.jsxs("div",{className:"mt-8 flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border-2 border-indigo-600 bg-slate-50 shadow-2xl",onClick:o=>o.stopPropagation(),children:[n.jsxs("div",{className:"flex items-start justify-between gap-3 border-b border-slate-300 bg-white px-5 py-3",children:[n.jsxs("div",{children:[n.jsxs("div",{className:"text-[11px] font-black uppercase tracking-wide text-indigo-700",children:[e," · ",String(c?.section||"")]}),n.jsxs("div",{className:"text-lg font-black text-black",children:["Edit Field – ",c?.label,$?n.jsx("span",{className:"ml-2 rounded bg-amber-100 px-2 py-0.5 align-middle text-[11px] font-black text-amber-900",children:"Changed by Admin"}):null]})]}),n.jsx("button",{type:"button",style:{width:"auto"},onClick:i,className:"rounded border-2 border-slate-400 px-2 py-0.5 text-sm font-black",children:"✕"})]}),n.jsxs("div",{className:"space-y-3 overflow-auto px-5 py-4",children:[n.jsxs("div",{className:"flex flex-wrap items-center gap-3",children:[n.jsxs("label",{className:"flex items-center gap-2 text-sm font-bold text-black",children:["Field",n.jsx("select",{value:p,onChange:o=>{g(o.target.value),m("")},className:"rounded-lg border-2 border-slate-300 px-2 py-1",children:s.map(o=>n.jsxs("option",{value:o.key,children:[o.label,(S().formulas||{})[`${e}.${o.key}`]?"  (changed)":""]},o.key))})]}),n.jsxs("label",{className:"flex items-center gap-2 text-sm font-bold text-black",children:["Show in Form",n.jsxs("select",{value:d.hidden?"No":"Yes",onChange:o=>b({...d,hidden:o.target.value==="No"}),className:`rounded-lg border-2 px-2 py-1 ${d.hidden?"border-red-400 bg-red-50":"border-slate-300"}`,children:[n.jsx("option",{children:"Yes"}),n.jsx("option",{children:"No"})]})]})]}),!L&&(c?.formula||c?.suggest)&&n.jsx("div",{className:"rounded-lg border border-amber-400 bg-amber-50 p-2 text-xs font-bold text-amber-900",children:"This value is looked up from another list (company / NPD item), so its formula can't be changed here."}),L&&B("formula",c?.formula?"Formula":"Starting value",c?.formula?"(auto, read only in the form)":"(can be typed over in the form)",3),c?.type==="enum"&&(C?n.jsxs("div",{className:"rounded-lg border border-slate-300 bg-white p-3",children:[n.jsxs("div",{className:"mb-1 text-xs font-black uppercase",children:["Dropdown options ",n.jsx("span",{className:"font-semibold normal-case text-slate-500",children:"(one per line)"})]}),n.jsx("textarea",{rows:5,className:Y,value:d.options,onChange:o=>b({...d,options:o.target.value})})]}):n.jsx("div",{className:"rounded-lg border border-slate-300 bg-white p-2 text-xs font-bold text-slate-700",children:"Dropdown list comes from its master list – change it there."})),B("showIf","Show If","(blank = always shown)",2),B("required","Required If","(blank = app rule)",2),n.jsxs("div",{className:"flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-indigo-300 bg-indigo-50 p-2 text-xs",children:[n.jsxs("span",{className:"font-black text-indigo-900",children:["Insert field into ",v==="formula"?"Formula":v==="showIf"?"Show If":"Required If",":"]}),n.jsxs("select",{value:"",onChange:o=>ne(o.target.value),className:"rounded border border-indigo-300 bg-white px-2 py-1 text-xs",children:[n.jsx("option",{value:"",children:"Choose a field…"}),r.filter(o=>o.type!=="custom").map(o=>n.jsx("option",{value:o.label,children:o.label},o.key))]}),n.jsx("span",{className:"text-slate-600",children:"Functions: IF, IFS, AND, OR, ISBLANK, ROUND, CEILING, FLOOR, MIN, MAX, SWITCH, IN"})]}),n.jsxs("details",{className:"rounded-lg border border-slate-300 bg-white p-2 text-xs text-slate-700",children:[n.jsxs("summary",{className:"cursor-pointer font-bold",children:["Sample item used for the test · current app value: ",n.jsx("b",{children:String(N[p]??"")||"-"})]}),n.jsx("div",{className:"mt-1",children:Object.entries(Z[e]).map(([o,P])=>`${o} ${P}`).join(" · ")})]})]}),n.jsxs("div",{className:"flex flex-wrap items-center gap-2 border-t border-slate-300 bg-white px-5 py-3",children:[n.jsx("button",{type:"button",disabled:f,onClick:F,className:"rounded-lg bg-indigo-700 px-5 py-2 text-sm font-black text-white disabled:opacity-50",children:f?"Saving…":"Save"}),n.jsx("button",{type:"button",disabled:f||!$,onClick:ee,className:"rounded-lg border-2 border-black px-4 py-2 text-sm font-bold disabled:opacity-40",children:"Reset to app formula"}),n.jsx("button",{type:"button",onClick:i,className:"rounded-lg border-2 border-slate-400 px-4 py-2 text-sm font-bold",children:"Close"}),l&&n.jsx("span",{className:"text-sm font-bold text-indigo-900",children:l})]})]})})}async function xe(e,a){const[{default:i},{default:t}]=await Promise.all([U(()=>import("./jspdf.es.min-kSwsnO_a.js"),__vite__mapDeps([0,1,2,3,4])),U(()=>import("./jspdf.plugin.autotable-B0IxatYY.js"),[])]),r=new i({orientation:"landscape",unit:"mm",format:"a4"});r.setFont("helvetica","bold"),r.setFontSize(13),r.text(`NPD APP – ${e} Item Formulas`,10,12),r.setFont("helvetica","normal"),r.setFontSize(8),r.text(`Downloaded ${new Date().toLocaleString("en-IN")}`,10,17),t(r,{startY:21,head:[["#","Section","Field","Type","NPD APP Formula","Show If","Required If"]],body:a.map((s,p)=>[String(p+1),s.section||"",s.field||"",s.type||"",s.appFormula||s.rule||"",s.appShowIf||"",s.appRequiredIf||""]),theme:"grid",styles:{fontSize:7,cellPadding:1.2,lineColor:[0,0,0],lineWidth:.1,textColor:0,overflow:"linebreak",valign:"top"},headStyles:{fillColor:[194,65,12],textColor:255,fontStyle:"bold"},columnStyles:{0:{cellWidth:8},1:{cellWidth:24},2:{cellWidth:40},3:{cellWidth:18},4:{cellWidth:110},5:{cellWidth:40},6:{cellWidth:37}}}),r.save(`NPD-APP-${e}-formulas.pdf`)}async function Ae(e,a,i){const t=await U(()=>import("./xlsx.min-Dg4uwS82.js").then(y=>y.x),__vite__mapDeps([5,2,3])),r=t.default||t,s=r.utils.book_new(),p=[["Parameter","Value"],...J(e,S())];r.utils.book_append_sheet(s,r.utils.aoa_to_sheet(p),"Fixed numbers");const g=[i.map(y=>y.label),...a.map(y=>i.map(c=>String(y[c.key]??"")))],h=r.utils.aoa_to_sheet(g);h["!cols"]=i.map(y=>({wch:/formula|if|rule/i.test(y.label)?60:20})),r.utils.book_append_sheet(s,h,`${e} parameters`),r.writeFile(s,`NPD_APP_Parameters_${e}_${new Date().toISOString().slice(0,10)}.xlsx`)}const Te=e=>e.formula?"Auto":e.suggest?"Starting value (editable)":e.type==="enum"?"Dropdown":e.type==="custom"?"Child lines":e.initial?"Typed (starting value)":"Typed";function Xe(){const[e,a]=k.useState("NPD"),{user:i}=oe(),t=i?.role==="Admin",r=le(),[s,p]=k.useState(!1),[g,h]=k.useState(""),y=k.useMemo(()=>{const b=e==="NPD"?_({companies:[],npdItems:[],colours:[]}):M({kind:e,npdItems:[],rows:[],categories:[]}),l=new Map;return X(e,new Map(b.map(m=>[m.key,m.label]))).forEach((m,f)=>l.set(f,{formula:m.formula||m.start,showIf:m.showIf,required:m.required==="Yes"?"":m.required})),l},[e,r]),c=k.useMemo(()=>{const b=e==="NPD"?_({companies:[],npdItems:[],colours:[]}):M({kind:e,npdItems:[],rows:[],categories:[]}),l=new Map(b.map(u=>[u.key,u.label])),m=X(e,l),f=S().formulas||{},w=e==="NPD"?Se:Ie(e),N=Ne[e],E=new Set,R=(u,C)=>{const I=[ke[u],C,u].filter(Boolean).map(O=>W(O));return N.find(O=>!E.has(O[0])&&I.includes(W(O[0])))},L=b.map((u,C)=>{const I=w[u.key]||{},O=I.required||(typeof u.required=="function"?"Sometimes":u.required?"Yes":""),F=R(u.key,u.label);return F&&E.add(F[0]),{id:`${e}-${u.key}`,no:C+1,section:u.section||"",field:u.label,type:Te(u),rule:I.rule||(u.type==="enum"&&Array.isArray(u.options)&&u.options.length?`Pick from list (${u.options.join(", ")})`:""),required:O,shown:I.shown||(u.showIf?"Sometimes":"Always"),change:I.change||"",match:F?I.change?"Changed by owner":"Same":"Only in NPD APP",appFormula:f[`${e}.${u.key}`]?.formula?`${f[`${e}.${u.key}`]?.formula}  (changed by Admin)`:m.get(u.key)?.formula||(m.get(u.key)?.start?`${m.get(u.key)?.start}  (starting value, editable)`:""),appShowIf:f[`${e}.${u.key}`]?.showIf?`${f[`${e}.${u.key}`]?.showIf}  (changed by Admin)`:m.get(u.key)?.showIf||"Always",appRequiredIf:f[`${e}.${u.key}`]?.required?`${f[`${e}.${u.key}`]?.required}  (changed by Admin)`:m.get(u.key)?.required||(u.required===!0?"Yes":"No"),...G(F)}});return N.filter(u=>!E.has(u[0])).map((u,C)=>({id:`${e}-as-${u[0]}`,no:L.length+C+1,section:"AppSheet only",field:"",type:"",rule:"",required:"",shown:"",change:"",match:"Not in NPD APP form",appFormula:"",appShowIf:"",appRequiredIf:"",...G(u)})),L},[e,r]),d=[{key:"no",label:"#"},{key:"section",label:"Section"},{key:"field",label:"Field"},{key:"type",label:"Type"},{key:"appFormula",label:"Formula"},{key:"appShowIf",label:"Show If"},{key:"appRequiredIf",label:"Required If"},{key:"showInForm",label:"Show in Form",value:b=>(S().formulas||{})[`${e}.${String(b.id||"").slice(e.length+1)}`]?.hidden==="Yes"?"No":"Yes"},...t?[{key:"editField",label:"Edit",value:()=>"",render:b=>n.jsx("button",{type:"button",onClick:l=>{l.stopPropagation();const m=String(b.id||"").slice(e.length+1);m&&h(m)},className:"rounded border-2 border-orange-600 bg-white px-2 py-0.5 text-xs font-black text-orange-700",children:"Edit"})}]:[]];return n.jsxs("div",{className:"space-y-3",children:[n.jsx("div",{className:"flex flex-wrap gap-2",children:["NPD","PHP","PLATE"].map(b=>n.jsx("button",{type:"button",onClick:()=>a(b),className:`rounded-lg border-2 px-5 py-2 text-sm font-black ${e===b?"border-orange-600 bg-orange-600 text-white":"border-slate-400 bg-white text-black"}`,children:b},b))}),n.jsxs("div",{className:"rounded-xl border-2 border-slate-300 bg-white p-4",children:[n.jsxs("div",{className:"mb-2 flex flex-wrap items-center justify-between gap-2 border-b-2 border-orange-500 pb-1",children:[n.jsxs("h4",{className:"text-base font-black uppercase text-black",children:[e," – fixed numbers"]}),n.jsxs("div",{className:"flex gap-2",children:[t&&!s&&n.jsx("button",{type:"button",onClick:()=>p(!0),className:"rounded border-2 border-orange-600 px-3 py-1 text-xs font-black text-orange-700",children:"Edit fixed numbers"}),n.jsx("button",{type:"button",onClick:()=>{Ae(e,c,d)},className:"rounded bg-emerald-700 px-3 py-1 text-xs font-black text-white",children:"Download Excel"}),n.jsx("button",{type:"button",onClick:()=>{xe(e,c)},className:"rounded bg-red-700 px-3 py-1 text-xs font-black text-white",children:"Download PDF (App formulas)"})]})]}),n.jsx("dl",{className:"grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-[220px_1fr]",children:J(e,S()).map(([b,l])=>n.jsxs(se.Fragment,{children:[n.jsx("dt",{className:"font-bold text-black",children:b}),n.jsx("dd",{className:"text-black",children:l})]},b))})]}),s&&t&&n.jsx(Ce,{onClose:()=>p(!1)}),g&&t&&n.jsx(Oe,{tab:e,initialKey:g,exactByKey:y,onClose:()=>h("")},`${e}-${g}`),n.jsx(ie,{title:`NPD APP – Parameters (${e})`,rows:c,columns:d,detailColumns:d,searchPlaceholder:"Search field or formula…",titleOf:b=>`${b.field}`,onRowDoubleClick:t?b=>{const l=String(b.id||"").startsWith(`${e}-as-`)?"":String(b.id||"").slice(e.length+1);l&&h(l)}:void 0},e)]})}export{Xe as NpdAppParameters,Xe as default,V as plainFormula};
