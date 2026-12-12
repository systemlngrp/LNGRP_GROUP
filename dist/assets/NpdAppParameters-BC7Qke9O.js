const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/xlsx.min-BsJpr19_.js","assets/index-Bv3-ngJD.js","assets/index-B7mu7rZk.css"])))=>i.map(i=>d[i]);
import{r as g,u as K,j as a,R as z,_ as V,a as X}from"./index-Bv3-ngJD.js";import{g as S,u as Z,n as v,p as H,N as Q,T as J,B as W,a as ee,b as B,D as te,c as ne,d as re}from"./NpdApp-DLIoKB5l.js";import"./Select-DmFiQtcW.js";import"./react-select.esm-B4MJVBG4.js";import"./defineProperty-BAgxAJIZ.js";import"./slicedToArray-Dby63wcm.js";import"./funnel-svEE-W4N.js";import"./useNpdItems-CI4XMpp3.js";import"./internalUps-CemyOhuO.js";import"./npdCardConfig-DUXxLuHC.js";import"./sheetMasterConfigs-DRMUZbtk.js";import"./specialPermissions-BGXAeo4H.js";const oe=`import React, { useMemo, useState } from "react";
import { DEFAULT_NPD_PARAMS, applyFormulaOverrides, getNpdParams, useNpdParams } from "../lib/npdParams";
import { NpdAppForm, type NpdField } from "../components/NpdAppForm";
import { NpdAppLinkedList, NpdAppList, type NpdAppColumn } from "../components/NpdAppList";
import { useData } from "../hooks/useData";
import { useNpdItemsWithoutStockState } from "../hooks/useNpdItems";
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
const STOCK_KEYS = new Set(["opening", "receipt", "production", "invoiced", "balance", "tallyStock", "tallyTimestamp", "stockValue", "output", "loadedQty", "openingQty", "hostingerSync", "syncInItemMaster", "planQty"]);

function useNpdAppData() {
  const { items: npdItems, loading: npdLoading } = useNpdItemsWithoutStockState();
  const [phpItems, , phpLoading] = useData<any>("php_item_master", []);
  const [plateItems, , plateLoading] = useData<any>("plate_item_master", []);
  return { npdItems: npdItems as any[], phpItems, plateItems, loading: Boolean(npdLoading || phpLoading || plateLoading) };
}

const childrenOf = (npd: any, rows: any[]) => rows.filter((row) => (s(row.npdId) && s(row.npdId) === s(npd.id)) || (s(npd.erp) && s(row.masterItemNameErpCode) === s(npd.erp)));
const parentOf = (row: any, npdItems: any[]) => npdItems.find((npd) => (s(row.npdId) && s(row.npdId) === s(npd.id)) || (s(row.masterItemNameErpCode) && s(row.masterItemNameErpCode) === s(npd.erp)));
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
    { key: "gstNo", label: "GST NO" },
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

export function npdFields(args: { companies: Company[]; npdItems: any[]; colours: string[]; links?: NpdPartLinks }): NpdField[] {
  const { companies, npdItems, colours } = args;
  const companyOptions = companies.map((company) => s(company.name)).filter(Boolean).sort();
  const company = (row: any) => companies.find((entry) => norm(entry.name) === norm(row.customerName));
  const boxType = (row: any) => up(row.boxType);
  const sec = (section: string, list: NpdField[]) => list.map((field) => ({ ...field, section }));
  const req = true;
  const notRoll = (row: any) => boxType(row) !== "2 PLY ROLL";
  return applyFormulaOverrides("NPD", [
    ...sec("Item", [
      { key: "boxType", label: "Box Type", type: "enum", options: BOX_TYPES, required: req },
      { key: "customerName", label: "Company Name", type: "enum", options: companyOptions, required: req },
      { key: "contactPerson", label: "Contact Person", formula: (row) => s(company(row)?.contactPerson) },
      { key: "contactNumber", label: "Contact Number", formula: (row) => s(company(row)?.contactNumber) },
      { key: "email", label: "Email", formula: (row) => s(company(row)?.email) },
      {
        key: "itemName", label: "Item Name", required: req,
        validIf: (row) => {
          const name = s(row.itemName).toLowerCase();
          if (!name) return "";
          const clash = npdItems.find((item) => s(item.itemName || item.name).toLowerCase() === name && s(item.erp) !== s(row.erp) && s(item.id) !== s(row.id));
          return clash ? \`Item Name already exists under ERP \${s(clash.erp)}.\` : "";
        },
      },
      {
        key: "erp", label: "ERP", required: req,
        // AppSheet: highest ERP + 1 (from 94960027). Only 8-digit ERPs count, so a mistyped long code does not jump the series.
        initial: () => {
          const max = Math.max(94960026, ...npdItems.map((item) => n(item.erp)).filter((value) => value > 0 && value < 100000000));
          return String(max + 1);
        },
      },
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
      // Owner, 10-Dec-2026: Flap Size is a whole number, rounded down (130.5 -> 130).
      { key: "flapSize", label: "Flap Size", formula: (row) => (boxType(row) === "DIE CUT" ? 0 : Number(row.ply) === 5 ? n(row.breadthOd) / 2 + 1 : Number(row.ply) === 3 ? n(row.breadthOd) / 2 : "") }, // Owner 11-Dec-2026: exact (.5 allowed) — matches the sheet most (686/869)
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
      { key: "plainBox", label: "Non Printed Box", type: "enum", options: ["Non Printed"], showIf: (row) => !has(row.printingColour1) && !has(row.printingColour2) },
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
        formula: (row) => (boxType(row) === "RSC" ? 2 * n(row.flapSize) + P().singleBoxAdd + n(row.heightOd)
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
        formula: (row) => (boxType(row) === "DIE CUT" ? "" : boxType(row) === "ONE SIDE FLAP" ? (n(row.lengthId) + 10) * n(row.ups) + 16
          : !n(row.breadthId) ? n(row.lengthId)
          : n(row.noOfParts) === 1 ? (n(row.lengthId) + n(row.breadthId)) * 2 + n(row.idToOd2) + P().trimAdd
          : n(row.noOfParts) === 2 ? n(row.lengthId) + n(row.breadthId) + n(row.idToOd2) + P().trimAdd : ""),
      },
      {
        key: "cuttingSize", label: "Cutting Size",
        formula: (row) => (!has(row.erp) ? "" : boxType(row) === "NON - CONVENTIONAL" ? 2 * n(row.flapSize) + n(row.heightOd) + 20
          : ["RSC", "DIE CUT", "ONE SIDE FLAP"].includes(boxType(row)) ? (n(row.lengthOd) + n(row.breadthOd)) * 2 + P().rapcAdd : ""),
      },
      { key: "reelSize", label: "Reel Size", formula: (row) => (boxType(row) !== "DIE CUT" && n(row.ups) ? (2 * n(row.flapSize) + n(row.heightOd)) * n(row.ups) + P().reelAdd : "") },
    ]),
  ]);
}

// AppSheet slice "Incomplete Item" (owner, 10-Dec-2026): AND(ISBLANK([BOX TYPE]), ISBLANK([RAPC])).
export const isIncompleteNpd = (row: any) => !s(row.boxType) && (!s(row.rapc) || Number(row.rapc) === 0);

export function NpdAppNpdItems({ incomplete = false }: { incomplete?: boolean } = {}) {
  const { npdItems, phpItems, plateItems, loading } = useNpdAppData();
  const [companies] = useData<Company>("companies", []);
  const [form, setFormState] = useState<{ record: any | null } | null>(null);
  // Child line items (owner, 9-Dec-2026): PHP / Plate items added inside the open NPD form; any number
  // of each. In trial mode they live only in the open form; at switch-over they save with the NPD.
  const [drafts, setDrafts] = useState<Array<{ draftKey: string; kind: "PHP" | "PLATE"; row: any }>>([]);
  const setForm = (next: { record: any | null } | null) => { setDrafts([]); setFormState(next); };
  // Printing colours come from the Printing Colour Master (NPD APP), plus any colour already used on an item.
  const [colourMaster] = useData<any>("printing_color_masters", []);
  const colours = useMemo(() => [...new Set([...colourMaster.map((row: any) => s(row.name)), ...npdItems.flatMap((item) => [s(item.printingColour1), s(item.printingColour2)])].filter(Boolean))].sort(), [colourMaster, npdItems]);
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
  const paramsVersion = useNpdParams();
  const fields = useMemo(() => npdFields({ companies, npdItems, colours, links }), [companies, npdItems, colours, links, paramsVersion]);
  const partCategories = useMemo(() => [...new Set([...phpItems, ...plateItems].map((row: any) => s(row.category)).filter(Boolean))].sort(), [phpItems, plateItems]);
  const partFormFields = useMemo(() => (partForm ? partFields({ kind: partForm.kind, npdItems, rows: partForm.kind === "PHP" ? allPhp : allPlate, categories: partCategories }) : []), [partForm, npdItems, allPhp, allPlate, partCategories, paramsVersion]);
  const columns: NpdAppColumn<any>[] = [
    { key: "erp", label: "ERP" },
    { key: "itemName", label: "Item Name", value: (row) => row.itemName || row.name },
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
  const tableColumns = useMemo<NpdAppColumn<any>[]>(() => [...columns, ...detail.filter((column) => !columns.some((shown) => shown.key === column.key))], [detail]);
  const sorted = useMemo(() => [...npdItems].filter((row) => !incomplete || isIncompleteNpd(row)).sort((a, b) => Number(s(b.erp)) - Number(s(a.erp))), [npdItems, incomplete]);
  return (
    <>
    {form && <NpdAppForm title="NPD Item" fields={fields} record={form.record} onClose={() => setForm(null)} />}
    {partForm && <NpdAppForm key={\`\${partForm.kind}-\${s(partForm.record?.id) || "new"}\`} title={partForm.kind === "PHP" ? "PHP Item" : "Plate Item"} fields={partFormFields} record={partForm.record} prefill={partForm.prefill} onClose={() => setPartForm(null)} onAccept={s(partForm.record?.id) ? undefined : acceptPart} acceptLabel={partForm.record?.draftKey ? "Update line" : "Add to NPD"} />}
    <NpdAppList
      onAdd={incomplete ? undefined : () => setForm({ record: null })}
      onEdit={(row) => setForm({ record: { ...row, itemName: row.itemName || row.name } })}
      title={incomplete ? "NPD APP – Incomplete Items" : "NPD APP – NPD Item"}
      subtitle={undefined}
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
      { key: "noOfPly", label: "No. of Ply", formula: plyOf },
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
  const categories = useMemo(() => [...new Set([...phpItems, ...plateItems].map((row) => s(row.category)).filter(Boolean))].sort(), [phpItems, plateItems]);
  const paramsVersion = useNpdParams();
  const fields = useMemo(() => partFields({ kind, npdItems, rows, categories }), [kind, npdItems, rows, categories, paramsVersion]);
  const columns: NpdAppColumn<any>[] = [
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
  const tableColumns = useMemo<NpdAppColumn<any>[]>(() => [...columns, ...detail.filter((column) => !columns.some((shown) => shown.key === column.key))], [detail]);
  const sorted = useMemo(() => [...rows].sort((a, b) => Number(s(b.erpItemCode)) - Number(s(a.erpItemCode))), [rows]);
  return (
    <>
    {form && <NpdAppForm title={kind === "PHP" ? "PHP Item" : "Plate Item"} fields={fields} record={form.record} onClose={() => setForm(null)} />}
    <NpdAppList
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
    />
    </>
  );
}

export const NpdAppPhpItems = () => <PartItems kind="PHP" />;
export const NpdAppPlateItems = () => <PartItems kind="PLATE" />;


// Item Pending Approval (owner, 10-Dec-2026): every PHP and Plate item with no Approval Timestamp.
// Approve / Reject (with reason) for Admin and users given the permission. Trial mode: decisions stay
// on this screen only; nothing is saved until switch-over from AppSheet.
export function NpdAppPendingApproval() {
  const { npdItems, phpItems, plateItems, loading } = useNpdAppData();
  const { user } = useAuth();
  const canApprove = user?.role === "Admin" || hasSpecialPermission(user as any, PERMISSION_APPROVE_PHP_PLATE);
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
  const rows = pending.filter((row) => !decided[keyOf(row)]);
  const decide = (keys: string[], action: "Approved" | "Rejected", why?: string) => {
    setDecided((prev) => { const next = { ...prev }; keys.forEach((key) => { next[key] = { action, reason: why }; }); return next; });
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
    ...(canApprove ? [{ key: "__actions", label: "Approve / Reject", render: (row: any) => (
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
          Trial mode – Approve / Reject work on this screen only; nothing is saved until switch-over from AppSheet.
          {doneCount ? <button type="button" onClick={() => setDecided({})} className="ml-auto rounded border border-black bg-white px-2 py-0.5 text-xs font-bold">Undo all ({doneCount})</button> : null}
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
      <NpdAppList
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
`;function ae(e,r){let d=0,t="";for(let l=r;l<e.length;l++){const n=e[l];if(t){if(n==="\\"){l++;continue}n===t&&(t="");continue}if(n==='"'||n==="'"||n==="`"){t=n;continue}if(n==="("||n==="["||n==="{")d++;else if(n===")"||n==="]"||n==="}"){if(d===0)return e.slice(r,l).trim();d--}else if(n===","&&d===0)return e.slice(r,l).trim()}return e.slice(r).trim()}function le(e){const r=new Map,d=/\{\s*key:\s*"([A-Za-z0-9_]+)"/g;let t;for(;t=d.exec(e);){const l=t.index;let n=0,c="",f=l;for(let h=l;h<e.length;h++){const u=e[h];if(c){if(u==="\\"){h++;continue}u===c&&(c="");continue}if(u==='"'||u==="'"||u==="`"){c=u;continue}if(u==="{")n++;else if(u==="}"&&(n--,n===0)){f=h+1;break}}r.has(t[1])||r.set(t[1],e.slice(l,f))}return r}const se=[[/\bboxType\(row\)/g,"[BOX TYPE]"],[/\bcat\(row\)/g,"[CATEGORY]"],[/\bplyOf\(row\)/g,"[Ply]"],[/\bplyAdd\(row\)/g,"SWITCH([No. of Ply], 3, 1, 5, 3, 0)"],[/\bside\(row\)/g,'IF([CATEGORY] = "H PLATE", [Breadth], [Height])'],[/\bboardGsm\(row\)/g,"ROUND([L1] + [F1] * [Take Up] + [L2] + [F2] * [Take Up] + [L3], 2)"],[/\bupsFor\(row,\s*(\d+),\s*(\d+)\)/g,'IF(ISBLANK([Length]), "", MAX($2, MIN(5, IF([Length] = 0, FLOOR($1 / IF([CATEGORY] = "H PLATE", [Breadth], [Height])), FLOOR(($1 - 16) / ([Length] + IF([CATEGORY] = "H PLATE", [Breadth], [Height]) + [Take Up] + SWITCH([No. of Ply], 3, 1, 5, 3, 0)))))))']];function U(e,r){let d=0,t="";for(let l=0;l<e.length;l++){const n=e[l];if(t){if(n==="\\"){l++;continue}n===t&&(t="");continue}if(n==='"'){t=n;continue}if("([{".includes(n))d++;else if(")]}".includes(n))d--;else if(d===0&&r(n,l))return}}function ie(e){if(!e.startsWith("(")||!e.endsWith(")"))return!1;let r=0,d="";for(let t=0;t<e.length;t++){const l=e[t];if(d){l===d&&(d="");continue}if(l==='"'){d=l;continue}if(l==="(")r++;else if(l===")"&&(r--,r===0&&t<e.length-1))return!1}return!0}function C(e){let r=e.trim();for(;ie(r);)r=r.slice(1,-1).trim();let d=-1;if(U(r,(i,P)=>{if(i==="?")return d=P,!0}),d<0){let i="",P=0,N=-1,s="";for(let m=0;m<r.length;m++){const b=r[m];if(s){i+=P?"":b,b===s&&(s="");continue}if(b==='"'){s=b,P||(i+=b);continue}if(b==="("){P===0&&(N=m),P++;continue}if(b===")"){P--,P===0&&(i+=`(${C(r.slice(N+1,m))})`);continue}P||(i+=b)}return i}const t=r.slice(0,d).trim(),l=r.slice(d+1);let n=0,c=-1;if(U(l,(i,P)=>{if(i==="?")n++;else if(i===":"){if(n===0)return c=P,!0;n--}}),c<0)return r;const f=C(l.slice(0,c)),h=l.slice(c+1).trim();if(t==="TRUE")return f;if(t==="FALSE")return C(h);const u=C(h);return u.startsWith("IFS(")?`IFS(${C(t)}, ${f}, ${u.slice(4,-1)})`:u.startsWith("IF(")&&!h.startsWith("(")?`IFS(${C(t)}, ${f}, ${u.slice(3,-1).replace(/,([^,]*)$/,", TRUE,$1")})`:`IF(${C(t)}, ${f}, ${u})`}function pe(e,r,d=""){let t=e.replace(/\s+/g," ").trim();if(t=t.replace(/^\(row(?::\s*[A-Za-z]+)?\)\s*=>\s*/,"").replace(/^\(\s*([\s\S]*)\s*\)$/,"$1"),t==="boardGsm"&&(t="boardGsm(row)"),t==="notRoll")return'[BOX TYPE] <> "2 PLY ROLL"';t=t.replace(/(?:P\(\)|getNpdParams\(\))\.takeUp\[[^\]]*\]\s*\?\?\s*""/g,"TAKE_UP([Flute Type])"),t=t.replace(/(?:P\(\)|getNpdParams\(\))\.(\w+)/g,(n,c)=>String(S()[c]??c)),se.forEach(([n,c])=>{t=t.replace(n,c)}),d&&(t=t.replace(/\bkind === "([A-Z]+)"/g,(n,c)=>c===d?"TRUE":"FALSE"));const l=n=>`[${r.get(n)||n}]`;return t=t.replace(/\b(?:n|s|up|Number|String)\(row\.([A-Za-z0-9_]+)\)/g,(n,c)=>l(c)).replace(/\brow\.([A-Za-z0-9_]+)/g,(n,c)=>l(c)).replace(/\bMath\.floor\(/g,"FLOOR(").replace(/\bMath\.round\(/g,"ROUND(").replace(/\bMath\.ceil\(/g,"CEILING(").replace(/\bMath\.max\(/g,"MAX(").replace(/\bMath\.min\(/g,"MIN(").replace(/!has\(\s*(\[[^\]]+\])\s*\)/g,"ISBLANK($1)").replace(/\bhas\(\s*(\[[^\]]+\])\s*\)/g,"ISNOTBLANK($1)").replace(/!(\[[^\]]*\])\.includes\(([^()]*?)\)/g,"NOT(IN($2, {$1}))").replace(/(\[[^\]]*"[^\]]*\])\.includes\(([^()]*?)\)/g,"IN($2, {$1})").replace(/!==/g,"<>").replace(/===/g,"=").replace(/&&/g," AND ").replace(/\|\|/g," OR ").replace(/\{\[([^\]]*)\]\}/g,"{$1}").replace(/\s+/g," ").trim(),C(t).replace(/\s+/g," ").trim()}function de(e,r,d,t=""){const l=e.indexOf(`export function ${r}`);if(l<0)return new Map;const n=e.indexOf(`
export function `,l+10),c=e.slice(l,n>0?n:void 0),f=new Map;return le(c).forEach((h,u)=>{const i={},P=/\.\.\.\(kind === "([A-Z]+)" \? \{([^}]*)\} : \{([^}]*)\}\)/.exec(h),N=P&&t?h.replace(P[0],P[1]===t?P[2]:P[3]):h,s=m=>{const b=new RegExp(`\\b${m}:\\s*`).exec(N);if(!b)return;const y=ae(N,b.index+b[0].length);return y==="req"?"Yes":!y||y==="true"||y==="false"?y==="true"?"Yes":void 0:pe(y,d,t)};i.formula=s("formula"),i.start=s("suggest"),i.showIf=s("showIf"),i.required=s("required"),f.set(u,i)}),f}const me="11-Dec-2026",ue={NPD:[["9001","Text","","","","","",""],["9002","Text","","","","","",""],["9003","Text","","","","","",""],["9004","Text","","","","","",""],["_RowNumber","Number","","n","n","","",""],["NPD ID","Text","","","","Y","UNIQUEID()",""],["Timestamp","DateTime","","","","","NOW()",""],["Date","Date","","","","Y","TODAY()",""],["BOX TYPE","Enum","","","","Y","",""],["Company Id","Ref","","","","Y","","Company Name"],["Customer Name","Text","[Company Id].[Company]","","","Y","",""],["Contact Person","Text","[Company Id].[Contact Person]","","","Y","",""],["Contact Number","Number","[Company Id].[Contact Number]","","","Y","",""],["Email","Email","[Company Id].[Email]","","","Y","",""],["Item Name","Text","","","","Y","",""],["ERP","Number","","","n","Y","IF( ISBLANK(MAX(NPD[ERP])), 94960027, MAX( LIST( MAX(NPD[ERP]), 94960026 ) ) + 1)",""],["Rate","Text","","","","","",""],["Flute Type","Enum","","","","Y","",""],["Ply","Number",'IFS( IN([Flute Type], {"A","B","C","E"}), 3, IN([Flute Type], {"B+C","B+E"}), 5)',"","","Y","",""],["No Of Parts","Number","","","","Y","",""],["No Of Ups","Number","","","","","",""],["Id to Od 2","Number",'IF( [PLY] = 3, 40, IF( [PLY] = 5, 50, "" ))',"","","","",""],["Length (ID)","Number","","","",'[BOX TYPE] <> "2 PLY ROLL"',"",'IF( IN([BOX TYPE], {"DIE CUT", "NON - CONVENTIONAL"}), "Open Length", "Length (ID)")'],["Breadth (ID)","Number","","","",'[BOX TYPE] <> "2 PLY ROLL"',"",'IF( IN([BOX TYPE], {"DIE CUT", "NON - CONVENTIONAL"}), "Open Breadth", "Breadth (ID)")'],["Height (ID)","Number","",'[BOX TYPE]<>"DIE CUT"',"",'[BOX TYPE] <> "2 PLY ROLL"',"",""],["Length (OD)","Number",'SWITCH( [Ply], "3", [Length (ID)] + 3, "5", [Length (ID)] + 5, [Length (ID)] )',"","","Y","",""],["Breadth (OD)","Number",'SWITCH( [Ply], "3", [Breadth (ID)] + 3, "5", [Breadth (ID)] + 5, [Breadth (ID)] )',"","","Y","",""],["Height (OD)","Number",'SWITCH( [Ply], "3", [Height (ID)] + 3, "5", [Height (ID)] + 5, [Height (ID)] )',"","","Y","",""],["PS-L1","Number","","","","Y","",""],["PS L1-BF","Number","","","","Y","",""],["PS F1","Number","","","","Y","",""],["PS F1-BF","Number","","","","Y","",""],["PS L2","Number","","","","Y","",""],["PS L2-BF","Number","","","","Y","",""],["PS F2","Number","","","","Y","",""],["PS F2-BF","Number","","","","Y","",""],["PS L3","Number","","","","Y","",""],["PS L3-BF","Number","","","","Y","",""],["Material Weight inside in One Box","Decimal","","","","Y","",""],["Stack Height","Number","","","","Y","",""],["Safety Factor","Decimal","","","","","",""],["CS (Kg) Std","Decimal","","","","Y","",""],["CS (Kg) Target","Decimal","","","","Y","",""],["BS (kg/cm2) Std","Decimal","","","","Y","",""],["BS (kg/cm2) Calculated","Decimal","","","","","( IF(ISNOTBLANK([PS-L1]), [PS-L1] * [PS L1-BF] / 1000, 0) + IF(ISNOTBLANK([PS F1]), [PS F1] * [PS F1-BF] / 2000, 0) + IF(ISNOTBLANK([PS F2]), [PS F2] * [PS F2-BF] / 2000, 0) + IF(ISNOTBLANK([PS L2]), [PS L2] * [PS L2-BF] / 1000, 0) + IF(ISNOTBLANK([PS L3]), [PS L3] * [PS L3-BF] / 1000, 0))",""],["Take up Factor","Decimal",'IFS( [Flute Type] = "A", 1.5, [Flute Type] = "B", 1.35, [Flute Type] = "C", 1.42, [Flute Type] = "E", 1.26, [Flute Type] = "B+C", 1.33, [Flute Type] = "B+E", 1.3, [Flute Type] = "B+B",1.38, TRUE, "")',"","","","",""],["UPS","Number","","","","","FLOOR(2230 / [Rapc for single box])",""],["RAPC","Number",'IF( ISBLANK([ERP]), "", IF( [Box Type] = "2 PLY ROLL", [MANUAL RAPC], IF( [Box Type] = "NON - CONVENTIONAL", ((([Length (OD)] + [Breadth (OD)]) * 2) + 50) * [UPS] + 16, IF( [Box Type] = "ONE SIDE FLAP", ([Flap Size] + [Height (OD)]) * [UPS] + 16, IF( IN([Box Type], {"RSC", "Die Cut"}), (([Length (OD)] + [Breadth (OD)]) * 2) + 40, "" ) ) ) ))',"","","","",""],["Cutting with Trimming","Number",'IF( IN(UPPER([Box Type]), {"ONE SIDE FLAP", "DIE CUT"}), (([Length (ID)] + 10) * [UPS]) + 16, IF( OR([Breadth (ID)] = 0, ISBLANK([Breadth (ID)])), [Length (ID)], SWITCH( [No Of Parts], 1, (([Length (ID)] + [Breadth (ID)]) * 2) + [ID to OD 2]+40, 2, ([Length (ID)] + [Breadth (ID)]) + [ID to OD 2]+40, "" ) ))',"","","","",""],["Standard Weight(gms)","Number","","","","Y","",""],["Calculated Weight per Box","Number",'IF( [Box Type] = "RSC", ( (2 * ([Length (OD)] + [Breadth (OD)] + 40)) * ((2 * [Flap Size]) + [Height (OD)] + 16) * [Calculated B GSM] ) / 1000000, IF( AND( [Box Type] = "Die Cut", NUMBER([No Of Die Cut Ups(No Of Boxes In One Die Sheet)]) > 0 ), ( [Length (OD)] * [Breadth (OD)] * [Calculated B GSM] ) / (1000000 * NUMBER([No Of Die Cut Ups(No Of Boxes In One Die Sheet)])), 0 ))',"","","","","Calculated Sheet Weight For One Box"],["Standard B GSM","Number","","","","Y","",""],["Calculated B GSM","Number",'IF( ISNOTBLANK([ERP]), [PS-L1] + ([PS F1] * [Take Up Factor]) + [PS L2] + ([PS F2] * [Take Up Factor]) + [PS L3], "")',"","","","",""],["Stitching/Gluing","Enum","","","","Y","",""],["RSL1","Number","","","","Y","",""],["RSL1-BF","Number","","","","Y","",""],["RSF2","Number","","","","Y","",""],["RSF2-BF","Number","","","","Y","",""],["RSL3","Number","","","","Y","",""],["RSL3-BF","Number","","","","Y","",""],["RSF4","Number","","","","Y","",""],["RSF4-BF","Number","","","","Y","",""],["RSL5","Number","","","","Y","",""],["RSF5-BF","Number","","","","Y","",""],["Flap Size","Decimal",'IFS( [Box Type] = "Die Cut", 0, [Ply] = 5, ([Breadth (OD)] / 2) + 1, [Ply] = 3, ([Breadth (OD)] / 2), TRUE, "")',"","","Y","",""],["Color Id 1","Ref","","","","","","Printing Color 1"],["Printing Colour 1","Text","[Color Id 1].[Color Name]","","","","",""],["Color Id 2","Ref","","","","","","Prinitng Color 2"],["Printing Colour 2","Text","[Color Id 2].[Color Name]","","","","",""],["PLAIN BOX","Enum","","AND(ISBLANK([Color Id 1]), ISBLANK([Color Id 2]))","","","","Non Printed Box"],["Whether Plate Applicable","Enum","","","","Y","",""],["Whether PHP Applicable","Enum","","","","Y","",""],["Dimensions Approved","Enum","","","","Y","",""],["Artwork Approved","Enum","","","","Y","",""],["Artwork Upload","Url","","","","","",""],["URL","Url","","","","","",""],["PO Date","Date","","","","Y","",""],["PO Number","Text","","","","Y","",""],["Supplier","Enum","","","","Y","",""],["Printing Block Item Name","Text",'CONCATENATE([Item Name], " Printing Block")',"","","Y","",""],["Block Size (Sq Inch)","Decimal","","","","Y","",""],["Approved Rate of Supplier","Decimal","","","","Y","",""],["PO PDF","File","","","","Y","",""],["Chargeable to Customer","Enum","","","","Y","",""],["Amount","Number","","","","Y","",""],["PO PDF Approval","Enum","","","","Y","",""],["Email Sent to Supplier","Enum","","","","Y","",""],["Email Timestamp","DateTime","","","","Y","",""],["Invoice No.","Number","","","","Y","",""],["Invoice Date","Date","","","","Y","",""],["Invoice Amount","Number","","","","Y","",""],["GE No.","Enum","","","","Y","",""],["MRR No.","Number",'LOOKUP([_thisrow].[GE No.],"MRR FORM","G. E. No.","MRR Number")',"","","Y","",""],["Date of Receipt","Text",'LOOKUP([_thisrow].[GE No.],"MRR FORM","G. E. No.","Dt. of Receipt")',"","","Y","",""],["Supplier Invoice No.(MRR)","Text",'LOOKUP([_thisrow].[GE No.],"MRR FORM","G. E. No.","Sup Doc No.")',"","","Y","",""],["Item Value (MRR)","Number",'LOOKUP([_thisrow].[GE No.],"MRR FORM","G. E. No.","MRR BASIC VALUE")',"","","Y","",""],["Invoice Value (MRR)","Number",'LOOKUP([_thisrow].[GE No.],"MRR FORM","G. E. No.","INVOICE BASIC VALUE")',"","","Y","",""],["Approval Status","Enum","","","","Y","",""],["Debit Note No.","Text","","","","Y","",""],["Debit Note Date","Date","","","","Y","",""],["Debit Note Amount","Number","","","","Y","",""],["Customer PO No.","Number","","","","Y","",""],["Customer PO Date","Date","","","","Y","",""],["Order Quantity","Number","","","","Y","",""],["Order Rate","Decimal","","","","Y","",""],["Customer PO Amount","Number","","","","Y","",""],["No. of Boxes per Sheet in case of Die Cut Box","Number","",'[BOX TYPE]="DIE CUT"',"","","",""],["Reel Size","Number","((2*[Flap Size]+[Height (OD)])*[UPS])+16","","","","",""],["Cutting Size","Number",'IF( ISBLANK([ERP]), "", IF( [Box Type] = "NON - CONVENTIONAL", (2 * [Flap Size]) + [Height (OD)] + 20, IF( IN([Box Type], {"RSC", "Die Cut","ONE SIDE FLAP"}), (([Length (OD)] + [Breadth (OD)]) * 2) + 40, "" ) ))',"","","","",""],["Rapc for single box","Number",'IF( IN([Box Type], {"RSC", "Die Cut"}), (2 * [Flap Size]) + 16 + [Height (OD)], IF( [Box Type] = "ONE SIDE FLAP", ([Flap Size] + [Height (OD)] + 16), IF( [Box Type] = "NON - CONVENTIONAL", (2 * ([Length (OD)] + [Breadth (OD)])) + 50 + 16, "" ) ))',"","","","",""],["No Of Die Cut Ups(No Of Boxes In One Die Sheet)","Number","","","","","",""],["SYNC IN ITEM MASTER","Text","","","","","",""],["PLATE/PHP WEIGHT","Number","","","n","","",""],["HOSTINGER SYNC","Text","","","","","",""],["Weight and Pack Details","Text","","","","","",""],["UOM","Enum","","","","Y","",""],["NPD Update Timestamp","ChangeTimestamp","","","","","",""],["MANUAL RAPC","Number","",'[BOX TYPE] = "2 PLY ROLL"',"",'[BOX TYPE] = "2 PLY ROLL"',"",""],["Status","Enum","","","","Y",'"Active"',""],["Related PLATE ITEM MASTERs","List",'REF_ROWS("PLATE ITEM MASTER", "NPD_ID")',"","n",'[Whether Plate Applicable] ="Yes"',"","Add Plate Items"],["Related PHP ITEM MASTERs","List",'REF_ROWS("PHP ITEM MASTER", "NPD_ID")',"","n",'[Whether PHP Applicable] ="Yes"',"","Add PHP Item"]],PHP:[["9001","Text","","","","","",""],["9002","Text","","","","","",""],["9003","Text","","","","","",""],["9004","Text","","","","","",""],["_RowNumber","Number","","n","n","","",""],["Timestamp","DateTime","","","","Y","NOW()",""],["phpid","Text","","","","","uniqueid()",""],["NPD_ID","Ref","","","","","",""],["ERP Item Code","Number","","","","Y","IF( ISBLANK(MAX(PHP ITEM MASTER[ERP Item Code])), 78000007, MAX( LIST( MAX(PHP ITEM MASTER[ERP Item Code]), 78000006 ) ) + 1)",""],["Master Item Name ERP Code","Number","[NPD_ID].[ERP]","","","","",""],["Item Name","Text","","","","Y",'CONCATENATE( [NPD_ID].[Item Name]& " - "& [Category])',""],["Company","Text","[NPD_ID].[Customer Name]","","","","",""],["Rate","Text","","","","","",""],["Length","Number","","","","Y","",""],["Breadth","Number","","","","Y","",""],["Height","Number","","","","Y","",""],["Creasor 1","Number","",'and([CATEGORY] = "C PLATE", [CATEGORY] ="U PLATE", [CATEGORY] = "Z PLATE")',"","","",""],["Creasor 2","Number","",'and([CATEGORY] = "C PLATE", [CATEGORY] ="U PLATE", [CATEGORY] = "Z PLATE")',"","","",""],["No. of Ply","Number",'IFS( IN([Flute Type], {"A","B","C","E"}), 3, IN([Flute Type], {"B+C","B+E"}), 5)',"","","Y","",""],["Number of Holes in PHP","Number","[Holes Oreintation (L )]* [Holes Oreintation (W)]",'[CATEGORY] = "PHP"',"","Y","",""],["Number of Sets/ Pcs per Box","Number","","","","Y","",""],["Flute Type","Enum","","","","","",""],["Take Up","Decimal",'SWITCH( [Flute Type], "A", 1.5, "B", 1.35, "C", 1.42, "E", 1.26, "B+C", 1.38, "B+E", 1.3, "")',"","","Y","",""],["L1","Number","","","","Y","",""],["L1 BF","Number","","","","Y","",""],["F1","Number","","","","Y","",""],["F1 BF","Number","","","","Y","",""],["L2","Number","","","","Y","",""],["L2 BF","Number","","","","Y","",""],["F2","Number","",'[No. of Ply] ="5"',"","Y","",""],["F2 BF","Number","",'[No. of Ply] ="5"',"","Y","",""],["L3","Number","",'[No. of Ply] ="5"',"","Y","",""],["L3 BF","Number","",'[No. of Ply] ="5"',"","Y","",""],["Board GSM (req) GM/m2","Decimal","","","","","[L1] + [F1] + [L2] + [F2] + ([F1] * [Take Up]) + ([F2] * [Take Up])",""],["Brusting Strength (Req) KG/cm2","Decimal","(([L1]*[L1 BF])/1000) + (([F1]*[F1 BF])/2000) + (([L2]*[L2 BF])/1000) + (([F2]*[F2 BF])/1000) + (([L3]*[L3 BF])/1000)","","","","",""],["Weight Per Pc/ Set (req)","Decimal","","","","","",""],["Calculated Weight Per PC/Set(req)","Decimal","([Length]*[Breadth]*[Board GSM (req) GM/m2])/ 1000000000","","","","",""],["Item Id","Text","","","","","",""],["CATEGORY","Enum","","","","Y","",""],["Holes Oreintation (L )","Number","","","","","",""],["Holes Oreintation (W)","Number","","","","","",""],["No. of Length Plates","Number","[Holes Oreintation (W)]-1","","","","",""],["No. of Width Plates","Number","[Holes Oreintation (L )]-1","","","","",""],["No. of Ups for RAPC","Number",'IF( ISBLANK([Length]), "", IF( [Length] = 0, MIN( LIST( 5, FLOOR(2100 / [Height]) ) ), MIN( LIST( 5, FLOOR( (2100 - 16) / ( [Length] + [Height] + [Take Up] + SWITCH([No. of Ply], 3, 1, 5, 3, 0) ) ) ) ) ))',"","","","",""],["RAPC","Number",'IF( ISNOTBLANK([No. of Ups for RAPC]), ([No. of Ups for RAPC] * [Height]) + 16, "")',"","","","",""],["No. of Ups for Cutting Length (Length piece)","Number",'IF( ISBLANK([Length]), "", MAX( LIST( 1, MIN( LIST( 5, IF( OR([Length]=0, ISBLANK([Length])), FLOOR(1200 / [Height]), FLOOR( (1200 - 16) / ( [Length] + [Height] + [Take Up] + SWITCH([No. of Ply],3,1,5,3,0) ) ) ) ) ) ) ))',"","","","",""],["Cutting Size (Length Piece)","Number","([No. of Ups for Cutting Length (Length piece)] * [Length]) + 10","","","","",""],["No. of Ups for Cutting Length (Width Piece)","Number",'IF( ISBLANK([Length]), "", MAX( LIST( 1, MIN( LIST( 5, IF( OR([Length]=0, ISBLANK([Length])), FLOOR(1200 / [Height]), FLOOR( (1200 - 16) / ( [Length] + [Height] + [Take Up] + SWITCH([No. of Ply],3,1,5,3,0) ) ) ) ) ) ) ))',"","","","",""],["Cutting Size (Width Piece)","Number","[No. of Ups for Cutting Length (Width Piece)] * [Height]","","","","",""],["Plan Qty","Number","","","","","",""],["Sheet Required to Produce (Length Piece)","Number","","","","","",""],["Sheet Required to Produce (Width Piece)","Number","","","","","",""],["Cutter Location","Decimal","IF(ISBLANK([FOC or non FOC]),0,(NUMBER([FOC or non FOC]) - 16) / 2)","","","","",""],["FOC or non FOC","Enum","","","","Y","",""],["If Non FOC then Rate","Number","",'[FOC or non FOC]="NON FOC"',"",'[FOC or non FOC]="NON FOC"',"",""],["Deviation","Number","","","","","",""],["Approval Timestamp","DateTime","","","","","",""],["Approval Email","Email","","","","","",""],["BOX TYPE","Text","[NPD_ID].[BOX TYPE]","","","","",""],["SYNC IN ITEM MASTER","Text","","","","","",""],["Total Weight (Grams","Decimal","","","n","Y","",""],["Calculated B GSM","Decimal","","","n","Y","",""],["Hostinger Sync","DateTime","","","","Y","NOW()",""]],PLATE:[["9001","Text","","","","","",""],["9002","Text","","","","","",""],["9003","Text","","","","","",""],["9004","Text","","","","","",""],["_RowNumber","Number","","n","n","","",""],["Timestamp","DateTime","","","","Y","NOW()",""],["plateid","Text","","","","","UNIQUEID()",""],["NPD_ID","Ref","","","","","",""],["ERP Item Code","Number","","","","","IF( ISBLANK(MAX(PLATE ITEM MASTER[ERP Item Code])), 77000014, MAX( LIST( MAX(PLATE ITEM MASTER[ERP Item Code]), 77000013 ) ) + 1)","ERP Code"],["Master Item Name ERP Code","Text","[NPD_ID].[ERP]","","","","",""],["Item Name","Text","","","","",'CONCATENATE( [NPD_ID].[Item Name]& " - "& [Category])',""],["Company","Text","[NPD_ID].[Customer Name]","","","","",""],["Rate","Text","","","","","",""],["Type of Plate","Text","","","","","",""],["Length","Number","","","","","",""],["Breadth","Number","",'[CATEGORY] ="H Plate"',"","","",""],["Height","Number","",'[CATEGORY] <>"H Plate"',"","","",""],["Creasor 1","Text","",'AND([CATEGORY] <> "H Plate", [CATEGORY] <> "V Plate")',"","","",""],["Creasor 2","Text","",'AND([CATEGORY] <> "H Plate", [CATEGORY] <> "V Plate")',"","","",""],["No. of Ply","Number",'IFS( IN([Flute Type], {"A","B","C","E"}), 3, IN([Flute Type], {"B+C","B+E"}), 5)',"","","","",""],["Number of Sets/ Pcs per Box","Number","","","","","",""],["Flute Type","Enum","","","","","",""],["Take Up","Number",'SWITCH( [Flute Type], "A", 1.5, "B", 1.35, "C", 1.42, "E", 1.26, "B+C", 1.38, "B+E", 1.3, "")',"","","","",""],["L1","Number","","","","","",""],["L1 BF","Number","","","","","",""],["F1","Number","","","","","",""],["F1 BF","Number","","","","","",""],["L2","Number","","","","","",""],["L2 BF","Number","","","","","",""],["F2","Number","","","","","",""],["F2 BF","Number","","","","","",""],["L3","Number","","","","","",""],["L3 BF","Number","","","","","",""],["Board GSM (req) GM/m2","Number","[L1] + [F1] + [L2] + [F2] + ([F1] * [Take Up]) + ([F2] * [Take Up])","","","","",""],["Brusting Strength (Req) KG/cm2","Number","(([L1]*[L1 BF])/1000) + (([F1]*[F1 BF])/2000) + (([L2]*[L2 BF])/1000) + (([F2]*[F2 BF])/1000) + (([L3]*[L3 BF])/1000)","","","","",""],["Weight Per Pc/ Set (req)","Number","","","","","",""],["Calculated Weight Per PC/Set(req)","Number","([Length]*[Breadth]*[Board GSM (req) GM/m2])/ 1000000000","","","","",""],["Item Id","Text","","","","","",""],["CATEGORY","Enum","","","","Y","",""],["No. of Ups for RAPC","Number",'IF( ISBLANK([Length]), "", IF( [Length] = 0, MIN( LIST( 5, FLOOR(2100 / [Height]) ) ), MIN( LIST( 5, FLOOR( (2100 - 16) / ( [Length] + [Height] + [Take Up] + SWITCH([No. of Ply], 3, 1, 5, 3, 0) ) ) ) ) ))',"","","","",""],["RAPC","Number",'IF( ISNOTBLANK([No. of Ups for RAPC]), ([No. of Ups for RAPC] * [Height]) + 16, "")',"","","","",""],["No. of Ups for Cutting","Number",'IF( ISBLANK([Length]), "", IF( OR([Length]=0, ISBLANK([Length])), MIN( LIST( 5, FLOOR(2100 / [Height]) ) ), MIN( LIST( 5, FLOOR( (2100 - 16) / ( [Length] + [Height] + [Take Up] + SWITCH([No. of Ply],3,1,5,3,0) ) ) ) ) ))',"","","","",""],["Cutting Size (Length Piece)","Number","","","","","",""],["Plan Qty","Number","","","","","",""],["Sheet Required to Produce (Length Piece)","Number","","","","","",""],["Cutter Location","Text","","","","","",""],["FOC or non FOC","Enum","","","","","",""],["If Non FOC then Rate","Text","","","","","",""],["Deviation","Text","","","","","",""],["Approval Timestamp","DateTime","","","","","",""],["Approval Email","Email","","","","","",""],["BOX TYPE","Text","[NPD_ID].[BOX TYPE]","","","","",""],["SYNC IN ITEM MASTER","Text","","","","","",""],["Calculted B GSM","Number","","","n","Y","",""],["Total Weight (Grams)","Decimal","","","n","Y","",""],["Hostinger Sync","DateTime","","","","Y","NOW()",""]]},Y=e=>e.toLowerCase().replace(/[^a-z0-9]/g,""),ce={boxType:"BOX TYPE",customerName:"Company Id",erp:"ERP",lengthId:"Length (ID)",breadthId:"Breadth (ID)",calculatedWeightPerBox:"Calculated Weight per Box",printingColour1:"Color Id 1",printingColour2:"Color Id 2",plainBox:"PLAIN BOX",relatedPlateItems:"Related PLATE ITEM MASTERs",relatedPhpItems:"Related PHP ITEM MASTERs",bsKgCm2Calculated:"BS (kg/cm2) Calculated",dieCutUps:"No Of Die Cut Ups(No Of Boxes In One Die Sheet)",boxesPerSheetDieCut:"No. of Boxes per Sheet in case of Die Cut Box",manualRapc:"MANUAL RAPC",erpItemCode:"ERP Item Code",masterItemNameErpCode:"Master Item Name ERP Code",npdItemName:"NPD_ID",numberOfSetsPerBox:"Number of Sets/ Pcs per Box",brustingStrengthReq:"Brusting Strength (Req) KG/cm2",weightPerPcReq:"Weight Per Pc/ Set (req)",calculatedWeightPerPcReq:"Calculated Weight Per PC/Set(req)",holesOrientationL:"Holes Oreintation (L )",holesOrientationW:"Holes Oreintation (W)",noOfUpsForCuttingLengthPiece:"No. of Ups for Cutting Length (Length piece)",noOfUpsForCuttingWidthPiece:"No. of Ups for Cutting Length (Width Piece)",focOrNonFoc:"FOC or non FOC",nonFocRate:"If Non FOC then Rate",category:"CATEGORY"},R=(e,r)=>e==="Y"?"Yes":e==="n"?"No":e||r,M=e=>e?{asName:e[0],asType:e[1],asFormula:e[2],asShow:R(e[3],"Yes"),asEdit:e[2]?"No (formula)":R(e[4],"Yes"),asRequired:R(e[5],"No"),asInitial:e[6],asDisplay:e[7]}:{asName:"",asType:"",asFormula:"",asShow:"",asEdit:"",asRequired:"",asInitial:"",asDisplay:""},he={boxType:{rule:"Pick from list ("+W.join(", ")+")"},customerName:{rule:"Pick a company from Companies"},contactPerson:{rule:"From the company's Contact Person"},contactNumber:{rule:"From the company's Contact Number"},email:{rule:"From the company's Email"},itemName:{rule:"Typed. Must not repeat an existing NPD item name"},erp:{rule:"Starts at highest 8-digit ERP + 1 (series from 94960027)",change:"Only 8-digit ERPs count (a mistyped long code does not jump the series)"},status:{rule:"Starts as Active"},fluteType:{rule:"Pick from list ("+Object.keys(J).join(", ")+")"},ply:{rule:"A, B, C, E = 3 ply; B+C, B+E, B+B = 5 ply",change:"B+B counted as 5 ply (AppSheet left it blank)"},idToOd2:{rule:"3 ply = 40; 5 ply = 50"},lengthId:{required:"Yes, except 2 PLY ROLL"},breadthId:{required:"Yes, except 2 PLY ROLL"},heightId:{required:"Yes, except 2 PLY ROLL",shown:"Hidden for DIE CUT"},lengthOd:{rule:"Length (ID) + 3 for 3 ply, + 5 for 5 ply"},breadthOd:{rule:"Breadth (ID) + 3 for 3 ply, + 5 for 5 ply"},heightOd:{rule:"Height (ID) + 3 for 3 ply, + 5 for 5 ply"},flapSize:{rule:"3 ply: Breadth OD ÷ 2; 5 ply: Breadth OD ÷ 2 + 1; DIE CUT: 0. Exact (can end in .5); RAPC single box, Reel stay whole numbers; Weight rounded to nearest",change:"Owner 11-Dec: exact flap, as the sheet (686 of 869 rows match)"},takeUpFactor:{rule:"From the Take Up table by Flute Type"},calculatedBGsm:{rule:"PS-L1 + PS F1 × Take Up + PS L2 + PS F2 × Take Up + PS L3. Whole number"},bsKgCm2Calculated:{rule:"Starts at L1×BF/1000 + F1×BF/2000 + L2×BF/1000 + F2×BF/2000 + L3×BF/1000 (PS papers); can be typed over"},calculatedWeightPerBox:{rule:"RSC: 2 × (Length OD + Breadth OD + 40) × (2 × Flap + Height OD + 16) × Calculated B GSM ÷ 1,000,000. DIE CUT: Length OD × Breadth OD × GSM ÷ (1,000,000 × Die Cut Ups). Whole number"},plainBox:{shown:"Only when no Printing Colour is chosen"},printingBlockItemName:{rule:'Item Name + " Printing Block"'},boxesPerSheetDieCut:{shown:"Only for DIE CUT"},manualRapc:{required:"Yes for 2 PLY ROLL",shown:"Only for 2 PLY ROLL"},rapcForSingleBox:{rule:"RSC: 2 × Flap + 16 + Height OD; ONE SIDE FLAP: Flap + Height OD + 16; NON - CONVENTIONAL: 2 × (Length OD + Breadth OD) + 66; DIE CUT: blank",change:"Owner 10-Dec: blank for DIE CUT"},ups:{rule:"Starts at 2230 ÷ RAPC for single box (rounded down); can be typed over. Blank for DIE CUT",change:"Editable, as AppSheet's initial value"},rapc:{rule:"RSC / DIE CUT: (Length OD + Breadth OD) × 2 + 40; ONE SIDE FLAP: (Flap + Height OD) × UPS + 16; NON - CONVENTIONAL: ((Length OD + Breadth OD) × 2 + 50) × UPS + 16; 2 PLY ROLL: Manual RAPC"},cuttingWithTrimming:{rule:"ONE SIDE FLAP: (Length ID + 10) × UPS + 16; no Breadth: Length ID; 1 part: (Length ID + Breadth ID) × 2 + Id to Od 2 + 40; 2 parts: Length ID + Breadth ID + Id to Od 2 + 40; DIE CUT: blank",change:"Owner 10-Dec: blank for DIE CUT"},cuttingSize:{rule:"NON - CONVENTIONAL: 2 × Flap + Height OD + 20; RSC / DIE CUT / ONE SIDE FLAP: (Length OD + Breadth OD) × 2 + 40"},reelSize:{rule:"(2 × Flap + Height OD) × UPS + 16. Blank for DIE CUT",change:"Owner 10-Dec: blank for DIE CUT"},whetherPlateApplicable:{rule:"Yes / No. Yes needs at least one Plate line"},whetherPhpApplicable:{rule:"Yes / No. Yes needs at least one PHP line"}},Pe=e=>({erpItemCode:{rule:e==="PHP"?"Last PHP code (78…) + 1. Locked":"Last Plate code (77…) + 1. Locked",change:"Owner 9-Dec: locked to own series"},masterItemNameErpCode:{rule:"ERP of the NPD item it is added from. Locked",change:"Owner 9-Dec: locked"},npdItemName:{rule:"From the NPD item"},company:{rule:"Customer of the NPD item"},boxType:{rule:"Box Type of the NPD item"},itemName:{rule:"Starts as NPD Item Name - Category; can be typed over"},breadth:e==="PLATE"?{shown:"Only for H PLATE"}:{},height:e==="PLATE"?{shown:"Hidden for H PLATE"}:{},creasor1:{shown:e==="PHP"?"Only for C / U / Z PLATE":"Hidden for H PLATE and V PLATE",change:e==="PHP"?"AppSheet's AND never matched":void 0},creasor2:{shown:e==="PHP"?"Only for C / U / Z PLATE":"Hidden for H PLATE and V PLATE",change:e==="PHP"?"AppSheet's AND never matched":void 0},noOfPly:{rule:"A, B, C, E = 3; B+C, B+E = 5"},takeUp:{rule:"From the Take Up table by Flute Type",change:e==="PLATE"?"AppSheet stored Plate Take Up as a whole number (1 / 2); app keeps the real value":"B+C 1.33 (AppSheet 1.38)"},f2:e==="PHP"?{shown:"Only for 5 ply"}:{},f2Bf:e==="PHP"?{shown:"Only for 5 ply"}:{},l3:e==="PHP"?{shown:"Only for 5 ply"}:{},l3Bf:e==="PHP"?{shown:"Only for 5 ply"}:{},boardGsmReq:{rule:"L1 + F1 × Take Up + L2 + F2 × Take Up + L3"+(e==="PHP"?"; can be typed over":""),change:"Owner 9-Dec: AppSheet counted flutes twice and missed L3"},brustingStrengthReq:{rule:"L1×BF/1000 + F1×BF/2000 + L2×BF/1000 + F2×BF/2000 + L3×BF/1000",change:"Owner 9-Dec: F2 ÷ 2000 (AppSheet ÷ 1000)"},calculatedWeightPerPcReq:{rule:"Length × Breadth × Board GSM ÷ 1,000,000,000"},numberOfHolesInPhp:{rule:"Holes (L) × Holes (W)",shown:"Only for category PHP"},noOfLengthPlates:{rule:"Holes (W) − 1"},noOfWidthPlates:{rule:"Holes (L) − 1"},noOfUpsForRapc:{rule:e==="PLATE"?"(2100 − 16) ÷ (Length + Height + Take Up + ply add), max 5. H PLATE uses Breadth in place of Height":"(2100 − 16) ÷ (Length + Height + Take Up + ply add), max 5",change:e==="PLATE"?"Owner 10-Dec: H PLATE uses Breadth (AppSheet gave RAPC 16)":void 0},rapc:{rule:e==="PLATE"?"Ups for RAPC × Height + 16 (H PLATE: × Breadth)":"Ups for RAPC × Height + 16"},noOfUpsForCuttingLengthPiece:{rule:"(1200 − 16) ÷ (Length + Height + Take Up + ply add), between 1 and 5"},cuttingSizeLengthPiece:e==="PHP"?{rule:"Ups (Length piece) × Length + 10"}:{rule:"Typed"},noOfUpsForCuttingWidthPiece:{rule:"Same as Length piece ups"},cuttingSizeWidthPiece:{rule:"Ups (Width piece) × Height"},noOfUpsForCutting:{rule:"Same as Ups for RAPC (H PLATE uses Breadth)"},cutterLocation:{rule:"(RAPC − 16) ÷ 2",change:e==="PHP"?"Owner 9-Dec: AppSheet used the FOC text (always −8)":"AppSheet: typed by hand"},nonFocRate:e==="PHP"?{required:"Yes when NON FOC",shown:"Only when NON FOC"}:{required:"No",shown:"Always (as AppSheet)"}}),q="Old items keep their saved values. Old rules seen in old rows: B+C Take Up 1.38 (now 1.33); Cutting with Trimming +52 (3 ply) / +60 (5 ply) (now Id to Od 2 + allowance). Opening an old item shows its saved values; editing it uses today's numbers.",j=(e,r)=>{const d=Object.entries(r.takeUp).filter(([t])=>e==="NPD"||t!=="B+B").map(([t,l])=>`${t} ${l}`).join(" · ");return e==="NPD"?[["Take Up table",d],["Id to Od 2",`3 ply ${r.idToOd3} · 5 ply ${r.idToOd5}`],["OD allowance",`3 ply +${r.odAdd3} mm · 5 ply +${r.odAdd5} mm`],["Reel width for UPS",String(r.reelWidth)],["Allowances",`RAPC / cutting size +${r.rapcAdd} · single box +${r.singleBoxAdd} · reel +${r.reelAdd} · cutting with trimming +${r.trimAdd} · NON - CONVENTIONAL +${r.nonConvAdd}`],["Flap Size","Exact (can end in .5): 3 ply Breadth (OD) ÷ 2 · 5 ply ÷ 2 + 1 · DIE CUT 0"],["Box Types",W.join(" · ")],["Old items",q]]:[["Take Up table",d],["RAPC width",`${r.partRapcWidth} (− ${r.partRapcAdd} trim)`],...e==="PHP"?[["Cutting width",`${r.partCutWidth} (− ${r.partRapcAdd} trim)`]]:[],["Ply add in ups",`3 ply +${r.partPlyAdd3} · 5 ply +${r.partPlyAdd5}`],["Ups limit",`max ${r.partMaxUps}${e==="PHP"?" (cutting: min 1)":""}`],...e==="PLATE"?[["H PLATE","Ups / RAPC use Breadth (Height is hidden)"]]:[],["Old items",q]]};function ye({onClose:e}){const[r,,,d]=X("settings",[],{cacheToLocalStorage:!1}),[t,l]=g.useState(()=>JSON.parse(JSON.stringify(S()))),[n,c]=g.useState(!1),[f,h]=g.useState(""),u="w-28 rounded border-2 border-slate-300 px-2 py-1 text-right text-sm text-black",i=async()=>{const s=S(),m=[];if(Object.entries(t.takeUp).forEach(([y,I])=>{s.takeUp[y]!==I&&m.push(`Take Up ${y}: ${s.takeUp[y]} → ${I}`)}),B.forEach(([y,I])=>{s[y]!==t[y]&&m.push(`${I}: ${s[y]} → ${t[y]}`)}),!m.length){h("Nothing changed.");return}if([...Object.values(t.takeUp),...B.map(([y])=>t[y])].some(y=>!Number.isFinite(Number(y)))){h("Every value must be a number.");return}c(!0);try{const y=await fetch("/api/npd-params",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${localStorage.getItem("authToken")||""}`},body:JSON.stringify({params:t,changes:m.join("; ")})}),I=await y.json().catch(()=>({}));if(!y.ok)throw new Error(I?.error||"Could not save.");await d?.refresh?.({force:!0}),h(`Saved: ${m.join("; ")}`),setTimeout(()=>window.location.reload(),900)}catch(y){h(y.message)}finally{c(!1)}},P=ee(r[0]?.npdParams),N=s=>s===""?"":Number(s);return a.jsxs("div",{className:"space-y-3 rounded-xl border-2 border-orange-500 bg-orange-50 p-4",children:[a.jsx("div",{className:"text-sm font-black uppercase text-black",children:"Edit fixed numbers (Admin) – the NPD / PHP / Plate formulas use these straight away"}),a.jsxs("div",{className:"grid gap-2 sm:grid-cols-2 lg:grid-cols-4",children:[Object.keys(t.takeUp).map(s=>a.jsxs("label",{className:"flex items-center justify-between gap-2 text-sm font-bold text-black",children:["Take Up ",s,a.jsx("input",{className:u,value:String(t.takeUp[s]),onChange:m=>l({...t,takeUp:{...t.takeUp,[s]:N(m.target.value)}})})]},s)),B.map(([s,m])=>a.jsxs("label",{className:"flex items-center justify-between gap-2 text-sm font-bold text-black",children:[m,a.jsx("input",{className:u,value:String(t[s]),onChange:b=>l({...t,[s]:N(b.target.value)})})]},s))]}),a.jsxs("div",{className:"flex flex-wrap items-center gap-2",children:[a.jsx("button",{type:"button",disabled:n,onClick:i,className:"rounded bg-black px-4 py-2 text-sm font-bold text-white disabled:opacity-50",children:n?"Saving…":"Save"}),a.jsx("button",{type:"button",onClick:()=>l(JSON.parse(JSON.stringify(te))),className:"rounded border-2 border-black px-4 py-2 text-sm font-bold",children:"Reset to AppSheet values"}),a.jsx("button",{type:"button",onClick:e,className:"rounded border-2 border-slate-400 px-4 py-2 text-sm font-bold",children:"Cancel"}),f&&a.jsx("span",{className:"text-sm font-bold text-orange-900",children:f})]}),P.length>0&&a.jsxs("div",{className:"max-h-40 overflow-auto text-xs text-black",children:[a.jsx("div",{className:"font-black uppercase",children:"Change history"}),P.slice(0,30).map((s,m)=>a.jsxs("div",{children:[String(s.at).slice(0,16).replace("T"," ")," · ",s.by,": ",s.changes]},m))]})]})}function _(e,r){return de(oe,e==="NPD"?"npdFields":"partFields",r,e==="NPD"?"":e)}const $={NPD:{erp:"94960060",boxType:"RSC",fluteType:"A",noOfParts:1,lengthId:543,breadthId:258,heightId:215,psL1:170,psL1Bf:22,psF1:140,psF1Bf:22,psL2:170,psL2Bf:22},PHP:{category:"PHP",fluteType:"B",length:285,breadth:213,height:60,l1:120,l1Bf:18,f1:120,f1Bf:18,l2:120,l2Bf:18,holesOrientationL:4,holesOrientationW:3,focOrNonFoc:"FOC"},PLATE:{category:"V PLATE",fluteType:"B+C",length:335,height:158,l1:150,l1Bf:20,f1:150,f1Bf:20,l2:150,l2Bf:20,f2:150,f2Bf:20,l3:150,l3Bf:20}};function be({tab:e,exactByKey:r,onClose:d}){const t=g.useMemo(()=>e==="NPD"?v({companies:[],npdItems:[],colours:[]}):H({kind:e,npdItems:[],rows:[],categories:[]}),[e]),l=t.filter(o=>o.formula||o.suggest||o.type!=="custom"),[n,c]=g.useState(l.find(o=>o.formula)?.key||""),f=(S().formulas||{})[`${e}.${n}`]||{},h=r.get(n)||{},u=t.find(o=>o.key===n),[i,P]=g.useState({formula:"",showIf:"",required:""});g.useEffect(()=>{P({formula:f.formula||h.formula||"",showIf:f.showIf||h.showIf||"",required:f.required||h.required||""})},[n,e]);const[N,s]=g.useState(""),[m,b]=g.useState(!1),y=g.useMemo(()=>ne(t,$[e]),[t,e]),I=o=>{if(!o.trim())return{ok:!0,value:"(not changed)"};try{const w=re(o,t)(y);return{ok:!0,value:String(typeof w=="number"?Math.round(w*1e3)/1e3:w)}}catch(w){return{ok:!1,value:w.message}}},T=!!(u?.formula||u?.suggest),F=o=>i[o].trim()===(f[o]||h[o]||"").trim()&&!f[o]?{ok:!0,value:"app formula (not changed)"}:I(i[o]),A={formula:T?F("formula"):{ok:!0,value:""},showIf:F("showIf"),required:F("required")},E=async(o,w)=>{b(!0);try{const x={...S(),formulas:o},D=await fetch("/api/npd-params",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${localStorage.getItem("authToken")||""}`},body:JSON.stringify({params:x,changes:w})}),G=await D.json().catch(()=>({}));if(!D.ok)throw new Error(G?.error||"Could not save.");s("Saved. Reloading…"),setTimeout(()=>window.location.reload(),800)}catch(x){s(x.message)}finally{b(!1)}},p=()=>{if(!A.formula.ok||!A.showIf.ok||!A.required.ok){s("Fix the formula errors first.");return}const o={};T&&i.formula.trim()&&i.formula.trim()!==(h.formula||"")&&(o.formula=i.formula.trim()),i.showIf.trim()&&i.showIf.trim()!==(h.showIf||"")&&(o.showIf=i.showIf.trim()),i.required.trim()&&i.required.trim()!==(h.required||"")&&(o.required=i.required.trim());const w={...S().formulas||{}};Object.keys(o).length?w[`${e}.${n}`]=o:delete w[`${e}.${n}`],E(w,`${e} ${u?.label}: ${Object.keys(o).length?Object.entries(o).map(([x,D])=>`${x} = ${D}`).join(" | "):"back to app formula"}`)},L=()=>{const o={...S().formulas||{}};delete o[`${e}.${n}`],E(o,`${e} ${u?.label}: reset to app formula`)},k="w-full rounded border-2 border-slate-300 p-2 font-mono text-xs text-black",O=o=>a.jsx("div",{className:`text-xs font-bold ${o.ok?"text-emerald-800":"text-red-700"}`,children:o.ok?`Result on sample: ${o.value}`:`Error: ${o.value}`});return a.jsxs("div",{className:"space-y-3 rounded-xl border-2 border-indigo-500 bg-indigo-50 p-4",children:[a.jsx("div",{className:"text-sm font-black uppercase text-black",children:"Edit formula (Admin) – AppSheet style, e.g. IF([Ply] = 5, [Breadth (OD)] / 2 + 1, [Breadth (OD)] / 2)"}),a.jsxs("label",{className:"flex flex-wrap items-center gap-2 text-sm font-bold text-black",children:["Field",a.jsx("select",{value:n,onChange:o=>{c(o.target.value),s("")},className:"rounded border-2 border-slate-300 px-2 py-1",children:l.map(o=>a.jsxs("option",{value:o.key,children:[o.label,(S().formulas||{})[`${e}.${o.key}`]?"  (changed by Admin)":""]},o.key))})]}),T&&a.jsxs("div",{children:[a.jsx("div",{className:"text-xs font-black uppercase",children:u?.formula?"Formula":"Starting value (editable)"}),a.jsx("textarea",{rows:3,className:k,value:i.formula,onChange:o=>P({...i,formula:o.target.value})}),O(A.formula)]}),a.jsxs("div",{children:[a.jsx("div",{className:"text-xs font-black uppercase",children:"Show If (blank = always)"}),a.jsx("textarea",{rows:2,className:k,value:i.showIf,onChange:o=>P({...i,showIf:o.target.value})}),O(A.showIf)]}),a.jsxs("div",{children:[a.jsx("div",{className:"text-xs font-black uppercase",children:"Required If (blank = app rule)"}),a.jsx("textarea",{rows:2,className:k,value:i.required,onChange:o=>P({...i,required:o.target.value})}),O(A.required)]}),a.jsxs("div",{className:"text-xs text-slate-700",children:["Sample item for the test: ",Object.entries($[e]).map(([o,w])=>`${o} ${w}`).join(", "),". Current app value on it: ",a.jsx("b",{children:String(y[n]??"")})]}),a.jsxs("div",{className:"flex flex-wrap items-center gap-2",children:[a.jsx("button",{type:"button",disabled:m,onClick:p,className:"rounded bg-black px-4 py-2 text-sm font-bold text-white disabled:opacity-50",children:"Save"}),a.jsx("button",{type:"button",disabled:m,onClick:L,className:"rounded border-2 border-black px-4 py-2 text-sm font-bold",children:"Reset to app formula"}),a.jsx("button",{type:"button",onClick:d,className:"rounded border-2 border-slate-400 px-4 py-2 text-sm font-bold",children:"Close"}),N&&a.jsx("span",{className:"text-sm font-bold text-indigo-900",children:N})]})]})}async function Ne(e,r,d){const t=await V(()=>import("./xlsx.min-BsJpr19_.js").then(u=>u.x),__vite__mapDeps([0,1,2])),l=t.default||t,n=l.utils.book_new(),c=[["Parameter","Value"],...j(e,S())];l.utils.book_append_sheet(n,l.utils.aoa_to_sheet(c),"Fixed numbers");const f=[d.map(u=>u.label),...r.map(u=>d.map(i=>String(u[i.key]??"")))],h=l.utils.aoa_to_sheet(f);h["!cols"]=d.map(u=>({wch:/formula|if|rule/i.test(u.label)?60:20})),l.utils.book_append_sheet(n,h,`${e} parameters`),l.writeFile(n,`NPD_APP_Parameters_${e}_${new Date().toISOString().slice(0,10)}.xlsx`)}const fe=e=>e.formula?"Auto":e.suggest?"Starting value (editable)":e.type==="enum"?"Dropdown":e.type==="custom"?"Child lines":e.initial?"Typed (starting value)":"Typed";function Ee(){const[e,r]=g.useState("NPD"),{user:d}=K(),t=d?.role==="Admin",l=Z(),[n,c]=g.useState(!1),[f,h]=g.useState(!1),u=g.useMemo(()=>{const N=e==="NPD"?v({companies:[],npdItems:[],colours:[]}):H({kind:e,npdItems:[],rows:[],categories:[]}),s=new Map;return _(e,new Map(N.map(m=>[m.key,m.label]))).forEach((m,b)=>s.set(b,{formula:m.formula||m.start,showIf:m.showIf,required:m.required==="Yes"?"":m.required})),s},[e,l]),i=g.useMemo(()=>{const N=e==="NPD"?v({companies:[],npdItems:[],colours:[]}):H({kind:e,npdItems:[],rows:[],categories:[]}),s=new Map(N.map(p=>[p.key,p.label])),m=_(e,s),b=S().formulas||{},y=e==="NPD"?he:Pe(e),I=ue[e],T=new Set,F=(p,L)=>{const k=[ce[p],L,p].filter(Boolean).map(O=>Y(O));return I.find(O=>!T.has(O[0])&&k.includes(Y(O[0])))},A=N.map((p,L)=>{const k=y[p.key]||{},O=k.required||(typeof p.required=="function"?"Sometimes":p.required?"Yes":""),o=F(p.key,p.label);return o&&T.add(o[0]),{id:`${e}-${p.key}`,no:L+1,section:p.section||"",field:p.label,type:fe(p),rule:k.rule||(p.type==="enum"&&Array.isArray(p.options)&&p.options.length?`Pick from list (${p.options.join(", ")})`:""),required:O,shown:k.shown||(p.showIf?"Sometimes":"Always"),change:k.change||"",match:o?k.change?"Changed by owner":"Same":"Only in NPD APP",appFormula:b[`${e}.${p.key}`]?.formula?`${b[`${e}.${p.key}`]?.formula}  (changed by Admin)`:m.get(p.key)?.formula||(m.get(p.key)?.start?`${m.get(p.key)?.start}  (starting value, editable)`:""),appShowIf:b[`${e}.${p.key}`]?.showIf?`${b[`${e}.${p.key}`]?.showIf}  (changed by Admin)`:m.get(p.key)?.showIf||"Always",appRequiredIf:b[`${e}.${p.key}`]?.required?`${b[`${e}.${p.key}`]?.required}  (changed by Admin)`:m.get(p.key)?.required||(p.required===!0?"Yes":"No"),...M(o)}}),E=I.filter(p=>!T.has(p[0])).map((p,L)=>({id:`${e}-as-${p[0]}`,no:A.length+L+1,section:"AppSheet only",field:"",type:"",rule:"",required:"",shown:"",change:"",match:"Not in NPD APP form",appFormula:"",appShowIf:"",appRequiredIf:"",...M(p)}));return[...A,...E]},[e,l]),P=[{key:"no",label:"#"},{key:"section",label:"Section"},{key:"field",label:"Field"},{key:"type",label:"Type"},{key:"rule",label:"Formula / rule"},{key:"required",label:"Required"},{key:"shown",label:"Shown when"},{key:"change",label:"Change from AppSheet"},{key:"match",label:"Match?"},{key:"asName",label:"AppSheet column"},{key:"asDisplay",label:"AppSheet Display Name"},{key:"asType",label:"AppSheet Type"},{key:"appFormula",label:"NPD APP Formula (exact)"},{key:"asFormula",label:"AppSheet App Formula"},{key:"appShowIf",label:"NPD APP Show If"},{key:"asInitial",label:"AppSheet Initial Value"},{key:"asShow",label:"AppSheet Show If"},{key:"asEdit",label:"AppSheet Editable If"},{key:"asRequired",label:"AppSheet Required If"},{key:"appRequiredIf",label:"NPD APP Required If"}];return a.jsxs("div",{className:"space-y-3",children:[a.jsx("div",{className:"flex flex-wrap gap-2",children:["NPD","PHP","PLATE"].map(N=>a.jsx("button",{type:"button",onClick:()=>r(N),className:`rounded-lg border-2 px-5 py-2 text-sm font-black ${e===N?"border-orange-600 bg-orange-600 text-white":"border-slate-400 bg-white text-black"}`,children:N},N))}),a.jsxs("div",{className:"rounded-xl border-2 border-slate-300 bg-white p-4",children:[a.jsxs("div",{className:"mb-2 flex flex-wrap items-center justify-between gap-2 border-b-2 border-orange-500 pb-1",children:[a.jsxs("h4",{className:"text-base font-black uppercase text-black",children:[e," – fixed numbers"]}),a.jsxs("div",{className:"flex gap-2",children:[t&&!n&&a.jsx("button",{type:"button",onClick:()=>c(!0),className:"rounded border-2 border-orange-600 px-3 py-1 text-xs font-black text-orange-700",children:"Edit fixed numbers"}),t&&!f&&a.jsx("button",{type:"button",onClick:()=>h(!0),className:"rounded border-2 border-indigo-600 px-3 py-1 text-xs font-black text-indigo-700",children:"Edit formulas"}),a.jsx("button",{type:"button",onClick:()=>{Ne(e,i,P)},className:"rounded bg-emerald-700 px-3 py-1 text-xs font-black text-white",children:"Download Excel"})]})]}),a.jsx("dl",{className:"grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-[220px_1fr]",children:j(e,S()).map(([N,s])=>a.jsxs(z.Fragment,{children:[a.jsx("dt",{className:"font-bold text-black",children:N}),a.jsx("dd",{className:"text-black",children:s})]},N))})]}),n&&t&&a.jsx(ye,{onClose:()=>c(!1)}),f&&t&&a.jsx(be,{tab:e,exactByKey:u,onClose:()=>h(!1)},e),a.jsx(Q,{title:`NPD APP – Parameters (${e})`,rows:i,columns:P,detailColumns:P,searchPlaceholder:`Search field, rule or AppSheet column (AppSheet read ${me})…`,titleOf:N=>`${N.field}`},e)]})}export{Ee as NpdAppParameters,Ee as default};
