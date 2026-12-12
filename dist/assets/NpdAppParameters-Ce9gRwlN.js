import{r as I,j as y,R as L}from"./index-BdWmmO3j.js";import{n as T,p as A,N as F,T as f,B as C}from"./NpdApp-r2u4LjfA.js";import"./Select-w4I_49Ks.js";import"./react-select.esm-CJLWzdj3.js";import"./defineProperty-BAgxAJIZ.js";import"./slicedToArray-Dby63wcm.js";import"./funnel-DGCIbGrX.js";import"./useNpdItems-2CmaVmp_.js";import"./internalUps-BTVxQF4-.js";import"./npdCardConfig-DUXxLuHC.js";import"./sheetMasterConfigs-DRMUZbtk.js";import"./specialPermissions-BGXAeo4H.js";const E=`import React, { useMemo, useState } from "react";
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
export const TAKE_UP: Record<string, number> = { A: 1.5, B: 1.35, C: 1.42, E: 1.26, "B+C": 1.33, "B+E": 1.3, "B+B": 1.38 };
export const BOX_TYPES = ["RSC", "DIE CUT", "NON - CONVENTIONAL", "ONE SIDE FLAP", "2 PLY ROLL", "SEPARATOR PLATE"];
const YES_NO = ["Yes", "No"];
const up = (value: unknown) => s(value).toUpperCase();
const n = (value: unknown) => { const parsed = Number(String(value ?? "").replace(/,/g, "")); return Number.isFinite(parsed) ? parsed : 0; };
const has = (value: unknown) => s(value) !== "";
const plyOf = (row: any) => (["A", "B", "C", "E"].includes(up(row.fluteType)) ? 3 : ["B+C", "B+E", "B+B"].includes(up(row.fluteType)) ? 5 : "");
const odOf = (row: any, id: unknown) => (has(id) ? n(id) + (Number(row.ply) === 3 ? 3 : Number(row.ply) === 5 ? 5 : 0) : "");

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
  return [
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
      { key: "fluteType", label: "Flute Type", type: "enum", options: Object.keys(TAKE_UP), required: req },
      { key: "ply", label: "Ply", formula: plyOf },
      { key: "noOfParts", label: "No Of Parts", type: "number", required: req },
      { key: "idToOd2", label: "Id to Od 2", formula: (row) => (Number(row.ply) === 3 ? 40 : Number(row.ply) === 5 ? 50 : "") },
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
      { key: "takeUpFactor", label: "Take up Factor", formula: (row) => TAKE_UP[up(row.fluteType)] ?? "" },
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
        formula: (row) => (boxType(row) === "RSC" ? 2 * n(row.flapSize) + 16 + n(row.heightOd)
          : boxType(row) === "ONE SIDE FLAP" ? n(row.flapSize) + n(row.heightOd) + 16
          : boxType(row) === "NON - CONVENTIONAL" ? 2 * (n(row.lengthOd) + n(row.breadthOd)) + 50 + 16 : ""),
      },
      // AppSheet: initial value, editable (owner, 10-Dec-2026): 2230 / RAPC for single box until typed in.
      { key: "ups", label: "UPS", type: "number", suggest: (row) => (n(row.rapcForSingleBox) > 0 ? Math.floor(2230 / n(row.rapcForSingleBox)) : "") },
      {
        key: "rapc", label: "RAPC",
        formula: (row) => (!has(row.erp) ? "" : boxType(row) === "2 PLY ROLL" ? n(row.manualRapc)
          : boxType(row) === "NON - CONVENTIONAL" ? ((n(row.lengthOd) + n(row.breadthOd)) * 2 + 50) * n(row.ups) + 16
          : boxType(row) === "ONE SIDE FLAP" ? (n(row.flapSize) + n(row.heightOd)) * n(row.ups) + 16
          : ["RSC", "DIE CUT"].includes(boxType(row)) ? (n(row.lengthOd) + n(row.breadthOd)) * 2 + 40 : ""),
      },
      {
        key: "cuttingWithTrimming", label: "Cutting with Trimming",
        formula: (row) => (boxType(row) === "DIE CUT" ? "" : boxType(row) === "ONE SIDE FLAP" ? (n(row.lengthId) + 10) * n(row.ups) + 16
          : !n(row.breadthId) ? n(row.lengthId)
          : n(row.noOfParts) === 1 ? (n(row.lengthId) + n(row.breadthId)) * 2 + n(row.idToOd2) + 40
          : n(row.noOfParts) === 2 ? n(row.lengthId) + n(row.breadthId) + n(row.idToOd2) + 40 : ""),
      },
      {
        key: "cuttingSize", label: "Cutting Size",
        formula: (row) => (!has(row.erp) ? "" : boxType(row) === "NON - CONVENTIONAL" ? 2 * n(row.flapSize) + n(row.heightOd) + 20
          : ["RSC", "DIE CUT", "ONE SIDE FLAP"].includes(boxType(row)) ? (n(row.lengthOd) + n(row.breadthOd)) * 2 + 40 : ""),
      },
      { key: "reelSize", label: "Reel Size", formula: (row) => (boxType(row) !== "DIE CUT" && n(row.ups) ? (2 * n(row.flapSize) + n(row.heightOd)) * n(row.ups) + 16 : "") },
    ]),
  ];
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
  const fields = useMemo(() => npdFields({ companies, npdItems, colours, links }), [companies, npdItems, colours, links]);
  const partCategories = useMemo(() => [...new Set([...phpItems, ...plateItems].map((row: any) => s(row.category)).filter(Boolean))].sort(), [phpItems, plateItems]);
  const partFormFields = useMemo(() => (partForm ? partFields({ kind: partForm.kind, npdItems, rows: partForm.kind === "PHP" ? allPhp : allPlate, categories: partCategories }) : []), [partForm, npdItems, allPhp, allPlate, partCategories]);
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
  const plyAdd = (row: any) => (Number(row.noOfPly) === 3 ? 1 : Number(row.noOfPly) === 5 ? 3 : 0);
  // H Plate has no Height (hidden, as in AppSheet), so its Ups / RAPC use Breadth; AppSheet used the
  // blank Height and gave RAPC 16 (owner, 10-Dec-2026).
  const side = (row: any) => (kind === "PLATE" && cat(row) === "H PLATE" ? n(row.breadth) : n(row.height));
  const upsFor = (row: any, width: number, minimum: number) => {
    if (!has(row.length)) return "";
    const value = n(row.length) === 0
      ? (side(row) > 0 ? Math.floor(width / side(row)) : 0)
      : Math.floor((width - 16) / (n(row.length) + side(row) + n(row.takeUp) + plyAdd(row)));
    return Math.max(minimum, Math.min(5, value));
  };
  const boardGsm = (row: any) => Math.round((n(row.l1) + n(row.f1) * n(row.takeUp) + n(row.l2) + n(row.f2) * n(row.takeUp) + n(row.l3)) * 100) / 100;
  const firstErp = kind === "PHP" ? 78000007 : 77000014;
  const series = kind === "PHP" ? "78" : "77";
  const sec = (section: string, list: NpdField[]) => list.map((field) => ({ ...field, section }));
  return [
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
      { key: "takeUp", label: "Take Up", formula: (row) => TAKE_UP[up(row.fluteType)] ?? "" },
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
      { key: "noOfUpsForRapc", label: "No. of Ups for RAPC", formula: (row) => upsFor(row, 2100, 0) },
      { key: "rapc", label: "RAPC", formula: (row) => (has(row.noOfUpsForRapc) ? n(row.noOfUpsForRapc) * side(row) + 16 : "") },
      ...(kind === "PHP" ? [
        { key: "noOfUpsForCuttingLengthPiece", label: "No. of Ups for Cutting Length (Length Piece)", formula: (row: any) => upsFor(row, 1200, 1) },
        { key: "cuttingSizeLengthPiece", label: "Cutting Size (Length Piece)", formula: (row: any) => (has(row.noOfUpsForCuttingLengthPiece) ? n(row.noOfUpsForCuttingLengthPiece) * n(row.length) + 10 : "") },
        { key: "noOfUpsForCuttingWidthPiece", label: "No. of Ups for Cutting Length (Width Piece)", formula: (row: any) => upsFor(row, 1200, 1) },
        { key: "cuttingSizeWidthPiece", label: "Cutting Size (Width Piece)", formula: (row: any) => (has(row.noOfUpsForCuttingWidthPiece) ? n(row.noOfUpsForCuttingWidthPiece) * n(row.height) : "") },
      ] as NpdField[] : [
        { key: "noOfUpsForCutting", label: "No. of Ups for Cutting", formula: (row: any) => upsFor(row, 2100, 0) },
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
  ];
}

function PartItems({ kind }: { kind: "PHP" | "PLATE" }) {
  const { npdItems, phpItems, plateItems, loading } = useNpdAppData();
  const rows = kind === "PHP" ? phpItems : plateItems;
  const [form, setForm] = useState<{ record: any | null } | null>(null);
  const categories = useMemo(() => [...new Set([...phpItems, ...plateItems].map((row) => s(row.category)).filter(Boolean))].sort(), [phpItems, plateItems]);
  const fields = useMemo(() => partFields({ kind, npdItems, rows, categories }), [kind, npdItems, rows, categories]);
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
`;function D(e,a){let l=0,n="";for(let t=a;t<e.length;t++){const r=e[t];if(n){if(r==="\\"){t++;continue}r===n&&(n="");continue}if(r==='"'||r==="'"||r==="`"){n=r;continue}if(r==="("||r==="["||r==="{")l++;else if(r===")"||r==="]"||r==="}"){if(l===0)return e.slice(a,t).trim();l--}else if(r===","&&l===0)return e.slice(a,t).trim()}return e.slice(a).trim()}function B(e){const a=new Map,l=/\{\s*key:\s*"([A-Za-z0-9_]+)"/g;let n;for(;n=l.exec(e);){const t=n.index;let r=0,s="",P=t;for(let u=t;u<e.length;u++){const i=e[u];if(s){if(i==="\\"){u++;continue}i===s&&(s="");continue}if(i==='"'||i==="'"||i==="`"){s=i;continue}if(i==="{")r++;else if(i==="}"&&(r--,r===0)){P=u+1;break}}a.has(n[1])||a.set(n[1],e.slice(t,P))}return a}const R=[[/\bboxType\(row\)/g,"[BOX TYPE]"],[/\bcat\(row\)/g,"[CATEGORY]"],[/\bplyOf\(row\)/g,"[Ply]"],[/\bplyAdd\(row\)/g,"SWITCH([No. of Ply], 3, 1, 5, 3, 0)"],[/\bside\(row\)/g,'IF([CATEGORY] = "H PLATE", [Breadth], [Height])'],[/\bboardGsm\(row\)/g,"ROUND([L1] + [F1] * [Take Up] + [L2] + [F2] * [Take Up] + [L3], 2)"],[/\bupsFor\(row,\s*(\d+),\s*(\d+)\)/g,'IF(ISBLANK([Length]), "", MAX($2, MIN(5, IF([Length] = 0, FLOOR($1 / IF([CATEGORY] = "H PLATE", [Breadth], [Height])), FLOOR(($1 - 16) / ([Length] + IF([CATEGORY] = "H PLATE", [Breadth], [Height]) + [Take Up] + SWITCH([No. of Ply], 3, 1, 5, 3, 0)))))))']];function O(e,a){let l=0,n="";for(let t=0;t<e.length;t++){const r=e[t];if(n){if(r==="\\"){t++;continue}r===n&&(n="");continue}if(r==='"'){n=r;continue}if("([{".includes(r))l++;else if(")]}".includes(r))l--;else if(l===0&&a(r,t))return}}function x(e){if(!e.startsWith("(")||!e.endsWith(")"))return!1;let a=0,l="";for(let n=0;n<e.length;n++){const t=e[n];if(l){t===l&&(l="");continue}if(t==='"'){l=t;continue}if(t==="(")a++;else if(t===")"&&(a--,a===0&&n<e.length-1))return!1}return!0}function b(e){let a=e.trim();for(;x(a);)a=a.slice(1,-1).trim();let l=-1;if(O(a,(d,p)=>{if(d==="?")return l=p,!0}),l<0){let d="",p=0,N=-1,o="";for(let c=0;c<a.length;c++){const m=a[c];if(o){d+=p?"":m,m===o&&(o="");continue}if(m==='"'){o=m,p||(d+=m);continue}if(m==="("){p===0&&(N=c),p++;continue}if(m===")"){p--,p===0&&(d+=`(${b(a.slice(N+1,c))})`);continue}p||(d+=m)}return d}const n=a.slice(0,l).trim(),t=a.slice(l+1);let r=0,s=-1;if(O(t,(d,p)=>{if(d==="?")r++;else if(d===":"){if(r===0)return s=p,!0;r--}}),s<0)return a;const P=b(t.slice(0,s)),u=t.slice(s+1).trim();if(n==="TRUE")return P;if(n==="FALSE")return b(u);const i=b(u);return i.startsWith("IFS(")?`IFS(${b(n)}, ${P}, ${i.slice(4,-1)})`:i.startsWith("IF(")&&!u.startsWith("(")?`IFS(${b(n)}, ${P}, ${i.slice(3,-1).replace(/,([^,]*)$/,", TRUE,$1")})`:`IF(${b(n)}, ${P}, ${i})`}function H(e,a,l=""){let n=e.replace(/\s+/g," ").trim();if(n=n.replace(/^\(row(?::\s*[A-Za-z]+)?\)\s*=>\s*/,"").replace(/^\(\s*([\s\S]*)\s*\)$/,"$1"),n==="boardGsm"&&(n="boardGsm(row)"),n==="notRoll")return'[BOX TYPE] <> "2 PLY ROLL"';R.forEach(([r,s])=>{n=n.replace(r,s)}),l&&(n=n.replace(/\bkind === "([A-Z]+)"/g,(r,s)=>s===l?"TRUE":"FALSE"));const t=r=>`[${a.get(r)||r}]`;return n=n.replace(/\b(?:n|s|up|Number|String)\(row\.([A-Za-z0-9_]+)\)/g,(r,s)=>t(s)).replace(/\brow\.([A-Za-z0-9_]+)/g,(r,s)=>t(s)).replace(/\bMath\.floor\(/g,"FLOOR(").replace(/\bMath\.round\(/g,"ROUND(").replace(/\bMath\.ceil\(/g,"CEILING(").replace(/\bMath\.max\(/g,"MAX(").replace(/\bMath\.min\(/g,"MIN(").replace(/!has\(\s*(\[[^\]]+\])\s*\)/g,"ISBLANK($1)").replace(/\bhas\(\s*(\[[^\]]+\])\s*\)/g,"ISNOTBLANK($1)").replace(/!(\[[^\]]*\])\.includes\(([^()]*?)\)/g,"NOT(IN($2, {$1}))").replace(/(\[[^\]]*"[^\]]*\])\.includes\(([^()]*?)\)/g,"IN($2, {$1})").replace(/!==/g,"<>").replace(/===/g,"=").replace(/&&/g," AND ").replace(/\|\|/g," OR ").replace(/\{\[([^\]]*)\]\}/g,"{$1}").replace(/\s+/g," ").trim(),b(n).replace(/\s+/g," ").trim()}function Y(e,a,l,n=""){const t=e.indexOf(`export function ${a}`);if(t<0)return new Map;const r=e.indexOf(`
export function `,t+10),s=e.slice(t,r>0?r:void 0),P=new Map;return B(s).forEach((u,i)=>{const d={},p=/\.\.\.\(kind === "([A-Z]+)" \? \{([^}]*)\} : \{([^}]*)\}\)/.exec(u),N=p&&n?u.replace(p[0],p[1]===n?p[2]:p[3]):u,o=c=>{const m=new RegExp(`\\b${c}:\\s*`).exec(N);if(!m)return;const h=D(N,m.index+m[0].length);return!h||h==="true"||h==="false"?h==="true"?"Yes":void 0:H(h,l,n)};d.formula=o("formula"),d.start=o("suggest"),d.showIf=o("showIf"),d.required=o("required"),P.set(i,d)}),P}const v="11-Dec-2026",U={NPD:[["9001","Text","","","","","",""],["9002","Text","","","","","",""],["9003","Text","","","","","",""],["9004","Text","","","","","",""],["_RowNumber","Number","","n","n","","",""],["NPD ID","Text","","","","Y","UNIQUEID()",""],["Timestamp","DateTime","","","","","NOW()",""],["Date","Date","","","","Y","TODAY()",""],["BOX TYPE","Enum","","","","Y","",""],["Company Id","Ref","","","","Y","","Company Name"],["Customer Name","Text","[Company Id].[Company]","","","Y","",""],["Contact Person","Text","[Company Id].[Contact Person]","","","Y","",""],["Contact Number","Number","[Company Id].[Contact Number]","","","Y","",""],["Email","Email","[Company Id].[Email]","","","Y","",""],["Item Name","Text","","","","Y","",""],["ERP","Number","","","n","Y","IF( ISBLANK(MAX(NPD[ERP])), 94960027, MAX( LIST( MAX(NPD[ERP]), 94960026 ) ) + 1)",""],["Rate","Text","","","","","",""],["Flute Type","Enum","","","","Y","",""],["Ply","Number",'IFS( IN([Flute Type], {"A","B","C","E"}), 3, IN([Flute Type], {"B+C","B+E"}), 5)',"","","Y","",""],["No Of Parts","Number","","","","Y","",""],["No Of Ups","Number","","","","","",""],["Id to Od 2","Number",'IF( [PLY] = 3, 40, IF( [PLY] = 5, 50, "" ))',"","","","",""],["Length (ID)","Number","","","",'[BOX TYPE] <> "2 PLY ROLL"',"",'IF( IN([BOX TYPE], {"DIE CUT", "NON - CONVENTIONAL"}), "Open Length", "Length (ID)")'],["Breadth (ID)","Number","","","",'[BOX TYPE] <> "2 PLY ROLL"',"",'IF( IN([BOX TYPE], {"DIE CUT", "NON - CONVENTIONAL"}), "Open Breadth", "Breadth (ID)")'],["Height (ID)","Number","",'[BOX TYPE]<>"DIE CUT"',"",'[BOX TYPE] <> "2 PLY ROLL"',"",""],["Length (OD)","Number",'SWITCH( [Ply], "3", [Length (ID)] + 3, "5", [Length (ID)] + 5, [Length (ID)] )',"","","Y","",""],["Breadth (OD)","Number",'SWITCH( [Ply], "3", [Breadth (ID)] + 3, "5", [Breadth (ID)] + 5, [Breadth (ID)] )',"","","Y","",""],["Height (OD)","Number",'SWITCH( [Ply], "3", [Height (ID)] + 3, "5", [Height (ID)] + 5, [Height (ID)] )',"","","Y","",""],["PS-L1","Number","","","","Y","",""],["PS L1-BF","Number","","","","Y","",""],["PS F1","Number","","","","Y","",""],["PS F1-BF","Number","","","","Y","",""],["PS L2","Number","","","","Y","",""],["PS L2-BF","Number","","","","Y","",""],["PS F2","Number","","","","Y","",""],["PS F2-BF","Number","","","","Y","",""],["PS L3","Number","","","","Y","",""],["PS L3-BF","Number","","","","Y","",""],["Material Weight inside in One Box","Decimal","","","","Y","",""],["Stack Height","Number","","","","Y","",""],["Safety Factor","Decimal","","","","","",""],["CS (Kg) Std","Decimal","","","","Y","",""],["CS (Kg) Target","Decimal","","","","Y","",""],["BS (kg/cm2) Std","Decimal","","","","Y","",""],["BS (kg/cm2) Calculated","Decimal","","","","","( IF(ISNOTBLANK([PS-L1]), [PS-L1] * [PS L1-BF] / 1000, 0) + IF(ISNOTBLANK([PS F1]), [PS F1] * [PS F1-BF] / 2000, 0) + IF(ISNOTBLANK([PS F2]), [PS F2] * [PS F2-BF] / 2000, 0) + IF(ISNOTBLANK([PS L2]), [PS L2] * [PS L2-BF] / 1000, 0) + IF(ISNOTBLANK([PS L3]), [PS L3] * [PS L3-BF] / 1000, 0))",""],["Take up Factor","Decimal",'IFS( [Flute Type] = "A", 1.5, [Flute Type] = "B", 1.35, [Flute Type] = "C", 1.42, [Flute Type] = "E", 1.26, [Flute Type] = "B+C", 1.33, [Flute Type] = "B+E", 1.3, [Flute Type] = "B+B",1.38, TRUE, "")',"","","","",""],["UPS","Number","","","","","FLOOR(2230 / [Rapc for single box])",""],["RAPC","Number",'IF( ISBLANK([ERP]), "", IF( [Box Type] = "2 PLY ROLL", [MANUAL RAPC], IF( [Box Type] = "NON - CONVENTIONAL", ((([Length (OD)] + [Breadth (OD)]) * 2) + 50) * [UPS] + 16, IF( [Box Type] = "ONE SIDE FLAP", ([Flap Size] + [Height (OD)]) * [UPS] + 16, IF( IN([Box Type], {"RSC", "Die Cut"}), (([Length (OD)] + [Breadth (OD)]) * 2) + 40, "" ) ) ) ))',"","","","",""],["Cutting with Trimming","Number",'IF( IN(UPPER([Box Type]), {"ONE SIDE FLAP", "DIE CUT"}), (([Length (ID)] + 10) * [UPS]) + 16, IF( OR([Breadth (ID)] = 0, ISBLANK([Breadth (ID)])), [Length (ID)], SWITCH( [No Of Parts], 1, (([Length (ID)] + [Breadth (ID)]) * 2) + [ID to OD 2]+40, 2, ([Length (ID)] + [Breadth (ID)]) + [ID to OD 2]+40, "" ) ))',"","","","",""],["Standard Weight(gms)","Number","","","","Y","",""],["Calculated Weight per Box","Number",'IF( [Box Type] = "RSC", ( (2 * ([Length (OD)] + [Breadth (OD)] + 40)) * ((2 * [Flap Size]) + [Height (OD)] + 16) * [Calculated B GSM] ) / 1000000, IF( AND( [Box Type] = "Die Cut", NUMBER([No Of Die Cut Ups(No Of Boxes In One Die Sheet)]) > 0 ), ( [Length (OD)] * [Breadth (OD)] * [Calculated B GSM] ) / (1000000 * NUMBER([No Of Die Cut Ups(No Of Boxes In One Die Sheet)])), 0 ))',"","","","","Calculated Sheet Weight For One Box"],["Standard B GSM","Number","","","","Y","",""],["Calculated B GSM","Number",'IF( ISNOTBLANK([ERP]), [PS-L1] + ([PS F1] * [Take Up Factor]) + [PS L2] + ([PS F2] * [Take Up Factor]) + [PS L3], "")',"","","","",""],["Stitching/Gluing","Enum","","","","Y","",""],["RSL1","Number","","","","Y","",""],["RSL1-BF","Number","","","","Y","",""],["RSF2","Number","","","","Y","",""],["RSF2-BF","Number","","","","Y","",""],["RSL3","Number","","","","Y","",""],["RSL3-BF","Number","","","","Y","",""],["RSF4","Number","","","","Y","",""],["RSF4-BF","Number","","","","Y","",""],["RSL5","Number","","","","Y","",""],["RSF5-BF","Number","","","","Y","",""],["Flap Size","Decimal",'IFS( [Box Type] = "Die Cut", 0, [Ply] = 5, ([Breadth (OD)] / 2) + 1, [Ply] = 3, ([Breadth (OD)] / 2), TRUE, "")',"","","Y","",""],["Color Id 1","Ref","","","","","","Printing Color 1"],["Printing Colour 1","Text","[Color Id 1].[Color Name]","","","","",""],["Color Id 2","Ref","","","","","","Prinitng Color 2"],["Printing Colour 2","Text","[Color Id 2].[Color Name]","","","","",""],["PLAIN BOX","Enum","","AND(ISBLANK([Color Id 1]), ISBLANK([Color Id 2]))","","","","Non Printed Box"],["Whether Plate Applicable","Enum","","","","Y","",""],["Whether PHP Applicable","Enum","","","","Y","",""],["Dimensions Approved","Enum","","","","Y","",""],["Artwork Approved","Enum","","","","Y","",""],["Artwork Upload","Url","","","","","",""],["URL","Url","","","","","",""],["PO Date","Date","","","","Y","",""],["PO Number","Text","","","","Y","",""],["Supplier","Enum","","","","Y","",""],["Printing Block Item Name","Text",'CONCATENATE([Item Name], " Printing Block")',"","","Y","",""],["Block Size (Sq Inch)","Decimal","","","","Y","",""],["Approved Rate of Supplier","Decimal","","","","Y","",""],["PO PDF","File","","","","Y","",""],["Chargeable to Customer","Enum","","","","Y","",""],["Amount","Number","","","","Y","",""],["PO PDF Approval","Enum","","","","Y","",""],["Email Sent to Supplier","Enum","","","","Y","",""],["Email Timestamp","DateTime","","","","Y","",""],["Invoice No.","Number","","","","Y","",""],["Invoice Date","Date","","","","Y","",""],["Invoice Amount","Number","","","","Y","",""],["GE No.","Enum","","","","Y","",""],["MRR No.","Number",'LOOKUP([_thisrow].[GE No.],"MRR FORM","G. E. No.","MRR Number")',"","","Y","",""],["Date of Receipt","Text",'LOOKUP([_thisrow].[GE No.],"MRR FORM","G. E. No.","Dt. of Receipt")',"","","Y","",""],["Supplier Invoice No.(MRR)","Text",'LOOKUP([_thisrow].[GE No.],"MRR FORM","G. E. No.","Sup Doc No.")',"","","Y","",""],["Item Value (MRR)","Number",'LOOKUP([_thisrow].[GE No.],"MRR FORM","G. E. No.","MRR BASIC VALUE")',"","","Y","",""],["Invoice Value (MRR)","Number",'LOOKUP([_thisrow].[GE No.],"MRR FORM","G. E. No.","INVOICE BASIC VALUE")',"","","Y","",""],["Approval Status","Enum","","","","Y","",""],["Debit Note No.","Text","","","","Y","",""],["Debit Note Date","Date","","","","Y","",""],["Debit Note Amount","Number","","","","Y","",""],["Customer PO No.","Number","","","","Y","",""],["Customer PO Date","Date","","","","Y","",""],["Order Quantity","Number","","","","Y","",""],["Order Rate","Decimal","","","","Y","",""],["Customer PO Amount","Number","","","","Y","",""],["No. of Boxes per Sheet in case of Die Cut Box","Number","",'[BOX TYPE]="DIE CUT"',"","","",""],["Reel Size","Number","((2*[Flap Size]+[Height (OD)])*[UPS])+16","","","","",""],["Cutting Size","Number",'IF( ISBLANK([ERP]), "", IF( [Box Type] = "NON - CONVENTIONAL", (2 * [Flap Size]) + [Height (OD)] + 20, IF( IN([Box Type], {"RSC", "Die Cut","ONE SIDE FLAP"}), (([Length (OD)] + [Breadth (OD)]) * 2) + 40, "" ) ))',"","","","",""],["Rapc for single box","Number",'IF( IN([Box Type], {"RSC", "Die Cut"}), (2 * [Flap Size]) + 16 + [Height (OD)], IF( [Box Type] = "ONE SIDE FLAP", ([Flap Size] + [Height (OD)] + 16), IF( [Box Type] = "NON - CONVENTIONAL", (2 * ([Length (OD)] + [Breadth (OD)])) + 50 + 16, "" ) ))',"","","","",""],["No Of Die Cut Ups(No Of Boxes In One Die Sheet)","Number","","","","","",""],["SYNC IN ITEM MASTER","Text","","","","","",""],["PLATE/PHP WEIGHT","Number","","","n","","",""],["HOSTINGER SYNC","Text","","","","","",""],["Weight and Pack Details","Text","","","","","",""],["UOM","Enum","","","","Y","",""],["NPD Update Timestamp","ChangeTimestamp","","","","","",""],["MANUAL RAPC","Number","",'[BOX TYPE] = "2 PLY ROLL"',"",'[BOX TYPE] = "2 PLY ROLL"',"",""],["Status","Enum","","","","Y",'"Active"',""],["Related PLATE ITEM MASTERs","List",'REF_ROWS("PLATE ITEM MASTER", "NPD_ID")',"","n",'[Whether Plate Applicable] ="Yes"',"","Add Plate Items"],["Related PHP ITEM MASTERs","List",'REF_ROWS("PHP ITEM MASTER", "NPD_ID")',"","n",'[Whether PHP Applicable] ="Yes"',"","Add PHP Item"]],PHP:[["9001","Text","","","","","",""],["9002","Text","","","","","",""],["9003","Text","","","","","",""],["9004","Text","","","","","",""],["_RowNumber","Number","","n","n","","",""],["Timestamp","DateTime","","","","Y","NOW()",""],["phpid","Text","","","","","uniqueid()",""],["NPD_ID","Ref","","","","","",""],["ERP Item Code","Number","","","","Y","IF( ISBLANK(MAX(PHP ITEM MASTER[ERP Item Code])), 78000007, MAX( LIST( MAX(PHP ITEM MASTER[ERP Item Code]), 78000006 ) ) + 1)",""],["Master Item Name ERP Code","Number","[NPD_ID].[ERP]","","","","",""],["Item Name","Text","","","","Y",'CONCATENATE( [NPD_ID].[Item Name]& " - "& [Category])',""],["Company","Text","[NPD_ID].[Customer Name]","","","","",""],["Rate","Text","","","","","",""],["Length","Number","","","","Y","",""],["Breadth","Number","","","","Y","",""],["Height","Number","","","","Y","",""],["Creasor 1","Number","",'and([CATEGORY] = "C PLATE", [CATEGORY] ="U PLATE", [CATEGORY] = "Z PLATE")',"","","",""],["Creasor 2","Number","",'and([CATEGORY] = "C PLATE", [CATEGORY] ="U PLATE", [CATEGORY] = "Z PLATE")',"","","",""],["No. of Ply","Number",'IFS( IN([Flute Type], {"A","B","C","E"}), 3, IN([Flute Type], {"B+C","B+E"}), 5)',"","","Y","",""],["Number of Holes in PHP","Number","[Holes Oreintation (L )]* [Holes Oreintation (W)]",'[CATEGORY] = "PHP"',"","Y","",""],["Number of Sets/ Pcs per Box","Number","","","","Y","",""],["Flute Type","Enum","","","","","",""],["Take Up","Decimal",'SWITCH( [Flute Type], "A", 1.5, "B", 1.35, "C", 1.42, "E", 1.26, "B+C", 1.38, "B+E", 1.3, "")',"","","Y","",""],["L1","Number","","","","Y","",""],["L1 BF","Number","","","","Y","",""],["F1","Number","","","","Y","",""],["F1 BF","Number","","","","Y","",""],["L2","Number","","","","Y","",""],["L2 BF","Number","","","","Y","",""],["F2","Number","",'[No. of Ply] ="5"',"","Y","",""],["F2 BF","Number","",'[No. of Ply] ="5"',"","Y","",""],["L3","Number","",'[No. of Ply] ="5"',"","Y","",""],["L3 BF","Number","",'[No. of Ply] ="5"',"","Y","",""],["Board GSM (req) GM/m2","Decimal","","","","","[L1] + [F1] + [L2] + [F2] + ([F1] * [Take Up]) + ([F2] * [Take Up])",""],["Brusting Strength (Req) KG/cm2","Decimal","(([L1]*[L1 BF])/1000) + (([F1]*[F1 BF])/2000) + (([L2]*[L2 BF])/1000) + (([F2]*[F2 BF])/1000) + (([L3]*[L3 BF])/1000)","","","","",""],["Weight Per Pc/ Set (req)","Decimal","","","","","",""],["Calculated Weight Per PC/Set(req)","Decimal","([Length]*[Breadth]*[Board GSM (req) GM/m2])/ 1000000000","","","","",""],["Item Id","Text","","","","","",""],["CATEGORY","Enum","","","","Y","",""],["Holes Oreintation (L )","Number","","","","","",""],["Holes Oreintation (W)","Number","","","","","",""],["No. of Length Plates","Number","[Holes Oreintation (W)]-1","","","","",""],["No. of Width Plates","Number","[Holes Oreintation (L )]-1","","","","",""],["No. of Ups for RAPC","Number",'IF( ISBLANK([Length]), "", IF( [Length] = 0, MIN( LIST( 5, FLOOR(2100 / [Height]) ) ), MIN( LIST( 5, FLOOR( (2100 - 16) / ( [Length] + [Height] + [Take Up] + SWITCH([No. of Ply], 3, 1, 5, 3, 0) ) ) ) ) ))',"","","","",""],["RAPC","Number",'IF( ISNOTBLANK([No. of Ups for RAPC]), ([No. of Ups for RAPC] * [Height]) + 16, "")',"","","","",""],["No. of Ups for Cutting Length (Length piece)","Number",'IF( ISBLANK([Length]), "", MAX( LIST( 1, MIN( LIST( 5, IF( OR([Length]=0, ISBLANK([Length])), FLOOR(1200 / [Height]), FLOOR( (1200 - 16) / ( [Length] + [Height] + [Take Up] + SWITCH([No. of Ply],3,1,5,3,0) ) ) ) ) ) ) ))',"","","","",""],["Cutting Size (Length Piece)","Number","([No. of Ups for Cutting Length (Length piece)] * [Length]) + 10","","","","",""],["No. of Ups for Cutting Length (Width Piece)","Number",'IF( ISBLANK([Length]), "", MAX( LIST( 1, MIN( LIST( 5, IF( OR([Length]=0, ISBLANK([Length])), FLOOR(1200 / [Height]), FLOOR( (1200 - 16) / ( [Length] + [Height] + [Take Up] + SWITCH([No. of Ply],3,1,5,3,0) ) ) ) ) ) ) ))',"","","","",""],["Cutting Size (Width Piece)","Number","[No. of Ups for Cutting Length (Width Piece)] * [Height]","","","","",""],["Plan Qty","Number","","","","","",""],["Sheet Required to Produce (Length Piece)","Number","","","","","",""],["Sheet Required to Produce (Width Piece)","Number","","","","","",""],["Cutter Location","Decimal","IF(ISBLANK([FOC or non FOC]),0,(NUMBER([FOC or non FOC]) - 16) / 2)","","","","",""],["FOC or non FOC","Enum","","","","Y","",""],["If Non FOC then Rate","Number","",'[FOC or non FOC]="NON FOC"',"",'[FOC or non FOC]="NON FOC"',"",""],["Deviation","Number","","","","","",""],["Approval Timestamp","DateTime","","","","","",""],["Approval Email","Email","","","","","",""],["BOX TYPE","Text","[NPD_ID].[BOX TYPE]","","","","",""],["SYNC IN ITEM MASTER","Text","","","","","",""],["Total Weight (Grams","Decimal","","","n","Y","",""],["Calculated B GSM","Decimal","","","n","Y","",""],["Hostinger Sync","DateTime","","","","Y","NOW()",""]],PLATE:[["9001","Text","","","","","",""],["9002","Text","","","","","",""],["9003","Text","","","","","",""],["9004","Text","","","","","",""],["_RowNumber","Number","","n","n","","",""],["Timestamp","DateTime","","","","Y","NOW()",""],["plateid","Text","","","","","UNIQUEID()",""],["NPD_ID","Ref","","","","","",""],["ERP Item Code","Number","","","","","IF( ISBLANK(MAX(PLATE ITEM MASTER[ERP Item Code])), 77000014, MAX( LIST( MAX(PLATE ITEM MASTER[ERP Item Code]), 77000013 ) ) + 1)","ERP Code"],["Master Item Name ERP Code","Text","[NPD_ID].[ERP]","","","","",""],["Item Name","Text","","","","",'CONCATENATE( [NPD_ID].[Item Name]& " - "& [Category])',""],["Company","Text","[NPD_ID].[Customer Name]","","","","",""],["Rate","Text","","","","","",""],["Type of Plate","Text","","","","","",""],["Length","Number","","","","","",""],["Breadth","Number","",'[CATEGORY] ="H Plate"',"","","",""],["Height","Number","",'[CATEGORY] <>"H Plate"',"","","",""],["Creasor 1","Text","",'AND([CATEGORY] <> "H Plate", [CATEGORY] <> "V Plate")',"","","",""],["Creasor 2","Text","",'AND([CATEGORY] <> "H Plate", [CATEGORY] <> "V Plate")',"","","",""],["No. of Ply","Number",'IFS( IN([Flute Type], {"A","B","C","E"}), 3, IN([Flute Type], {"B+C","B+E"}), 5)',"","","","",""],["Number of Sets/ Pcs per Box","Number","","","","","",""],["Flute Type","Enum","","","","","",""],["Take Up","Number",'SWITCH( [Flute Type], "A", 1.5, "B", 1.35, "C", 1.42, "E", 1.26, "B+C", 1.38, "B+E", 1.3, "")',"","","","",""],["L1","Number","","","","","",""],["L1 BF","Number","","","","","",""],["F1","Number","","","","","",""],["F1 BF","Number","","","","","",""],["L2","Number","","","","","",""],["L2 BF","Number","","","","","",""],["F2","Number","","","","","",""],["F2 BF","Number","","","","","",""],["L3","Number","","","","","",""],["L3 BF","Number","","","","","",""],["Board GSM (req) GM/m2","Number","[L1] + [F1] + [L2] + [F2] + ([F1] * [Take Up]) + ([F2] * [Take Up])","","","","",""],["Brusting Strength (Req) KG/cm2","Number","(([L1]*[L1 BF])/1000) + (([F1]*[F1 BF])/2000) + (([L2]*[L2 BF])/1000) + (([F2]*[F2 BF])/1000) + (([L3]*[L3 BF])/1000)","","","","",""],["Weight Per Pc/ Set (req)","Number","","","","","",""],["Calculated Weight Per PC/Set(req)","Number","([Length]*[Breadth]*[Board GSM (req) GM/m2])/ 1000000000","","","","",""],["Item Id","Text","","","","","",""],["CATEGORY","Enum","","","","Y","",""],["No. of Ups for RAPC","Number",'IF( ISBLANK([Length]), "", IF( [Length] = 0, MIN( LIST( 5, FLOOR(2100 / [Height]) ) ), MIN( LIST( 5, FLOOR( (2100 - 16) / ( [Length] + [Height] + [Take Up] + SWITCH([No. of Ply], 3, 1, 5, 3, 0) ) ) ) ) ))',"","","","",""],["RAPC","Number",'IF( ISNOTBLANK([No. of Ups for RAPC]), ([No. of Ups for RAPC] * [Height]) + 16, "")',"","","","",""],["No. of Ups for Cutting","Number",'IF( ISBLANK([Length]), "", IF( OR([Length]=0, ISBLANK([Length])), MIN( LIST( 5, FLOOR(2100 / [Height]) ) ), MIN( LIST( 5, FLOOR( (2100 - 16) / ( [Length] + [Height] + [Take Up] + SWITCH([No. of Ply],3,1,5,3,0) ) ) ) ) ))',"","","","",""],["Cutting Size (Length Piece)","Number","","","","","",""],["Plan Qty","Number","","","","","",""],["Sheet Required to Produce (Length Piece)","Number","","","","","",""],["Cutter Location","Text","","","","","",""],["FOC or non FOC","Enum","","","","","",""],["If Non FOC then Rate","Text","","","","","",""],["Deviation","Text","","","","","",""],["Approval Timestamp","DateTime","","","","","",""],["Approval Email","Email","","","","","",""],["BOX TYPE","Text","[NPD_ID].[BOX TYPE]","","","","",""],["SYNC IN ITEM MASTER","Text","","","","","",""],["Calculted B GSM","Number","","","n","Y","",""],["Total Weight (Grams)","Decimal","","","n","Y","",""],["Hostinger Sync","DateTime","","","","Y","NOW()",""]]},S=e=>e.toLowerCase().replace(/[^a-z0-9]/g,""),M={boxType:"BOX TYPE",customerName:"Company Id",erp:"ERP",lengthId:"Length (ID)",breadthId:"Breadth (ID)",calculatedWeightPerBox:"Calculated Weight per Box",printingColour1:"Color Id 1",printingColour2:"Color Id 2",plainBox:"PLAIN BOX",relatedPlateItems:"Related PLATE ITEM MASTERs",relatedPhpItems:"Related PHP ITEM MASTERs",bsKgCm2Calculated:"BS (kg/cm2) Calculated",dieCutUps:"No Of Die Cut Ups(No Of Boxes In One Die Sheet)",boxesPerSheetDieCut:"No. of Boxes per Sheet in case of Die Cut Box",manualRapc:"MANUAL RAPC",erpItemCode:"ERP Item Code",masterItemNameErpCode:"Master Item Name ERP Code",npdItemName:"NPD_ID",numberOfSetsPerBox:"Number of Sets/ Pcs per Box",brustingStrengthReq:"Brusting Strength (Req) KG/cm2",weightPerPcReq:"Weight Per Pc/ Set (req)",calculatedWeightPerPcReq:"Calculated Weight Per PC/Set(req)",holesOrientationL:"Holes Oreintation (L )",holesOrientationW:"Holes Oreintation (W)",noOfUpsForCuttingLengthPiece:"No. of Ups for Cutting Length (Length piece)",noOfUpsForCuttingWidthPiece:"No. of Ups for Cutting Length (Width Piece)",focOrNonFoc:"FOC or non FOC",nonFocRate:"If Non FOC then Rate",category:"CATEGORY"},g=(e,a)=>e==="Y"?"Yes":e==="n"?"No":e||a,k=e=>e?{asName:e[0],asType:e[1],asFormula:e[2],asShow:g(e[3],"Yes"),asEdit:e[2]?"No (formula)":g(e[4],"Yes"),asRequired:g(e[5],"No"),asInitial:e[6],asDisplay:e[7]}:{asName:"",asType:"",asFormula:"",asShow:"",asEdit:"",asRequired:"",asInitial:"",asDisplay:""},q={boxType:{rule:"Pick from list ("+C.join(", ")+")"},customerName:{rule:"Pick a company from Companies"},contactPerson:{rule:"From the company's Contact Person"},contactNumber:{rule:"From the company's Contact Number"},email:{rule:"From the company's Email"},itemName:{rule:"Typed. Must not repeat an existing NPD item name"},erp:{rule:"Starts at highest 8-digit ERP + 1 (series from 94960027)",change:"Only 8-digit ERPs count (a mistyped long code does not jump the series)"},status:{rule:"Starts as Active"},fluteType:{rule:"Pick from list ("+Object.keys(f).join(", ")+")"},ply:{rule:"A, B, C, E = 3 ply; B+C, B+E, B+B = 5 ply",change:"B+B counted as 5 ply (AppSheet left it blank)"},idToOd2:{rule:"3 ply = 40; 5 ply = 50"},lengthId:{required:"Yes, except 2 PLY ROLL"},breadthId:{required:"Yes, except 2 PLY ROLL"},heightId:{required:"Yes, except 2 PLY ROLL",shown:"Hidden for DIE CUT"},lengthOd:{rule:"Length (ID) + 3 for 3 ply, + 5 for 5 ply"},breadthOd:{rule:"Breadth (ID) + 3 for 3 ply, + 5 for 5 ply"},heightOd:{rule:"Height (ID) + 3 for 3 ply, + 5 for 5 ply"},flapSize:{rule:"3 ply: Breadth OD ÷ 2; 5 ply: Breadth OD ÷ 2 + 1; DIE CUT: 0. Exact (can end in .5); RAPC single box, Reel stay whole numbers; Weight rounded to nearest",change:"Owner 11-Dec: exact flap, as the sheet (686 of 869 rows match)"},takeUpFactor:{rule:"From the Take Up table by Flute Type"},calculatedBGsm:{rule:"PS-L1 + PS F1 × Take Up + PS L2 + PS F2 × Take Up + PS L3. Whole number"},bsKgCm2Calculated:{rule:"Starts at L1×BF/1000 + F1×BF/2000 + L2×BF/1000 + F2×BF/2000 + L3×BF/1000 (PS papers); can be typed over"},calculatedWeightPerBox:{rule:"RSC: 2 × (Length OD + Breadth OD + 40) × (2 × Flap + Height OD + 16) × Calculated B GSM ÷ 1,000,000. DIE CUT: Length OD × Breadth OD × GSM ÷ (1,000,000 × Die Cut Ups). Whole number"},plainBox:{shown:"Only when no Printing Colour is chosen"},printingBlockItemName:{rule:'Item Name + " Printing Block"'},boxesPerSheetDieCut:{shown:"Only for DIE CUT"},manualRapc:{required:"Yes for 2 PLY ROLL",shown:"Only for 2 PLY ROLL"},rapcForSingleBox:{rule:"RSC: 2 × Flap + 16 + Height OD; ONE SIDE FLAP: Flap + Height OD + 16; NON - CONVENTIONAL: 2 × (Length OD + Breadth OD) + 66; DIE CUT: blank",change:"Owner 10-Dec: blank for DIE CUT"},ups:{rule:"Starts at 2230 ÷ RAPC for single box (rounded down); can be typed over. Blank for DIE CUT",change:"Editable, as AppSheet's initial value"},rapc:{rule:"RSC / DIE CUT: (Length OD + Breadth OD) × 2 + 40; ONE SIDE FLAP: (Flap + Height OD) × UPS + 16; NON - CONVENTIONAL: ((Length OD + Breadth OD) × 2 + 50) × UPS + 16; 2 PLY ROLL: Manual RAPC"},cuttingWithTrimming:{rule:"ONE SIDE FLAP: (Length ID + 10) × UPS + 16; no Breadth: Length ID; 1 part: (Length ID + Breadth ID) × 2 + Id to Od 2 + 40; 2 parts: Length ID + Breadth ID + Id to Od 2 + 40; DIE CUT: blank",change:"Owner 10-Dec: blank for DIE CUT"},cuttingSize:{rule:"NON - CONVENTIONAL: 2 × Flap + Height OD + 20; RSC / DIE CUT / ONE SIDE FLAP: (Length OD + Breadth OD) × 2 + 40"},reelSize:{rule:"(2 × Flap + Height OD) × UPS + 16. Blank for DIE CUT",change:"Owner 10-Dec: blank for DIE CUT"},whetherPlateApplicable:{rule:"Yes / No. Yes needs at least one Plate line"},whetherPhpApplicable:{rule:"Yes / No. Yes needs at least one PHP line"}},_=e=>({erpItemCode:{rule:e==="PHP"?"Last PHP code (78…) + 1. Locked":"Last Plate code (77…) + 1. Locked",change:"Owner 9-Dec: locked to own series"},masterItemNameErpCode:{rule:"ERP of the NPD item it is added from. Locked",change:"Owner 9-Dec: locked"},npdItemName:{rule:"From the NPD item"},company:{rule:"Customer of the NPD item"},boxType:{rule:"Box Type of the NPD item"},itemName:{rule:"Starts as NPD Item Name - Category; can be typed over"},breadth:e==="PLATE"?{shown:"Only for H PLATE"}:{},height:e==="PLATE"?{shown:"Hidden for H PLATE"}:{},creasor1:{shown:e==="PHP"?"Only for C / U / Z PLATE":"Hidden for H PLATE and V PLATE",change:e==="PHP"?"AppSheet's AND never matched":void 0},creasor2:{shown:e==="PHP"?"Only for C / U / Z PLATE":"Hidden for H PLATE and V PLATE",change:e==="PHP"?"AppSheet's AND never matched":void 0},noOfPly:{rule:"A, B, C, E = 3; B+C, B+E = 5"},takeUp:{rule:"From the Take Up table by Flute Type",change:e==="PLATE"?"AppSheet stored Plate Take Up as a whole number (1 / 2); app keeps the real value":"B+C 1.33 (AppSheet 1.38)"},f2:e==="PHP"?{shown:"Only for 5 ply"}:{},f2Bf:e==="PHP"?{shown:"Only for 5 ply"}:{},l3:e==="PHP"?{shown:"Only for 5 ply"}:{},l3Bf:e==="PHP"?{shown:"Only for 5 ply"}:{},boardGsmReq:{rule:"L1 + F1 × Take Up + L2 + F2 × Take Up + L3"+(e==="PHP"?"; can be typed over":""),change:"Owner 9-Dec: AppSheet counted flutes twice and missed L3"},brustingStrengthReq:{rule:"L1×BF/1000 + F1×BF/2000 + L2×BF/1000 + F2×BF/2000 + L3×BF/1000",change:"Owner 9-Dec: F2 ÷ 2000 (AppSheet ÷ 1000)"},calculatedWeightPerPcReq:{rule:"Length × Breadth × Board GSM ÷ 1,000,000,000"},numberOfHolesInPhp:{rule:"Holes (L) × Holes (W)",shown:"Only for category PHP"},noOfLengthPlates:{rule:"Holes (W) − 1"},noOfWidthPlates:{rule:"Holes (L) − 1"},noOfUpsForRapc:{rule:e==="PLATE"?"(2100 − 16) ÷ (Length + Height + Take Up + ply add), max 5. H PLATE uses Breadth in place of Height":"(2100 − 16) ÷ (Length + Height + Take Up + ply add), max 5",change:e==="PLATE"?"Owner 10-Dec: H PLATE uses Breadth (AppSheet gave RAPC 16)":void 0},rapc:{rule:e==="PLATE"?"Ups for RAPC × Height + 16 (H PLATE: × Breadth)":"Ups for RAPC × Height + 16"},noOfUpsForCuttingLengthPiece:{rule:"(1200 − 16) ÷ (Length + Height + Take Up + ply add), between 1 and 5"},cuttingSizeLengthPiece:e==="PHP"?{rule:"Ups (Length piece) × Length + 10"}:{rule:"Typed"},noOfUpsForCuttingWidthPiece:{rule:"Same as Length piece ups"},cuttingSizeWidthPiece:{rule:"Ups (Width piece) × Height"},noOfUpsForCutting:{rule:"Same as Ups for RAPC (H PLATE uses Breadth)"},cutterLocation:{rule:"(RAPC − 16) ÷ 2",change:e==="PHP"?"Owner 9-Dec: AppSheet used the FOC text (always −8)":"AppSheet: typed by hand"},nonFocRate:e==="PHP"?{required:"Yes when NON FOC",shown:"Only when NON FOC"}:{required:"No",shown:"Always (as AppSheet)"}}),W={NPD:[["Take Up table",Object.entries(f).map(([e,a])=>`${e} ${a}`).join(" · ")],["Id to Od 2","3 ply 40 · 5 ply 50"],["OD allowance","3 ply +3 mm · 5 ply +5 mm"],["Reel width for UPS","2230"],["Allowances","RAPC +40 · single box +16 · reel +16 · cutting with trimming +40 · NON - CONVENTIONAL +50"],["Box Types",C.join(" · ")]],PHP:[["Take Up table",Object.entries(f).filter(([e])=>e!=="B+B").map(([e,a])=>`${e} ${a}`).join(" · ")],["RAPC width","2100 (− 16 trim)"],["Cutting width","1200 (− 16 trim)"],["Ply add in ups","3 ply +1 · 5 ply +3"],["Ups limit","max 5 (cutting: min 1)"]],PLATE:[["Take Up table",Object.entries(f).filter(([e])=>e!=="B+B").map(([e,a])=>`${e} ${a}`).join(" · ")],["RAPC width","2100 (− 16 trim)"],["Ply add in ups","3 ply +1 · 5 ply +3"],["Ups limit","max 5"],["H PLATE","Ups / RAPC use Breadth (Height is hidden)"]]},G=e=>e.formula?"Auto":e.suggest?"Starting value (editable)":e.type==="enum"?"Dropdown":e.type==="custom"?"Child lines":e.initial?"Typed (starting value)":"Typed";function re(){const[e,a]=I.useState("NPD"),l=I.useMemo(()=>{const t=e==="NPD"?T({companies:[],npdItems:[],colours:[]}):A({kind:e,npdItems:[],rows:[],categories:[]}),r=new Map(t.map(o=>[o.key,o.label])),s=Y(E,e==="NPD"?"npdFields":"partFields",r,e==="NPD"?"":e),P=e==="NPD"?q:_(e),u=U[e],i=new Set,d=(o,c)=>{const m=[M[o],c,o].filter(Boolean).map(h=>S(h));return u.find(h=>!i.has(h[0])&&m.includes(S(h[0])))},p=t.map((o,c)=>{const m=P[o.key]||{},h=m.required||(typeof o.required=="function"?"Sometimes":o.required?"Yes":""),w=d(o.key,o.label);return w&&i.add(w[0]),{id:`${e}-${o.key}`,no:c+1,section:o.section||"",field:o.label,type:G(o),rule:m.rule||(o.type==="enum"&&Array.isArray(o.options)&&o.options.length?`Pick from list (${o.options.join(", ")})`:""),required:h,shown:m.shown||(o.showIf?"Sometimes":"Always"),change:m.change||"",match:w?m.change?"Changed by owner":"Same":"Only in NPD APP",appFormula:s.get(o.key)?.formula||(s.get(o.key)?.start?`${s.get(o.key)?.start}  (starting value, editable)`:""),appShowIf:s.get(o.key)?.showIf||"Always",appRequiredIf:s.get(o.key)?.required||(o.required===!0?"Yes":"No"),...k(w)}}),N=u.filter(o=>!i.has(o[0])).map((o,c)=>({id:`${e}-as-${o[0]}`,no:p.length+c+1,section:"AppSheet only",field:"",type:"",rule:"",required:"",shown:"",change:"",match:"Not in NPD APP form",appFormula:"",appShowIf:"",appRequiredIf:"",...k(o)}));return[...p,...N]},[e]),n=[{key:"no",label:"#"},{key:"section",label:"Section"},{key:"field",label:"Field"},{key:"type",label:"Type"},{key:"rule",label:"Formula / rule"},{key:"required",label:"Required"},{key:"shown",label:"Shown when"},{key:"change",label:"Change from AppSheet"},{key:"match",label:"Match?"},{key:"asName",label:"AppSheet column"},{key:"asDisplay",label:"AppSheet Display Name"},{key:"asType",label:"AppSheet Type"},{key:"appFormula",label:"NPD APP Formula (exact)"},{key:"asFormula",label:"AppSheet App Formula"},{key:"appShowIf",label:"NPD APP Show If"},{key:"asInitial",label:"AppSheet Initial Value"},{key:"asShow",label:"AppSheet Show If"},{key:"asEdit",label:"AppSheet Editable If"},{key:"asRequired",label:"AppSheet Required If"},{key:"appRequiredIf",label:"NPD APP Required If"}];return y.jsxs("div",{className:"space-y-3",children:[y.jsx("div",{className:"flex flex-wrap gap-2",children:["NPD","PHP","PLATE"].map(t=>y.jsx("button",{type:"button",onClick:()=>a(t),className:`rounded-lg border-2 px-5 py-2 text-sm font-black ${e===t?"border-orange-600 bg-orange-600 text-white":"border-slate-400 bg-white text-black"}`,children:t},t))}),y.jsxs("div",{className:"rounded-xl border-2 border-slate-300 bg-white p-4",children:[y.jsxs("h4",{className:"mb-2 border-b-2 border-orange-500 pb-1 text-base font-black uppercase text-black",children:[e," – fixed numbers"]}),y.jsx("dl",{className:"grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-[220px_1fr]",children:W[e].map(([t,r])=>y.jsxs(L.Fragment,{children:[y.jsx("dt",{className:"font-bold text-black",children:t}),y.jsx("dd",{className:"text-black",children:r})]},t))})]}),y.jsx(F,{title:`NPD APP – Parameters (${e})`,rows:l,columns:n,detailColumns:n,searchPlaceholder:`Search field, rule or AppSheet column (AppSheet read ${v})…`,titleOf:t=>`${t.field}`},e)]})}export{re as NpdAppParameters,re as default};
