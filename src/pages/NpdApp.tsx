import React, { useMemo, useState } from "react";
import { NpdAppForm, type NpdField } from "../components/NpdAppForm";
import { NpdAppLinkedList, NpdAppList, type NpdAppColumn } from "../components/NpdAppList";
import { useData } from "../hooks/useData";
import { useNpdItemsWithoutStockState } from "../hooks/useNpdItems";
import { NPD_COLUMNS } from "../lib/npdCardConfig";
import { PHP_ITEM_MASTER_COLUMNS, PLATE_ITEM_MASTER_COLUMNS } from "../lib/sheetMasterConfigs";
import type { Company } from "../types";

// NPD APP menu (owner, 9-Dec-2026): Companies, NPD Item, PHP Item and Plate Item, laid out like the
// AppSheet NPD app. Step 1 = view only (list, search, filters, full details, linked records).

const s = (value: unknown) => String(value ?? "").trim();
const norm = (value: unknown) => s(value).replace(/\s+/g, " ").toUpperCase();
const size = (l: unknown, b: unknown, h: unknown) => [l, b, h].map(s).filter(Boolean).join(" × ");
const STOCK_KEYS = new Set(["opening", "receipt", "production", "invoiced", "balance", "tallyStock", "tallyTimestamp", "stockValue", "output", "loadedQty", "openingQty", "hostingerSync", "syncInItemMaster", "planQty"]);

const COMPANY_DETAIL: NpdAppColumn<Company>[] = [
  { key: "name", label: "Company" },
  { key: "address", label: "Address" },
  { key: "district", label: "District" },
  { key: "state", label: "State" },
  { key: "pin", label: "PIN" },
  { key: "gstNo", label: "GST No" },
  { key: "gstType", label: "GST Type" },
  { key: "panNo", label: "PAN No" },
  { key: "email", label: "Email" },
  { key: "contactPerson", label: "Contact Person" },
  { key: "contactNumber", label: "Contact Number" },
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
  { key: "active", label: "Active" },
];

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
  const columns: NpdAppColumn<Company>[] = [
    { key: "name", label: "Company" },
    { key: "contactPerson", label: "Contact Person" },
    { key: "contactNumber", label: "Contact Number" },
    { key: "email", label: "Email" },
    { key: "pin", label: "PIN" },
    { key: "state", label: "State" },
    { key: "gstNo", label: "GST No" },
    { key: "salesPerson", label: "Sales Person" },
  ];
  const sorted = useMemo(() => [...companies].sort((a, b) => s(a.name).localeCompare(s(b.name))), [companies]);
  return (
    <>
    {form && <NpdAppForm title="Company" fields={fields} record={form.record as any} onClose={() => setForm(null)} />}
    <NpdAppList
      onAdd={() => setForm({ record: null })}
      onEdit={(row) => setForm({ record: row })}
      title="NPD APP – Companies"
      subtitle="Customers with their contact, GST and follow-up details. Add / Edit work in trial mode until switch-over from AppSheet."
      rows={sorted}
      loading={Boolean(loading)}
      columns={columns}
      detailColumns={COMPANY_DETAIL}
      filters={[{ key: "state", label: "State" }, { key: "salesPerson", label: "Sales Person" }, { key: "active", label: "Active" }]}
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
const TAKE_UP: Record<string, number> = { A: 1.5, B: 1.35, C: 1.42, E: 1.26, "B+C": 1.33, "B+E": 1.3, "B+B": 1.38 };
const BOX_TYPES = ["RSC", "DIE CUT", "NON - CONVENTIONAL", "ONE SIDE FLAP", "2 PLY ROLL", "SEPARATOR PLATE"];
const YES_NO = ["Yes", "No"];
const up = (value: unknown) => s(value).toUpperCase();
const n = (value: unknown) => { const parsed = Number(String(value ?? "").replace(/,/g, "")); return Number.isFinite(parsed) ? parsed : 0; };
const has = (value: unknown) => s(value) !== "";
const plyOf = (row: any) => (["A", "B", "C", "E"].includes(up(row.fluteType)) ? 3 : ["B+C", "B+E", "B+B"].includes(up(row.fluteType)) ? 5 : "");
const odOf = (row: any, id: unknown) => (has(id) ? n(id) + (Number(row.ply) === 3 ? 3 : Number(row.ply) === 5 ? 5 : 0) : "");

export function npdFields(args: { companies: Company[]; npdItems: any[]; colours: string[] }): NpdField[] {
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
      { key: "customerName", label: "Customer (Company)", type: "enum", options: companyOptions, required: req },
      { key: "contactPerson", label: "Contact Person", formula: (row) => s(company(row)?.contactPerson) },
      { key: "contactNumber", label: "Contact Number", formula: (row) => s(company(row)?.contactNumber) },
      { key: "email", label: "Email", formula: (row) => s(company(row)?.email) },
      {
        key: "itemName", label: "Item Name", required: req,
        validIf: (row) => {
          const name = s(row.itemName).toLowerCase();
          if (!name) return "";
          const clash = npdItems.find((item) => s(item.itemName || item.name).toLowerCase() === name && s(item.erp) !== s(row.erp) && s(item.id) !== s(row.id));
          return clash ? `Item Name already exists under ERP ${s(clash.erp)}.` : "";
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
      { key: "lengthId", label: "Length (ID)", type: "number", required: notRoll },
      { key: "breadthId", label: "Breadth (ID)", type: "number", required: notRoll },
      { key: "heightId", label: "Height (ID)", type: "number", required: notRoll, showIf: (row) => boxType(row) !== "DIE CUT" },
      { key: "lengthOd", label: "Length (OD)", formula: (row) => odOf(row, row.lengthId) },
      { key: "breadthOd", label: "Breadth (OD)", formula: (row) => odOf(row, row.breadthId) },
      { key: "heightOd", label: "Height (OD)", formula: (row) => odOf(row, row.heightId) },
      { key: "flapSize", label: "Flap Size", formula: (row) => (boxType(row) === "DIE CUT" ? 0 : Number(row.ply) === 5 ? n(row.breadthOd) / 2 + 1 : Number(row.ply) === 3 ? n(row.breadthOd) / 2 : "") },
    ]),
    ...sec("Paper Spec", [
      { key: "psL1", label: "PS-L1", type: "number", required: req }, { key: "psL1Bf", label: "PS L1-BF", type: "number", required: req },
      { key: "psF1", label: "PS F1", type: "number", required: req }, { key: "psF1Bf", label: "PS F1-BF", type: "number", required: req },
      { key: "psL2", label: "PS L2", type: "number", required: req }, { key: "psL2Bf", label: "PS L2-BF", type: "number", required: req },
      { key: "psF2", label: "PS F2", type: "number", required: req }, { key: "psF2Bf", label: "PS F2-BF", type: "number", required: req },
      { key: "psL3", label: "PS L3", type: "number", required: req }, { key: "psL3Bf", label: "PS L3-BF", type: "number", required: req },
      { key: "takeUpFactor", label: "Take up Factor", formula: (row) => TAKE_UP[up(row.fluteType)] ?? "" },
      { key: "calculatedBGsm", label: "Calculated B GSM", formula: (row) => (has(row.erp) ? n(row.psL1) + n(row.psF1) * n(row.takeUpFactor) + n(row.psL2) + n(row.psF2) * n(row.takeUpFactor) + n(row.psL3) : "") },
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
        key: "bsKgCm2Calculated", label: "BS (kg/cm2) Calculated",
        formula: (row) => Math.round(((has(row.psL1) ? n(row.psL1) * n(row.psL1Bf) / 1000 : 0) + (has(row.psF1) ? n(row.psF1) * n(row.psF1Bf) / 2000 : 0) + (has(row.psF2) ? n(row.psF2) * n(row.psF2Bf) / 2000 : 0) + (has(row.psL2) ? n(row.psL2) * n(row.psL2Bf) / 1000 : 0) + (has(row.psL3) ? n(row.psL3) * n(row.psL3Bf) / 1000 : 0)) * 100) / 100,
      },
    ]),
    ...sec("Weight", [
      { key: "standardWeightGms", label: "Standard Weight (gms)", type: "number", required: req },
      {
        key: "calculatedWeightPerBox", label: "Calculated Weight per Box",
        formula: (row) => (boxType(row) === "RSC"
          ? Math.round((2 * (n(row.lengthOd) + n(row.breadthOd) + 40)) * (2 * n(row.flapSize) + n(row.heightOd) + 16) * n(row.calculatedBGsm) / 1000000 * 100) / 100
          : boxType(row) === "DIE CUT" && n(row.dieCutUps) > 0 ? Math.round(n(row.lengthOd) * n(row.breadthOd) * n(row.calculatedBGsm) / (1000000 * n(row.dieCutUps)) * 100) / 100 : 0),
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
      { key: "printingColour1", label: "Printing Colour 1", type: "enum", options: colours },
      { key: "printingColour2", label: "Printing Colour 2", type: "enum", options: colours },
      { key: "plainBox", label: "Plain Box", type: "enum", options: ["Non Printed"], showIf: (row) => !has(row.printingColour1) && !has(row.printingColour2) },
      { key: "printingBlockItemName", label: "Printing Block Item Name", formula: (row) => (has(row.itemName) ? `${s(row.itemName)} Printing Block` : "") },
    ]),
    ...sec("Plate / PHP", [
      { key: "whetherPlateApplicable", label: "Whether Plate Applicable", type: "enum", options: YES_NO, required: req },
      { key: "whetherPhpApplicable", label: "Whether PHP Applicable", type: "enum", options: YES_NO, required: req },
    ]),
    ...sec("Production", [
      { key: "dieCutUps", label: "No Of Die Cut Ups (Boxes in One Die Sheet)", type: "number", showIf: (row) => boxType(row) === "DIE CUT" },
      { key: "manualRapc", label: "Manual RAPC", type: "number", showIf: (row) => boxType(row) === "2 PLY ROLL", required: (row) => boxType(row) === "2 PLY ROLL" },
      {
        key: "rapcForSingleBox", label: "RAPC for single box",
        formula: (row) => (["RSC", "DIE CUT"].includes(boxType(row)) ? 2 * n(row.flapSize) + 16 + n(row.heightOd)
          : boxType(row) === "ONE SIDE FLAP" ? n(row.flapSize) + n(row.heightOd) + 16
          : boxType(row) === "NON - CONVENTIONAL" ? 2 * (n(row.lengthOd) + n(row.breadthOd)) + 50 + 16 : ""),
      },
      { key: "ups", label: "UPS", formula: (row) => (n(row.rapcForSingleBox) > 0 ? Math.floor(2230 / n(row.rapcForSingleBox)) : "") },
      {
        key: "rapc", label: "RAPC",
        formula: (row) => (!has(row.erp) ? "" : boxType(row) === "2 PLY ROLL" ? n(row.manualRapc)
          : boxType(row) === "NON - CONVENTIONAL" ? ((n(row.lengthOd) + n(row.breadthOd)) * 2 + 50) * n(row.ups) + 16
          : boxType(row) === "ONE SIDE FLAP" ? (n(row.flapSize) + n(row.heightOd)) * n(row.ups) + 16
          : ["RSC", "DIE CUT"].includes(boxType(row)) ? (n(row.lengthOd) + n(row.breadthOd)) * 2 + 40 : ""),
      },
      {
        key: "cuttingWithTrimming", label: "Cutting with Trimming",
        formula: (row) => (["ONE SIDE FLAP", "DIE CUT"].includes(boxType(row)) ? (n(row.lengthId) + 10) * n(row.ups) + 16
          : !n(row.breadthId) ? n(row.lengthId)
          : n(row.noOfParts) === 1 ? (n(row.lengthId) + n(row.breadthId)) * 2 + n(row.idToOd2) + 40
          : n(row.noOfParts) === 2 ? n(row.lengthId) + n(row.breadthId) + n(row.idToOd2) + 40 : ""),
      },
      {
        key: "cuttingSize", label: "Cutting Size",
        formula: (row) => (!has(row.erp) ? "" : boxType(row) === "NON - CONVENTIONAL" ? 2 * n(row.flapSize) + n(row.heightOd) + 20
          : ["RSC", "DIE CUT", "ONE SIDE FLAP"].includes(boxType(row)) ? (n(row.lengthOd) + n(row.breadthOd)) * 2 + 40 : ""),
      },
      { key: "reelSize", label: "Reel Size", formula: (row) => (n(row.ups) ? (2 * n(row.flapSize) + n(row.heightOd)) * n(row.ups) + 16 : "") },
    ]),
  ];
}

export function NpdAppNpdItems() {
  const { npdItems, phpItems, plateItems, loading } = useNpdAppData();
  const [companies] = useData<Company>("companies", []);
  const [form, setForm] = useState<{ record: any | null } | null>(null);
  const colours = useMemo(() => [...new Set(npdItems.flatMap((item) => [s(item.printingColour1), s(item.printingColour2)]).filter(Boolean))].sort(), [npdItems]);
  const fields = useMemo(() => npdFields({ companies, npdItems, colours }), [companies, npdItems, colours]);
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
  const detail = useMemo(() => NPD_COLUMNS.filter((column) => !STOCK_KEYS.has(column.key)), []);
  const sorted = useMemo(() => [...npdItems].sort((a, b) => Number(s(b.erp)) - Number(s(a.erp))), [npdItems]);
  return (
    <>
    {form && <NpdAppForm title="NPD Item" fields={fields} record={form.record} onClose={() => setForm(null)} />}
    <NpdAppList
      onAdd={() => setForm({ record: null })}
      onEdit={(row) => setForm({ record: { ...row, itemName: row.itemName || row.name } })}
      title="NPD APP – NPD Item"
      subtitle="Every NPD item with its specs. Tap a row for all details and its PHP / Plate items."
      rows={sorted}
      loading={loading}
      columns={columns}
      detailColumns={detail}
      filters={[{ key: "customerName", label: "Customer" }, { key: "boxType", label: "Box Type" }, { key: "fluteType", label: "Flute" }, { key: "status", label: "Status" }]}
      searchPlaceholder="Search ERP, item, customer…"
      titleOf={(row) => `${s(row.erp)} · ${s(row.itemName || row.name)}`}
      linked={[
        { title: "PHP Items", render: (npd) => <NpdAppLinkedList rows={childrenOf(npd, phpItems)} empty={s(npd.whetherPhpApplicable) === "Yes" ? "PHP is applicable, but no PHP item is made yet." : "No PHP item."} label={childLabel} /> },
        { title: "Plate Items", render: (npd) => <NpdAppLinkedList rows={childrenOf(npd, plateItems)} empty={s(npd.whetherPlateApplicable) === "Yes" ? "Plate is applicable, but no Plate item is made yet." : "No Plate item."} label={childLabel} /> },
      ]}
    />
    </>
  );
}

function PartItems({ kind }: { kind: "PHP" | "PLATE" }) {
  const { npdItems, phpItems, plateItems, loading } = useNpdAppData();
  const rows = kind === "PHP" ? phpItems : plateItems;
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
  const sorted = useMemo(() => [...rows].sort((a, b) => Number(s(b.erpItemCode)) - Number(s(a.erpItemCode))), [rows]);
  return (
    <NpdAppList
      title={`NPD APP – ${kind === "PHP" ? "PHP" : "Plate"} Item`}
      subtitle={`${kind === "PHP" ? "PHP" : "Plate"} items linked to their NPD item. Tap a row for all details.`}
      rows={sorted}
      loading={loading}
      columns={columns}
      detailColumns={detail as NpdAppColumn<any>[]}
      filters={[{ key: "company", label: "Company" }, { key: "category", label: "Category" }, { key: "fluteType", label: "Flute" }]}
      searchPlaceholder="Search ERP, item, company…"
      titleOf={(row) => `${s(row.erpItemCode)} · ${s(row.itemName)}`}
      linked={[{
        title: "NPD Item",
        render: (row) => {
          const npd = parentOf(row, npdItems);
          return <NpdAppLinkedList rows={npd ? [npd] : []} empty="NPD item not found." label={(item) => <><b>{s(item.erp)}</b> · {s(item.itemName || item.name)} <span className="text-slate-500">({s(item.customerName)})</span></>} />;
        },
      }]}
    />
  );
}

export const NpdAppPhpItems = () => <PartItems kind="PHP" />;
export const NpdAppPlateItems = () => <PartItems kind="PLATE" />;
