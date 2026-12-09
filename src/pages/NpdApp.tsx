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

export function NpdAppNpdItems() {
  const { npdItems, phpItems, plateItems, loading } = useNpdAppData();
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
    <NpdAppList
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
