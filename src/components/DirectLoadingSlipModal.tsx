import React, { useMemo, useState } from "react";
import { useTruckLabel } from "../hooks/useTruckLabel";
import type { Company, DispatchPlan, Firm, LoadingSlip, Order, PackingDetail, Truck } from "../types";
import type { OrderCatalogItem } from "../lib/orderItems";
import { buildLinkedLoadingDetailsFromSlip } from "../lib/linkedLoading";
import { normalizeTruckStatus } from "../lib/truckStatus";
import { Select } from "./Select";
import { isFirmOne, isMeghaTrading, isScrapItem } from "../lib/scrapSales";
import { X, Plus, Trash2 } from "lucide-react";

type Props = {
  open: boolean;
  companies: Company[];
  firms: Firm[];
  trucks: Truck[];
  allItems: OrderCatalogItem[];
  plans: DispatchPlan[];
  orders: Order[];
  phpItems: OrderCatalogItem[];
  plateItems: OrderCatalogItem[];
  resolveOrderItem: (order?: Partial<Order> | null) => OrderCatalogItem | undefined;
  /** Last rate per scrap item (item id) on Megha Trading slips, to prefill Rate. */
  lastScrapRates?: Record<string, number>;
  onClose: () => void;
  /** "page": shown inline as a form page (no overlay, Clear instead of Cancel). */
  variant?: "modal" | "page";
  onSave: (payload: {
    slip: LoadingSlip;
    phpDetails: NonNullable<LoadingSlip["phpDetails"]>;
    plateDetails: NonNullable<LoadingSlip["plateDetails"]>;
  }) => Promise<void | boolean> | void | boolean;
};

type Draft = {
  date: string;
  companyId: string;
  firmId: string;
  itemId: string;
  truckId: string;
  manualTruckNo: string;
  loadedQty: number | "";
  rate: number | "";
  packingDetails: PackingDetail[];
  extraItemsQty: number | "";
};

const makePacking = (): PackingDetail => ({ extra: 0, bundles: 0, packSize: 0, quantity: 0 });
const makeDraft = (): Draft => ({
  date: new Date().toISOString().slice(0, 10),
  companyId: "",
  firmId: "",
  itemId: "",
  truckId: "",
  manualTruckNo: "",
  loadedQty: "",
  rate: "",
  packingDetails: [makePacking()],
  extraItemsQty: "",
});

export function DirectLoadingSlipModal({
  open,
  companies,
  firms,
  trucks,
  allItems,
  plans,
  orders,
  phpItems,
  plateItems,
  resolveOrderItem,
  lastScrapRates = {},
  onClose,
  onSave,
  variant = "modal",
}: Props) {
  const isPage = variant === "page";
  const [draft, setDraft] = useState<Draft>(makeDraft());
  const [isSaving, setIsSaving] = useState(false);
  // After a Save with missing details, empty required fields get a red border.
  const [tried, setTried] = useState(false);
  const company = useMemo(() => companies.find((row) => row.id === draft.companyId), [companies, draft.companyId]);
  const firm = useMemo(() => firms.find((row) => row.id === draft.firmId), [firms, draft.firmId]);
  const firmOne = useMemo(() => firms.find((row) => isFirmOne(row)), [firms]);
  // Item Type (owner, 7-Dec-2026): FG | PHP | PLATE | Material; the Item list shows that type only.
  const [itemType, setItemType] = useState<"FG" | "PHP" | "PLATE" | "MATERIAL">("FG");
  const effectiveItemType = itemType;
  // Megha Trading (owner, 7-Dec-2026): any type can be loaded. Scrap-sale rules (Firm 1,
  // scrap items only, Loaded Qty in kg, no packing) apply only when Material is chosen.
  const scrapSale = isMeghaTrading(company?.name) && itemType === "MATERIAL";
  const chooseItemType = (value: "FG" | "PHP" | "PLATE" | "MATERIAL") => {
    if (value === effectiveItemType) return;
    setItemType(value);
    const toScrap = value === "MATERIAL" && isMeghaTrading(company?.name);
    setDraft((prev) => ({ ...prev, itemId: "", rate: "", ...(toScrap ? { firmId: firmOne?.id || prev.firmId, packingDetails: [makePacking()] } : {}) }));
  };
  const selectCompany = (value: string) => {
    const next = companies.find((row) => row.id === value);
    setDraft((prev) => {
      if (!isMeghaTrading(next?.name) || itemType !== "MATERIAL") {
        // Type stays as chosen; an item of another type is cleared.
        const keep = allItems.find((row) => row.id === prev.itemId);
        if (keep && keep.source !== itemType) return { ...prev, companyId: value, itemId: "", rate: "" };
        return { ...prev, companyId: value };
      }
      // Megha Trading with Material: scrap sale (Firm 1, scrap items only, no packing).
      const keepItem = allItems.find((row) => row.id === prev.itemId && isScrapItem(row));
      return { ...prev, companyId: value, firmId: firmOne?.id || prev.firmId, itemId: keepItem ? prev.itemId : "", rate: keepItem ? prev.rate : "", packingDetails: [makePacking()] };
    });
  };
  const firmOptions = useMemo(
    () => [...firms].map((row) => ({ value: row.id, label: row.shortName || row.firmName || row.id }))
      .sort((left, right) => left.label.localeCompare(right.label, undefined, { sensitivity: "base" })),
    [firms]
  );
  const companyOptions = useMemo(
    () =>
      [...companies]
        .sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: "base" }))
        .map((row) => ({
          value: row.id,
          label: row.name,
          searchText: row.name,
        })),
    [companies]
  );
  const sortedItems = useMemo(
    () =>
      [...allItems].sort((left, right) => {
        const nameDiff = left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
        if (nameDiff !== 0) return nameDiff;
        return String(left.erp || "").localeCompare(String(right.erp || ""), undefined, { sensitivity: "base", numeric: true });
      }),
    [allItems]
  );
  const itemOptions = useMemo(
    () =>
      sortedItems.filter((row) => row.source === effectiveItemType && (!scrapSale || isScrapItem(row))).map((row) => ({
        value: row.id,
        label: `${row.name}${row.erp ? ` | ERP ${row.erp}` : ""}${row.source === "MATERIAL" && row.uom ? ` | ${row.uom}` : ""}`,
        searchText: `${row.name} ${row.erp} ${row.source} ${row.companyName}`,
      })),
    [sortedItems, scrapSale, effectiveItemType]
  );
  const item = useMemo(() => allItems.find((row) => row.id === draft.itemId), [allItems, draft.itemId]);
  const availableTrucks = useMemo(
    () => trucks
      .filter((truck) => {
        const isInternal = String(truck.truckType || "").trim().toLowerCase() === "internal";
        const status = normalizeTruckStatus(truck.liveStatus);
        return isInternal && (!status || status === "EMPTY");
      })
      .sort((left, right) => left.truckNo.localeCompare(right.truckNo, undefined, { numeric: true, sensitivity: "base" })),
    [trucks]
  );

  // Truck Number: searchable list of the available trucks, plus "Use <typed>" for a truck
  // that is not in the Truck master (saved in capitals, as before).
  const truckLabel = useTruckLabel();
  const [truckSearch, setTruckSearch] = useState("");
  const truckOptions = useMemo(() => {
    const options = availableTrucks.map((truck) => ({
      value: truck.id,
      label: [truckLabel(truck.truckNo, truck.id), truck.truckType, truck.driverName].map((part) => String(part || "").trim()).filter(Boolean).join(" · "),
      searchText: `${truck.truckNo} ${String(truck.truckNo || "").replace(/\s+/g, "")} ${truck.driverName || ""} ${truck.truckType || ""}`,
    }));
    const typed = truckSearch.trim().toUpperCase().replace(/\s+/g, "");
    if (typed && !availableTrucks.some((truck) => String(truck.truckNo || "").replace(/\s+/g, "").toUpperCase() === typed)) {
      options.push({ value: `typed:${typed}`, label: `Use ${typed} (not in Truck master)`, searchText: truckSearch });
    }
    const manual = String(draft.manualTruckNo || "").trim().toUpperCase();
    if (manual && !draft.truckId && !options.some((option) => option.value === `typed:${manual}`)) {
      options.push({ value: `typed:${manual}`, label: `${manual} (not in Truck master)`, searchText: manual });
    }
    return options;
  }, [availableTrucks, truckSearch, draft.manualTruckNo, draft.truckId]);

  const normalizedPacking = useMemo(
    () =>
      draft.packingDetails
        .map((row) => {
          const bundles = Math.max(0, Number(row.bundles || 0));
          const packSize = Math.max(0, Number(row.packSize || 0));
          return { extra: 0, bundles, packSize, quantity: bundles * packSize } as PackingDetail;
        })
        .filter((row) => row.bundles > 0 || row.packSize > 0 || row.quantity > 0),
    [draft.packingDetails]
  );

  const previewSlip = useMemo<LoadingSlip | null>(() => {
    const truckNoInput = draft.manualTruckNo.trim();
    const matchedTruck = availableTrucks.find((truck) => truck.truckNo.trim().toUpperCase() === truckNoInput.toUpperCase());
    if (!firm || !company || !item || !truckNoInput || !(Number(draft.loadedQty || 0) > 0)) return null;
    return {
      id: "direct-preview",
      slipNo: "",
      date: draft.date,
      truckId: matchedTruck?.id || "",
      truckNo: truckNoInput || undefined,
      loadingSource: "DIRECT",
      firmId: firm.id,
      orderFirmId: firm.id,
      companyId: company.id,
      companyName: company.name,
      lines: [
        {
          dispatchPlanId: "",
          companyId: company.id,
          companyName: company.name,
          itemId: item.id,
          itemName: item.name,
          erpCode: item.erp,
          itemSource: item.source,
          loadedQty: Number(draft.loadedQty || 0),
          rate: draft.rate === "" ? undefined : Number(draft.rate || 0),
          gstRate: Number(item.gstRate || 0) || undefined,
          uom: item.uom || undefined,
        },
      ],
      packingDetails: normalizedPacking,
      extraItemsQty: Number(draft.extraItemsQty || 0) || undefined,
      status: "Active",
      updatedBy: "System User",
      updateTimestamp: new Date().toISOString(),
    };
  }, [firm, company, item, draft, normalizedPacking, availableTrucks]);

  const isFgItem = item?.source === "FG";
  const phpDetails = useMemo(
    () =>
      previewSlip && isFgItem
        ? buildLinkedLoadingDetailsFromSlip({
            slip: previewSlip,
            source: "PHP",
            plans,
            orders,
            resolveOrderItem,
            sourceItems: phpItems,
          })
        : [],
    [previewSlip, isFgItem, plans, orders, resolveOrderItem, phpItems]
  );
  const plateDetails = useMemo(
    () =>
      previewSlip && isFgItem
        ? buildLinkedLoadingDetailsFromSlip({
            slip: previewSlip,
            source: "PLATE",
            plans,
            orders,
            resolveOrderItem,
            sourceItems: plateItems,
          })
        : [],
    [previewSlip, isFgItem, plans, orders, resolveOrderItem, plateItems]
  );

  const setPackingRow = (index: number, patch: Partial<PackingDetail>) => {
    setDraft((prev) => ({
      ...prev,
      packingDetails: prev.packingDetails.map((row, rowIndex) => (rowIndex !== index ? row : { ...row, ...patch })),
    }));
  };

  const handleSave = async () => {
    if (!previewSlip) {
      setTried(true);
      alert("Please select firm, company, item, truck number, and loaded qty.");
      return;
    }
    setIsSaving(true);
    try {
      // onSave returns false when nothing was saved (e.g. a stock alert): keep the entries.
      const saved = await onSave({ slip: previewSlip, phpDetails, plateDetails });
      if (saved !== false) { setDraft(makeDraft()); setTried(false); }
    } finally {
      setIsSaving(false);
    }
  };

  if (!open) return null;

  return (
    <div className={isPage ? "w-full" : "fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"}>
      <div className={isPage ? "flex w-full flex-col overflow-hidden rounded border-2 border-black bg-white" : "flex max-h-[95vh] w-full max-w-5xl flex-col overflow-hidden rounded border-2 border-black bg-white shadow-[10px_10px_0px_0px_rgba(0,0,0,1)]"}>
        <div className={isPage ? "hidden" : "flex items-center justify-between border-b-2 border-black bg-blue-900 px-6 py-4 text-white"}>
          <div>
            <h3 className="text-lg font-black uppercase">Direct Loading Slip</h3>
          </div>
          <button type="button" onClick={onClose}>
            <X size={22} />
          </button>
        </div>

        <div className={isPage ? "space-y-6 p-3 sm:p-6" : "space-y-6 overflow-y-auto p-6"}>
          <div className="space-y-4 overflow-hidden rounded border-2 border-blue-700 bg-blue-50 p-2 sm:p-4">
            <div className="-mx-2 -mt-2 mb-1 bg-blue-700 px-3 py-1.5 text-xs font-black uppercase tracking-wide text-white sm:-mx-4 sm:-mt-4">Slip Details</div>
            <table data-form-grid="true" className="w-full border-collapse border border-blue-700 bg-white">
              <tbody>
                <tr className="border-b border-black">
                  <td colSpan={2} className="p-3 align-top">
                    {field(
                      "Firm",
                      <Select
                        options={firmOptions}
                        value={draft.firmId}
                        onChange={(value) => setDraft((prev) => ({ ...prev, firmId: value }))}
                        placeholder="Select Firm"
                        disabled={scrapSale && Boolean(firmOne)}
                      />,
                      true,
                      tried && !draft.firmId
                    )}
                  </td>
                </tr>
                <tr className="divide-x divide-black border-b border-black">
                  <td className="w-1/2 p-3 align-top">
                    {field(
                      "Date",
                      <input
                        type="date"
                        value={draft.date}
                        onChange={(e) => setDraft((prev) => ({ ...prev, date: e.target.value }))}
                        className="w-full rounded border border-black px-3 py-2 text-sm"
                      />
                    )}
                  </td>
                  <td className="w-1/2 p-3 align-top">
                    {field(
                      "Company",
                      <Select
                        options={companyOptions}
                        value={draft.companyId}
                        onChange={selectCompany}
                        placeholder="Select Company"
                      />,
                      true,
                      tried && !draft.companyId
                    )}
                  </td>
                </tr>
                <tr className="divide-x divide-black">
                  <td className="w-1/2 p-3 align-top">
                    {field(
                      "Item",
                      <>
                      <div className="mb-2 grid grid-cols-4 gap-1 sm:flex sm:flex-wrap">
                        {([["FG", "FG"], ["PHP", "PHP"], ["PLATE", "PLATE"], ["MATERIAL", "Material"]] as const).map(([value, label]) => (
                          <button
                            key={value}
                            type="button"
                            disabled={false}
                            onClick={() => chooseItemType(value)}
                            className={`rounded border-2 px-3 py-1.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-40 ${effectiveItemType === value ? ({ FG: "border-indigo-700 bg-indigo-700", PHP: "border-teal-700 bg-teal-600", PLATE: "border-purple-700 bg-purple-600", MATERIAL: "border-amber-600 bg-amber-500" } as const)[value] + " text-white" : "border-black bg-white text-black"}`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <Select
                        options={itemOptions}
                        value={draft.itemId}
                        onChange={(value) => {
                          const selectedItem = sortedItems.find((row) => row.id === value);
                          setDraft((prev) => ({
                            ...prev,
                            itemId: value,
                            rate: (scrapSale && lastScrapRates[value]) || (selectedItem?.rate ?? ""),
                          }));
                        }}
                        placeholder={`Select ${effectiveItemType === "MATERIAL" ? "Material" : effectiveItemType} Item`}
                        disabled={false}
                      />
                      </>,
                      true,
                      tried && !draft.itemId
                    )}
                  </td>
                  <td className="w-1/2 p-3 align-top">
                    {field(
                      "Truck Number",
                      <Select
                        options={truckOptions}
                        value={draft.truckId || (draft.manualTruckNo ? `typed:${draft.manualTruckNo}` : "")}
                        onChange={(value) => {
                          if (!value) { setDraft((prev) => ({ ...prev, truckId: "", manualTruckNo: "" })); return; }
                          if (value.startsWith("typed:")) { setDraft((prev) => ({ ...prev, truckId: "", manualTruckNo: value.slice(6) })); return; }
                          const truck = availableTrucks.find((row) => row.id === value);
                          setDraft((prev) => ({ ...prev, truckId: value, manualTruckNo: truck?.truckNo || "" }));
                        }}
                        onInputChange={setTruckSearch}
                        placeholder="Search / type Truck Number"
                        noOptionsMessage="Type the truck number"
                      />,
                      true,
                      tried && !String(draft.manualTruckNo || "").trim() && !draft.truckId
                    )}
                  </td>
                </tr>
              </tbody>
            </table>

            <div className="grid grid-cols-1 gap-4 rounded border-2 border-emerald-600 bg-emerald-50 p-3 md:grid-cols-2">
              <div>
                {field(
                  "Loaded Qty",
                  <input
                    type="number"
                    min={0}
                    value={draft.loadedQty}
                    onChange={(e) => setDraft((prev) => ({ ...prev, loadedQty: e.target.value === "" ? "" : Number(e.target.value) }))}
                    className="w-full rounded border-2 border-black bg-yellow-100 px-3 py-2 text-sm font-bold"
                  />,
                  true,
                  tried && !(Number(draft.loadedQty) > 0)
                )}
              </div>
              <div>
                {field(
                  "Rate",
                  <input
                    type="number"
                    min={0}
                    step="0.00001"
                    value={draft.rate}
                    onChange={(e) => setDraft((prev) => ({ ...prev, rate: e.target.value === "" ? "" : Number(e.target.value) }))}
                    className="w-full rounded border-2 border-black bg-white px-3 py-2 text-sm"
                  />
                )}
              </div>
            </div>
          </div>

          {scrapSale ? <div className="rounded border border-black bg-amber-50 p-3 text-xs font-bold">Scrap sale to Megha Trading: Firm 1 only, Loaded Qty in kg, no packing details.</div> : null}
          <div className={scrapSale ? "hidden" : "rounded border-2 border-orange-500 bg-orange-50 p-4"}>
            <div className="mb-3 flex items-center justify-between">
              <h4 className="text-sm font-black uppercase text-orange-800">Packing Details</h4>
              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, packingDetails: [...prev.packingDetails, makePacking()] }))}
                className="rounded border border-blue-800 bg-blue-600 px-3 py-1 text-[10px] font-black uppercase text-white hover:bg-blue-700"
              >
                <Plus size={12} className="inline" /> Add Row
              </button>
            </div>
            <table className="min-w-full border-collapse border border-black bg-white">
              <thead className="sticky top-0 z-30 bg-blue-700 text-white">
                <tr className="divide-x divide-black">
                  <th className="px-3 py-2 text-left text-[10px] font-black uppercase">Bundles</th>
                  <th className="px-3 py-2 text-left text-[10px] font-black uppercase">Pack Size</th>
                  <th className="px-3 py-2 text-left text-[10px] font-black uppercase">Quantity</th>
                  <th className="px-3 py-2 text-left text-[10px] font-black uppercase">Action</th>
                </tr>
              </thead>
              <tbody>
                {draft.packingDetails.map((row, index) => (
                  <tr key={index} className="divide-x divide-black border-t border-black">
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        min={0}
                        value={Number(row.bundles || 0) || ""}
                        onChange={(e) => setPackingRow(index, { bundles: Number(e.target.value || 0) })}
                        className="w-full rounded border border-black px-2 py-1 text-sm"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        min={0}
                        value={Number(row.packSize || 0) || ""}
                        onChange={(e) => setPackingRow(index, { packSize: Number(e.target.value || 0) })}
                        className="w-full rounded border border-black px-2 py-1 text-sm"
                      />
                    </td>
                    <td className="px-3 py-2 text-sm font-bold text-emerald-700">
                      {(Number(row.bundles || 0) * Number(row.packSize || 0)).toLocaleString()}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            packingDetails:
                              prev.packingDetails.length === 1
                                ? [makePacking()]
                                : prev.packingDetails.filter((_, rowIndex) => rowIndex !== index),
                          }))
                        }
                        className="text-red-700"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-4 max-w-xs">
              {field(
                "Extra Items Qty",
                <input
                  type="number"
                  min={0}
                  value={draft.extraItemsQty}
                  onChange={(e) => setDraft((prev) => ({ ...prev, extraItemsQty: e.target.value === "" ? "" : Number(e.target.value) }))}
                  className="w-full rounded border border-black px-3 py-2 text-sm"
                />
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end border-t-2 border-black bg-slate-50 px-3 py-3 sm:px-6 sm:py-4">
          <div className={isPage ? "flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row sm:gap-3" : "flex gap-3"}>
            <button type="button" onClick={isPage ? () => setDraft(makeDraft()) : onClose} disabled={isSaving} className="rounded border border-black bg-white px-4 py-2 text-xs font-black uppercase disabled:opacity-50">
              {isPage ? "Clear" : "Cancel"}
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={isSaving || !previewSlip}
              className="rounded border border-black bg-emerald-600 px-4 py-2 text-xs font-black uppercase text-white disabled:opacity-50"
            >
              {isSaving ? "Saving..." : "Save"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function field(label: string, control: React.ReactNode, required = false, invalid = false) {
  return (
    <div className="space-y-1">
      <label className={`text-[10px] font-black uppercase ${invalid ? "text-red-700" : "text-blue-900"}`}>
        {label}
        {required ? <span className="text-red-600"> *</span> : null}
      </label>
      <div className={invalid ? "rounded ring-2 ring-red-600" : undefined}>{control}</div>
    </div>
  );
}
