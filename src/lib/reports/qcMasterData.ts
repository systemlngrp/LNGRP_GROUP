// Owner, 24-Dec-2026: QC Master Data rows, built on the server (cached) so the page opens fast.
export type QcSource = "NPD" | "Orders / Company" | "Boardline QC" | "Printing QC" | "QC Update" | "Derived" | "Empty / Not Available";
export type QcMasterRow = Record<string, any> & { __id?: string; __isPreview?: boolean; __source: Partial<Record<string, QcSource>> };
type Candidate = [unknown, QcSource];
const text = (value: unknown) => String(value ?? "").trim();
const sourceValue = (...candidates: Candidate[]) => { const selected = candidates.find(([value]) => text(value)); return selected ? { value: text(selected[0]), source: selected[1] } : { value: "", source: "Empty / Not Available" as QcSource }; };

export function buildQcMasterRows(items: any[], orders: any[], companies: any[], boardChecks: any[], printingChecks: any[], qcUpdates: any[]): QcMasterRow[] {
    const companyById = new Map(companies.map((company) => [company.id, company.name]));
    const newest = (a: any, b: any) => text(b.updatedAt || b.updateTimestamp || b.timestamp || b.orderDate).localeCompare(text(a.updatedAt || a.updateTimestamp || a.timestamp || a.orderDate));
    // Owner, 24-Dec-2026: index each list once (newest record per ERP and per item id) instead of
    // scanning every list for every item — that was millions of checks on each refresh.
    const newestIndex = (list: any[], erpOf: (row: any) => string, idOf: (row: any) => string) => {
      const byErp = new Map<string, any>(), byId = new Map<string, any>();
      const keep = (map: Map<string, any>, key: string, row: any) => { if (!key) return; const prev = map.get(key); if (!prev || newest(row, prev) < 0) map.set(key, row); };
      for (const row of list) { keep(byErp, erpOf(row), row); keep(byId, idOf(row), row); }
      return (erp: string, id: string) => { const a = erp ? byErp.get(erp) : undefined, b = id ? byId.get(id) : undefined; return a && b ? (newest(a, b) <= 0 ? a : b) : a || b; };
    };
    const orderOf = newestIndex(orders as any[], (row) => text(row.erp || row.erpCode), (row) => text(row.itemId || row.npdId));
    const boardOf = newestIndex(boardChecks as any[], (row) => text(row.erp || row.erpCode), (row) => text(row.itemId || row.npdId));
    const printingOf = newestIndex(printingChecks as any[], (row) => text(row.erp || row.erpCode), (row) => text(row.itemId || row.npdId));
    const updateOf = newestIndex(qcUpdates as any[], (row) => text(row.erpNo).toLowerCase(), (row) => text(row.npdId));
    const result = items.map((item: any) => {
      const erp = text(item.erp);
      const id = text(item.id);
      const order = orderOf(erp, id);
      const board = boardOf(erp, id);
      const printing = printingOf(erp, id);
      const latestUpdate = updateOf(erp.toLowerCase(), id);
      const cells: Record<string, string | number> = {};
      const sources: Partial<Record<string, QcSource>> = {};
      const put = (column: string, selected: { value: string; source: Source }) => { cells[column] = selected.value; sources[column] = selected.source; };
      put("ERP", sourceValue([item.erp, "NPD"]));
      put("Party Name", sourceValue([order && companyById.get(order.companyId), "Orders / Company"], [item.customer, "NPD"]));
      put("Item Name", sourceValue([item.name, "NPD"]));
      put("Artwork", sourceValue([item.url, "NPD"], [printing?.standardArtwork, "Printing QC"], [board?.printingArtwork, "Boardline QC"]));
      put("Spec", sourceValue([item.artworkUpload || item.artwork || item.spec, "NPD"], [printing?.standardBoxSize, "Printing QC"], [board?.standard, "Boardline QC"]));
      put("Block No.", sourceValue());
      put("Block Location", sourceValue());
      const status = /^(no|inactive|removed|false|0)$/i.test(text(item.status ?? item.active)) || /removed|inactive/i.test(text(item.syncStatus)) ? "Inactive" : "Active";
      put("Status", { value: status, source: "NPD" });
      put("File No.", sourceValue([latestUpdate?.fileNo, "QC Update"]));
      put("Index No", sourceValue([latestUpdate?.indexNo, "QC Update"]));
      put("ZONE NO.", sourceValue([latestUpdate?.zoneNo, "QC Update"]));
      put("Sample No.", sourceValue([latestUpdate?.sampleNo, "QC Update"], [printing?.samplingCheckNo, "Printing QC"], [board?.samplingCheckNo, "Boardline QC"]));
      put("Printing Colour 1", sourceValue([item.printingColour1, "NPD"], [printing?.printingColor1Standard, "Printing QC"], [printing?.colour1Actual, "Printing QC"]));
      put("Printing colour 2", sourceValue([item.printingColour2, "NPD"], [printing?.printingColour2Standard, "Printing QC"], [printing?.colour2Actual, "Printing QC"]));
      put("Composite GSM (+-3%) g", sourceValue([item.gsmLeastCost || item.gsm, "NPD"]));
      put("Individual Layer GSM", sourceValue([[item.l1, item.f1, item.l2, item.f2, item.l3, item.f3].filter((value: unknown) => text(value)).join(" / "), "NPD"]));
      put("CS", sourceValue([printing?.qcMasterCsSpec || printing?.csStandard, "Printing QC"], [item.cuttingSize, "NPD"]));
      put("BS", sourceValue([printing?.qcMasterBsSpec || printing?.bsStandard, "Printing QC"], [item.breadth, "NPD"]));
      put("STACK NORMS", sourceValue([item.stackHeight, "NPD"]));
      put("WEIGHT & PACK DETAILS", sourceValue([item.weightPackDetails, "NPD"], [item.weightAndPackDetails, "NPD"], [item.weightAndPackingDetails, "NPD"], [item.calculatedWeightPerBox, "NPD"], [item.standardWeightGms, "NPD"], [item.materialWeightInsideInOneBox, "NPD"]));
      put("BOX WEIGHT", sourceValue([printing?.boxWeightGrams, "Printing QC"], [item.plateWeight, "NPD"]));
      put("BF", sourceValue([item.bf || item.b3, "NPD"]));
      put("PHP", sourceValue());
      put("BS (PHP)", sourceValue());
      put("ITEM STATUS", sourceValue([item.status || item.active, "NPD"], [order?.status, "Orders / Company"]));
      put("Remarks", sourceValue([item.remarks, "NPD"], [order?.remarks, "Orders / Company"], [board?.boardlineRemarks, "Boardline QC"], [printing?.column40, "Printing QC"]));
      put("sL.nO.", sourceValue());
      put("COLOUR 1", sourceValue([printing?.colour1Actual, "Printing QC"], [item.printingColour1, "NPD"]));
      put("COLOUR 2", sourceValue([printing?.colour2Actual, "Printing QC"], [item.printingColour2, "NPD"]));
      put("Printing colour 3", sourceValue([item.printingColour3, "NPD"], [printing?.printingColour3Standard, "Printing QC"], [printing?.colour3Actual, "Printing QC"]));
      put("COLOUR 3", sourceValue([printing?.colour3Actual, "Printing QC"], [item.printingColour3, "NPD"]));
      const colourCount = [cells["Printing Colour 1"], cells["Printing colour 2"], cells["Printing colour 3"]].filter((c: any) => c && String(c.value ?? c).trim()).length || "";
      put("TOTAL NO. OF COLOURS", { value: String(colourCount), source: colourCount ? "Derived" : "Empty / Not Available" });
      put("Ply", sourceValue([item.ply, "NPD"]));
      put("Flute", sourceValue([item.flute, "NPD"]));
      put("D1", sourceValue());
      put("110", sourceValue());
      return { __id: text(item.id), __erp: erp, __name: text(item.name), __isPreview: Boolean(order || board || printing || latestUpdate), ...cells, __source: sources } as unknown as QcMasterRow;
    });
    return result;
}
