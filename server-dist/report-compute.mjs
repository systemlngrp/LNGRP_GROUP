// src/lib/orderItems.ts
function normalizeOrderItemSource(value) {
  const normalized2 = String(value || "").trim().toUpperCase();
  if (normalized2 === "PHP") return "PHP";
  if (normalized2 === "PLATE") return "PLATE";
  if (normalized2 === "MATERIAL") return "MATERIAL";
  return "FG";
}
function getOrderItemCompositeKey(source, itemId) {
  return `${normalizeOrderItemSource(source)}::${String(itemId || "").trim()}`;
}
var toFiniteNumber = (value) => {
  const numberValue3 = Number(value);
  return Number.isFinite(numberValue3) ? numberValue3 : void 0;
};
function normalizeOrderCatalogItem(row, source) {
  const normalizedSource = normalizeOrderItemSource(source);
  const id = String(
    row?.id || row?.npdId || row?.itemId || row?.materialId || row?.erpItemCode || row?.masterItemNameErpCode || ""
  ).trim();
  if (!id) return null;
  const name = String(
    row?.name || row?.itemName || row?.masterItemNameErpCode || row?.erpItemCode || row?.erp || row?.erpCode || ""
  ).trim();
  const erp = String(
    row?.erp ?? row?.erpCode ?? row?.erpItemCode ?? row?.masterItemNameErpCode ?? ""
  ).trim();
  const companyName = String(
    row?.customerName || row?.customer || row?.companyName || row?.company || ""
  ).trim();
  return {
    id,
    source: normalizedSource,
    name: name || erp || id,
    erp,
    companyName,
    rate: toFiniteNumber(row?.rate),
    gstRate: toFiniteNumber(row?.gstRate),
    uom: String(row?.uom || "").trim() || void 0,
    boxType: String(row?.boxType || "").trim() || void 0,
    raw: row
  };
}
function normalizeOrderRecord(order) {
  return {
    ...order,
    itemSource: normalizeOrderItemSource(order?.itemSource)
  };
}

// src/lib/orderItemCatalog.ts
var getLookupKeys = (source, row) => {
  const normalizedSource = normalizeOrderItemSource(source);
  const keys = [
    row?.id,
    row?.itemId,
    row?.npdId,
    row?.phpId,
    row?.plateId,
    row?.materialId,
    row?.raw?.id,
    row?.raw?.itemId,
    row?.raw?.npdId,
    row?.raw?.phpId,
    row?.raw?.plateId,
    row?.raw?.materialId
  ];
  return [...new Set(keys.map((value) => String(value || "").trim()).filter(Boolean))].map(
    (value) => getOrderItemCompositeKey(normalizedSource, value)
  );
};
function createOrderItemCatalog({ fgRows, phpRows, plateRows, materialRows }) {
  const itemsBySource = {
    FG: fgRows.map((row) => normalizeOrderCatalogItem(row, "FG")).filter(Boolean),
    PHP: phpRows.map((row) => normalizeOrderCatalogItem(row, "PHP")).filter(Boolean),
    PLATE: plateRows.map((row) => normalizeOrderCatalogItem(row, "PLATE")).filter(Boolean),
    MATERIAL: materialRows.map((row) => normalizeOrderCatalogItem(row, "MATERIAL")).filter(Boolean)
  };
  const itemMap = (() => {
    const map = /* @__PURE__ */ new Map();
    Object.keys(itemsBySource).forEach((source) => {
      itemsBySource[source].forEach((item) => {
        getLookupKeys(source, item).forEach((key6) => {
          if (!map.has(key6)) {
            map.set(key6, item);
          }
        });
      });
    });
    return map;
  })();
  const findItem = (source, itemId) => {
    const normalizedSource = normalizeOrderItemSource(source);
    const normalizedItemId = String(itemId || "").trim();
    if (!normalizedItemId) return void 0;
    return itemMap.get(getOrderItemCompositeKey(normalizedSource, normalizedItemId));
  };
  const erpIndexBySource = /* @__PURE__ */ new Map();
  const getErpIndex = (source) => {
    let index = erpIndexBySource.get(source);
    if (!index) {
      index = /* @__PURE__ */ new Map();
      for (const item of itemsBySource[source] || []) {
        const raw = item.raw || {};
        for (const value of [item.erp, raw.erpCode, raw.erpItemCode, raw.masterItemNameErpCode]) {
          const key6 = String(value || "").trim().toLowerCase();
          if (key6 && !index.has(key6)) index.set(key6, item);
        }
      }
      erpIndexBySource.set(source, index);
    }
    return index;
  };
  const findItemAcrossSources = (itemId, preferredSource, erpCode) => {
    const normalizedItemId = String(itemId || "").trim();
    const normalizedErp = String(erpCode || "").trim().toLowerCase();
    const orderedSources = [preferredSource, "FG", "PHP", "PLATE", "MATERIAL"].map((source) => normalizeOrderItemSource(source)).filter((source, index, arr) => arr.indexOf(source) === index);
    if (normalizedItemId) {
      for (const source of orderedSources) {
        const match = findItem(source, normalizedItemId);
        if (match) return match;
      }
    }
    if (normalizedErp) {
      for (const source of orderedSources) {
        const match = getErpIndex(source).get(normalizedErp);
        if (match) return match;
      }
    }
    return void 0;
  };
  const resolveOrderItem = (order) => {
    if (!order) return void 0;
    const normalizedOrder = normalizeOrderRecord(order);
    const lookupCandidates = [
      normalizedOrder.itemId,
      normalizedOrder.itemSource === "FG" ? normalizedOrder.npdId : ""
    ];
    for (const candidate of lookupCandidates) {
      const match = findItem(normalizedOrder.itemSource, String(candidate || ""));
      if (match) return match;
    }
    return void 0;
  };
  return {
    fgItems: itemsBySource.FG,
    phpItems: itemsBySource.PHP,
    plateItems: itemsBySource.PLATE,
    materialItems: itemsBySource.MATERIAL,
    allItems: Object.values(itemsBySource).flat().sort(
      (left, right) => `${left.source} ${left.name}`.localeCompare(`${right.source} ${right.name}`, void 0, { sensitivity: "base" })
    ),
    itemsBySource,
    itemMap,
    findItem,
    findItemAcrossSources,
    resolveOrderItem
  };
}

// src/lib/rapcRanges.ts
var RAPC_RANGE_SEED_ROWS = [
  [1100, 1103, 1100],
  [1104, 1125, 1125],
  [1126, 1128, 1125],
  [1129, 1150, 1150],
  [1151, 1153, 1150],
  [1154, 1175, 1175],
  [1176, 1178, 1175],
  [1179, 1200, 1200],
  [1201, 1203, 1200],
  [1203, 1225, 1225],
  [1225, 1228, 1225],
  [1229, 1250, 1250],
  [1251, 1253, 1250],
  [1254, 1275, 1275],
  [1276, 1278, 1275],
  [1279, 1300, 1300],
  [1301, 1303, 1300],
  [1304, 1325, 1325],
  [1326, 1328, 1325],
  [1329, 1350, 1350],
  [1351, 1353, 1350],
  [1354, 1375, 1375],
  [1376, 1378, 1375],
  [1379, 1400, 1400],
  [1401, 1403, 1400],
  [1404, 1425, 1425],
  [1426, 1428, 1425],
  [1429, 1450, 1450],
  [1451, 1453, 1450],
  [1454, 1475, 1475],
  [1476, 1478, 1475],
  [1479, 1500, 1500],
  [1501, 1503, 1500],
  [1504, 1525, 1525],
  [1525, 1528, 1525],
  [1529, 1550, 1550],
  [1551, 1553, 1550],
  [1554, 1575, 1575],
  [1576, 1578, 1575],
  [1579, 1600, 1600],
  [1600, 1603, 1600],
  [1604, 1625, 1625],
  [1626, 1628, 1625],
  [1629, 1650, 1650],
  [1651, 1653, 1650],
  [1654, 1675, 1675],
  [1676, 1678, 1675],
  [1679, 1700, 1700],
  [1701, 1703, 1700],
  [1704, 1725, 1725],
  [1726, 1728, 1725],
  [1729, 1750, 1750],
  [1751, 1753, 1750],
  [1754, 1775, 1775],
  [1775, 1778, 1775],
  [1779, 1800, 1800],
  [1801, 1803, 1800],
  [1804, 1825, 1825],
  [1826, 1828, 1825],
  [1829, 1850, 1850],
  [1851, 1853, 1850],
  [1854, 1875, 1875],
  [1876, 1878, 1875],
  [1879, 1900, 1900],
  [1901, 1903, 1900],
  [1904, 1925, 1925],
  [1926, 1928, 1925],
  [1929, 1950, 1950],
  [1951, 1953, 1950],
  [1954, 1975, 1975],
  [1976, 1978, 1975],
  [1979, 2e3, 2e3],
  [2001, 2003, 2e3],
  [2004, 2025, 2025],
  [2026, 2028, 2025],
  [2029, 2050, 2050],
  [2051, 2053, 2050],
  [2054, 2075, 2075],
  [2076, 2078, 2075],
  [2079, 2100, 2100],
  [2101, 2103, 2100],
  [214, 2125, 2125],
  [2126, 2128, 2125],
  [2129, 2150, 2150],
  [2151, 2153, 2150],
  [2154, 2175, 2175],
  [2176, 2178, 2175],
  [2179, 2203, 2200],
  [2204, 2230, 2225],
  [0, 1099, 100],
  [2231, 5e3, 200]
];
function buildSeedRapcRanges() {
  const timestamp = (/* @__PURE__ */ new Date()).toISOString();
  return RAPC_RANGE_SEED_ROWS.map(([from, to, rapcRange], index) => ({
    id: `rapc-range-seed-${index + 1}`,
    from,
    to,
    rapcRange,
    updatedBy: "System Seed",
    updateTimestamp: timestamp
  }));
}
function getEffectiveRapcRanges(ranges) {
  return ranges.length > 0 ? ranges : buildSeedRapcRanges();
}

// src/lib/materialNumbering.ts
var DEFAULT_NUMBER_START = 1;
function normalizeStartNumber(value, fallback = DEFAULT_NUMBER_START) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
function extractNumericSequence(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return 0;
  const parsed = Number(digits);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}
function getNextReelNumber(values, configuredStart) {
  const start = normalizeStartNumber(configuredStart);
  const width = String(start).length;
  const highest = values.reduce((max, value) => {
    const digits = String(value ?? "").replace(/\D/g, "");
    if (!digits || digits.length > width) return max;
    return Math.max(max, extractNumericSequence(digits));
  }, 0);
  return Math.max(start, highest + 1);
}
function formatOurReelNo(value) {
  return String(Math.max(1, Math.floor(Number(value) || 1))).padStart(5, "0");
}

// src/lib/materialMovement.ts
function round2(value) {
  return Number((Number(value) || 0).toFixed(2));
}
var OPENING_REEL_MATERIAL_IN_ID = "OPENING";
function normalizeReference(value) {
  return String(value || "").trim().toLowerCase();
}
function isOpeningReelPackingSlip(slip) {
  return normalizeReference(slip.materialInId) === normalizeReference(OPENING_REEL_MATERIAL_IN_ID);
}
function isActiveReelMaterial(material) {
  return Boolean(
    material && normalizeReference(material.type) === "reel" && normalizeReference(material.active || "Yes") !== "no"
  );
}
function calculateMaterialIssueAmount(qty, rate) {
  return round2(round2(qty) * round2(rate));
}
function getMaterialInLineRate(line) {
  const invoiceRate = Number(line.invoiceRate || 0);
  if (invoiceRate > 0) return invoiceRate;
  const poRate = Number(line.poRate || 0);
  if (poRate > 0) return poRate;
  const rate = Number(line.rate || 0);
  if (rate > 0) return rate;
  const actualQty = Number(line.actualQty || 0);
  const actualValue = Number(line.actualValue || 0);
  return actualQty > 0 && actualValue > 0 ? actualValue / actualQty : 0;
}
function resolveMaterialIssueRate(materialId, materials, materialIn, qty, options) {
  const material = materials.find((entry) => entry.id === materialId);
  const firmId = String(options?.firmId || "").trim();
  const firmOpening = firmId ? options?.firmOpenings?.find(
    (opening) => opening.materialId === materialId && String(opening.firmId || "").trim() === firmId
  ) : void 0;
  const openingRate = round2(Number(firmOpening?.openingRate ?? material?.openingRate ?? 0));
  const latestPurchaseLine = materialIn.filter((entry) => !firmId || String(entry.firmId || "").trim() === firmId).flatMap(
    (entry) => entry.lines.filter((line) => line.lineType !== "Service" && line.itemId === materialId).map((line) => ({
      line,
      time: new Date(entry.timestamp || entry.date || 0).getTime() || 0
    }))
  ).sort((a, b) => b.time - a.time)[0]?.line;
  const lastPurchaseRate = latestPurchaseLine ? round2(getMaterialInLineRate(latestPurchaseLine)) : 0;
  const effectiveOpeningRate = options?.useLatestRateAsOpeningRate && lastPurchaseRate > 0 ? lastPurchaseRate : openingRate;
  const rate = lastPurchaseRate > 0 ? lastPurchaseRate : openingRate;
  const effectiveRate = options?.useLatestRateAsOpeningRate ? effectiveOpeningRate : rate;
  return {
    lastPurchaseRate,
    openingRate: effectiveOpeningRate,
    rate: effectiveRate,
    amount: calculateMaterialIssueAmount(qty, effectiveRate)
  };
}
function getMaterialLoadedQtyByMaterial(slips, options = {}) {
  const map = /* @__PURE__ */ new Map();
  slips.forEach((slip) => {
    if (/cancel/i.test(String(slip.status || ""))) return;
    if (options.excludeSlipId && slip.id === options.excludeSlipId) return;
    const firmId = String(slip.firmId || "").trim();
    if (options.firmId && firmId !== options.firmId) return;
    const date = String(slip.date || "").slice(0, 10);
    if (options.fromDate && date < options.fromDate) return;
    if (options.toDate && date > options.toDate) return;
    (slip.lines || []).forEach((line) => {
      if (String(line.itemSource || "").toUpperCase() !== "MATERIAL") return;
      const materialId = String(line.itemId || "").trim();
      const qty = Number(line.loadedQty || 0);
      if (!materialId || !(qty > 0)) return;
      const byFirm = map.get(materialId) || /* @__PURE__ */ new Map();
      byFirm.set(firmId, (byFirm.get(firmId) || 0) + qty);
      map.set(materialId, byFirm);
    });
  });
  return map;
}

// src/lib/reelStock.ts
function round22(value) {
  return Number(Number(value || 0).toFixed(2));
}
function getAgeDays(dateStr) {
  if (!dateStr) return 0;
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return 0;
  const today = /* @__PURE__ */ new Date();
  today.setHours(0, 0, 0, 0);
  date.setHours(0, 0, 0, 0);
  return Math.max(0, Math.floor((today.getTime() - date.getTime()) / (1e3 * 60 * 60 * 24)));
}
function getLineRate(line, material) {
  return Number(line?.invoiceRate ?? line?.poRate ?? line?.rate ?? material?.openingRate ?? 0);
}
function isOpeningMrrNo(value) {
  const normalizedValue = String(value ?? "").trim().toLowerCase();
  return normalizedValue === "1" || normalizedValue === "opening";
}
function buildReelStockRows({
  materials,
  materialIn,
  packingSlips,
  issueReelLines,
  returnReelLines,
  firms = [],
  unitOneFirm = null,
  suppliers = [],
  includeMaterialIn = () => true,
  includeIssueLine = () => true,
  includeReturnLine = () => true,
  ourReelNoStartNumber = 1
}) {
  const materialMap = new Map(materials.map((material) => [material.id, material]));
  const materialInMap = new Map(materialIn.filter(includeMaterialIn).map((entry) => [entry.id, entry]));
  const supplierMap = new Map(suppliers.map((supplier) => [supplier.id, supplier]));
  const firmMap = new Map(firms.map((firm) => [firm.id, firm]));
  const filteredIssueLines = issueReelLines.filter(includeIssueLine);
  const filteredReturnLines = returnReelLines.filter(includeReturnLine);
  const issueLinesByPackingSlipId = /* @__PURE__ */ new Map();
  filteredIssueLines.forEach((line) => {
    const key6 = String(line.packingSlipId || "");
    if (!key6) return;
    const rows2 = issueLinesByPackingSlipId.get(key6) || [];
    rows2.push(line);
    issueLinesByPackingSlipId.set(key6, rows2);
  });
  const returnLinesByPackingSlipId = /* @__PURE__ */ new Map();
  filteredReturnLines.forEach((line) => {
    const key6 = String(line.packingSlipId || "");
    if (!key6) return;
    const rows2 = returnLinesByPackingSlipId.get(key6) || [];
    rows2.push(line);
    returnLinesByPackingSlipId.set(key6, rows2);
  });
  const getRelatedLines = (map, keys) => {
    const rows2 = [];
    const seen = /* @__PURE__ */ new Set();
    keys.forEach((key6) => {
      if (seen.has(key6)) return;
      seen.add(key6);
      rows2.push(...map.get(key6) || []);
    });
    return rows2;
  };
  const firstOpeningReelNo = getNextReelNumber(packingSlips.map((slip) => slip.ourReelNo), ourReelNoStartNumber);
  const explicitOpeningMaterialIds = new Set(
    packingSlips.filter(isOpeningReelPackingSlip).map((slip) => slip.materialId)
  );
  const openingRows = materials.filter((material) => isActiveReelMaterial(material) && Number(material.openingQty || 0) > 0 && !explicitOpeningMaterialIds.has(material.id)).map((material, index) => {
    const openingQty = round22(Number(material.openingQty || 0));
    const openingRate = round22(Number(material.openingRate || 0));
    const relatedIssueLines = getRelatedLines(issueLinesByPackingSlipId, [material.id, `opening-${material.id}`]);
    const relatedReturnLines = getRelatedLines(returnLinesByPackingSlipId, [material.id, `opening-${material.id}`]);
    const issuedWeight = round22(relatedIssueLines.reduce((sum, line) => sum + Number(line.weightKg || 0), 0));
    const returnedWeight = round22(relatedReturnLines.reduce((sum, line) => sum + Number(line.weightKg || 0), 0));
    const netIssuedWeight = round22(issuedWeight - returnedWeight);
    const availableWeight = round22(Math.max(0, openingQty + returnedWeight - issuedWeight));
    return {
      slipId: material.id,
      materialId: material.id,
      mrrDate: "2026-06-06",
      mrrNo: "Opening",
      ourReelNo: formatOurReelNo(firstOpeningReelNo + index),
      erp: String(material.erpCode || ""),
      itemName: String(material.name || ""),
      firmId: String(unitOneFirm?.id || material.firmId || ""),
      firmName: String(unitOneFirm?.firmName || firmMap.get(String(material.firmId || ""))?.firmName || "Unassigned"),
      supplierName: "-",
      gsm: Number(material.gsm || 0),
      size: Number(material.size || 0),
      bf: Number(material.bf || 0),
      issuedWeight,
      returnedWeight,
      netIssuedWeight,
      availableWeight,
      mrrQty: 0,
      openingQty,
      rate: availableWeight > 0 ? openingRate : 0,
      valuation: availableWeight > 0 ? round22(availableWeight * openingRate) : 0,
      ageDays: 0,
      isOpening: true
    };
  });
  const mrrRows = packingSlips.filter((slip) => {
    const material = materialMap.get(slip.materialId);
    return isActiveReelMaterial(material) && (materialInMap.has(slip.materialInId) || isOpeningReelPackingSlip(slip));
  }).map((slip) => {
    const material = materialMap.get(slip.materialId);
    const receipt = materialInMap.get(slip.materialInId);
    const firmId = String(unitOneFirm?.id || slip.firmId || receipt?.firmId || "").trim();
    const supplier = isOpeningReelPackingSlip(slip) ? supplierMap.get(String(slip.supplierId || "")) : receipt ? supplierMap.get(receipt.supplierId) : void 0;
    const receiptLine = receipt?.lines.find((line) => line.id === slip.materialLineId) || receipt?.lines.find((line) => line.itemId === slip.materialId);
    const relatedIssueLines = getRelatedLines(issueLinesByPackingSlipId, [slip.id]);
    const relatedReturnLines = getRelatedLines(returnLinesByPackingSlipId, [slip.id]);
    const issuedWeight = relatedIssueLines.reduce((sum, line) => sum + Number(line.weightKg || 0), 0);
    const returnedWeight = relatedReturnLines.reduce((sum, line) => sum + Number(line.weightKg || 0), 0);
    const reelQty = round22(Number(slip.weightKg || 0));
    const netIssuedWeight = round22(issuedWeight - returnedWeight);
    const availableWeight = round22(Math.max(0, reelQty + returnedWeight - issuedWeight));
    const mrrNo = isOpeningReelPackingSlip(slip) ? "Opening" : receipt?.transactionNo || "";
    const isOpening = isOpeningReelPackingSlip(slip) || isOpeningMrrNo(mrrNo);
    const rate = availableWeight > 0 ? round22(isOpeningReelPackingSlip(slip) ? Number(slip.openingRate || material?.openingRate || 0) : getLineRate(receiptLine, material)) : 0;
    return {
      slipId: slip.id,
      materialId: slip.materialId,
      mrrDate: isOpening ? "" : receipt?.date || "",
      mrrNo,
      ourReelNo: slip.ourReelNo || "",
      erp: String(material?.erpCode || ""),
      itemName: String(material?.name || ""),
      firmId,
      firmName: String(unitOneFirm?.firmName || firmMap.get(firmId)?.firmName || "Unassigned"),
      supplierName: isOpeningReelPackingSlip(slip) ? supplier?.name || "-" : supplier?.name || "",
      gsm: Number(material?.gsm || 0),
      size: Number(material?.size || 0),
      bf: Number(material?.bf || 0),
      issuedWeight: round22(issuedWeight),
      returnedWeight: round22(returnedWeight),
      netIssuedWeight,
      availableWeight,
      mrrQty: isOpening ? 0 : reelQty,
      openingQty: isOpening ? reelQty : 0,
      rate,
      valuation: availableWeight > 0 ? round22(availableWeight * rate) : 0,
      ageDays: getAgeDays(receipt?.date),
      isOpening
    };
  }).sort((a, b) => {
    const dateDiff = new Date(b.mrrDate || 0).getTime() - new Date(a.mrrDate || 0).getTime();
    if (dateDiff !== 0) return dateDiff;
    return a.ourReelNo.localeCompare(b.ourReelNo);
  });
  return [...openingRows, ...mrrRows];
}

// src/lib/utils.ts
var takeUpFactorMap = {
  A: 1.5,
  B: 1.35,
  C: 1.42,
  E: 1.26,
  "B+C": 1.38,
  "B+E": 1.3
};
function calculateTakeUpFactor(flute) {
  if (!flute) return "";
  const normalized2 = flute.toUpperCase().trim().replace(/\s+/g, "");
  return takeUpFactorMap[normalized2] ?? "";
}
function formatDate(value) {
  if (!value) return "-";
  if (typeof value === "string") {
    const dateOnly = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/);
    if (dateOnly) {
      const [, year, month, day] = dateOnly;
      const localDate = new Date(Number(year), Number(month) - 1, Number(day));
      if (localDate.getFullYear() === Number(year) && localDate.getMonth() === Number(month) - 1 && localDate.getDate() === Number(day)) return `${day}-${month}-${year}`;
      return "-";
    }
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return `${String(date.getDate()).padStart(2, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${date.getFullYear()}`;
}

// src/lib/productionCalculations.ts
var numberValue = (value) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};
function calculateProductionTakeUpFactor(flute) {
  const factor = calculateTakeUpFactor(String(flute ?? ""));
  return factor === "" ? 0 : factor;
}
function calculateProductionReel(input) {
  const breadth = numberValue(input.breadth);
  const height = numberValue(input.height);
  const ups = numberValue(input.ups);
  const idToOd = numberValue(input.idToOd);
  return breadth === 0 ? height * ups : (breadth + height) * ups + (idToOd * ups + 16);
}

// src/lib/internalUps.ts
function calculateInternalUps(rapcForSingleBox) {
  const rapcValue = Number(rapcForSingleBox);
  if (!Number.isFinite(rapcValue) || rapcValue <= 0) return void 0;
  return Math.floor(1320 / rapcValue);
}
function round23(value) {
  return Math.round(value * 100) / 100;
}
function positiveNumber(...values) {
  for (const value of values) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
  }
  return 0;
}
function calculateProductionRapc(input) {
  const breadth = positiveNumber(input.breadth);
  const height = positiveNumber(input.height);
  const ups = positiveNumber(input.ups);
  if (ups <= 0) return void 0;
  const ply = Number(input.ply || 0);
  const idToOd = ply === 3 ? 6 : ply === 5 ? 10 : 0;
  const rapc = calculateProductionReel({ breadth, height, ups, idToOd });
  return Number.isFinite(rapc) && rapc > 0 ? round23(rapc) : void 0;
}
function calculateInternalRapc(item) {
  const savedInternalUps = Number(item.internalUps);
  const internalUps = Number.isFinite(savedInternalUps) && savedInternalUps > 0 ? savedInternalUps : calculateInternalUps(item.rapcForSingleBox);
  return calculateProductionRapc({ ...item, ups: internalUps });
}

// src/lib/reports/paperRequirement.ts
var KG_CONVERSION_FACTOR = 1e9;
function parseAppDate(value) {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  const onlyDate = trimmed.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(onlyDate)) {
    const [year, month, day] = onlyDate.split("-").map(Number);
    const date = new Date(year, month - 1, day);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
function normalizeDate(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}
function round24(value) {
  return Number(Number(value || 0).toFixed(2));
}
function makeKey(rapcRange, gsm) {
  return `${rapcRange}__${gsm}`;
}
function parseKey(key6) {
  const [rapcRangeRaw, gsmRaw] = key6.split("__");
  return { rapcRange: rapcRangeRaw === "Unmapped" ? "Unmapped" : Number(rapcRangeRaw || 0), gsm: Number(gsmRaw || 0) };
}
function resolveRapcValue(input, ranges) {
  if (!Number.isFinite(input) || input <= 0) return "Unmapped";
  const match = getEffectiveRapcRanges(ranges).find((row) => input >= Number(row.from || 0) && input <= Number(row.to || 0));
  return match ? Number(match.rapcRange || 0) : "Unmapped";
}
function getMaterialRapcInput(material) {
  const rapc = Number(material?.rapc || 0);
  if (rapc > 0) return rapc;
  const size = Number(material?.size || 0);
  return size > 0 ? size * 10 : 0;
}
function addToMap(map, row, qty) {
  if (!row.gsm || !Number.isFinite(row.gsm) || !Number.isFinite(qty) || qty === 0) return;
  const key6 = makeKey(row.rapcRange, row.gsm);
  map.set(key6, (map.get(key6) || 0) + qty);
}
function firstPositiveNumber(...values) {
  for (const value of values) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
  }
  return 0;
}
function getRawValue(item, key6) {
  return item?.raw?.[key6] ?? item?.[key6];
}
function getItemNumber(item, ...keys) {
  return firstPositiveNumber(...keys.map((key6) => getRawValue(item, key6)));
}
function getItemText(item, ...keys) {
  for (const key6 of keys) {
    const value = String(getRawValue(item, key6) ?? "").trim();
    if (value) return value;
  }
  return "";
}
function getFgInternalRapc(item) {
  if (item?.source !== "FG") return 0;
  const raw = item.raw || {};
  return firstPositiveNumber(getItemNumber(item, "internalRapc"), calculateInternalRapc(raw));
}
function getFgInternalUps(item) {
  if (item?.source !== "FG") return 0;
  return firstPositiveNumber(getItemNumber(item, "internalUps"), calculateInternalUps(getRawValue(item, "rapcForSingleBox")));
}
function buildLeastCostByErp(productions) {
  const map = /* @__PURE__ */ new Map();
  productions.forEach((production) => {
    if (production.status === "Cancelled" || production.cancelTimestamp) return;
    const erp = String(production.erpCode || production.masterErp || "").trim().toLowerCase();
    const gsm = Number(production.gsm || 0);
    if (!erp || !Number.isFinite(gsm) || gsm <= 0) return;
    const current = map.get(erp);
    if (!current || gsm < Number(current.gsm || 0)) map.set(erp, production);
  });
  return map;
}
function calculateLayerWeightKg(args) {
  const { cuttingSize, rapc, gsm, ups } = args;
  if (cuttingSize <= 0 || rapc <= 0 || gsm <= 0 || ups <= 0) return 0;
  const factor = args.takeUpFactor && args.takeUpFactor > 0 ? args.takeUpFactor : 1;
  return cuttingSize * rapc * gsm * factor / (KG_CONVERSION_FACTOR * ups);
}
function computePaperRequirement(lists, options) {
  const {
    productions,
    orders,
    schedules,
    dispatchPlans,
    loadingSlips,
    materials,
    materialIn,
    packingSlips,
    issueEntries,
    issueReelLines,
    returnEntries,
    returnReelLines,
    purchaseOrders,
    purchaseOrderLines,
    rapcRanges
  } = lists;
  const { resolveOrderItem } = options;
  const parsedUpto = parseAppDate(options.uptoDate);
  const filteredTimestamp = parsedUpto ? normalizeDate(parsedUpto).getTime() : normalizeDate(/* @__PURE__ */ new Date()).getTime();
  const effectiveRanges = getEffectiveRapcRanges(rapcRanges);
  const orderMap = new Map(orders.map((order) => [order.id, order]));
  const materialMap = new Map(materials.map((material) => [material.id, material]));
  const issueMap = new Map(issueEntries.map((entry) => [entry.id, entry]));
  const returnMap = new Map(returnEntries.map((entry) => [entry.id, entry]));
  const leastCostByErp = buildLeastCostByErp(productions);
  const invoicedQtyBySchedule = /* @__PURE__ */ new Map();
  const plansById = new Map(dispatchPlans.map((plan) => [plan.id, plan]));
  loadingSlips.forEach((slip) => {
    if (!slip.invoiceId) return;
    (slip.lines || []).forEach((line) => {
      const scheduleId = plansById.get(line.dispatchPlanId)?.scheduleId;
      if (!scheduleId) return;
      invoicedQtyBySchedule.set(scheduleId, (invoicedQtyBySchedule.get(scheduleId) || 0) + Number(line.loadedQty || 0));
    });
  });
  const requirementByKey = /* @__PURE__ */ new Map();
  schedules.forEach((schedule) => {
    const scheduledDate = parseAppDate(schedule.scheduledDate);
    if (!scheduledDate || normalizeDate(scheduledDate).getTime() > filteredTimestamp) return;
    const order = orderMap.get(schedule.orderId);
    if (!order || order.status === "Cancelled") return;
    const pendingQty = Math.max(0, Number(schedule.qty || 0) - Number(schedule.canceledQty || 0) - Number(invoicedQtyBySchedule.get(schedule.id) || 0));
    if (pendingQty <= 0) return;
    const item = resolveOrderItem(order);
    const erp = String(order.erpCode || item?.erp || "").trim().toLowerCase();
    const leastCost = erp ? leastCostByErp.get(erp) : void 0;
    const rapc = firstPositiveNumber(getFgInternalRapc(item), getItemNumber(item, "rapc", "rapcForSingleBox"));
    const rapcRange = resolveRapcValue(rapc, effectiveRanges);
    const cuttingSize = firstPositiveNumber(getItemNumber(item, "cuttingSize", "cuttingWithTrimming", "cuttingSizeLengthPiece"), leastCost?.cuttingWithTrimming);
    const ups = firstPositiveNumber(getFgInternalUps(item), getItemNumber(item, "ups", "noOfUps", "noOfUpsForRapc"));
    const takeUpFactor = calculateProductionTakeUpFactor(getItemText(item, "flute", "fluteType"));
    const layers = [
      { gsm: firstPositiveNumber(leastCost?.l1, getItemNumber(item, "l1", "top")), isFlute: false },
      { gsm: firstPositiveNumber(leastCost?.f1, getItemNumber(item, "f1")), isFlute: true },
      { gsm: firstPositiveNumber(leastCost?.l2, getItemNumber(item, "l2")), isFlute: false },
      { gsm: firstPositiveNumber(leastCost?.f2, getItemNumber(item, "f2")), isFlute: true },
      { gsm: firstPositiveNumber(leastCost?.l3, getItemNumber(item, "l3")), isFlute: false }
    ];
    layers.forEach((layer) => {
      const weightPerItem = calculateLayerWeightKg({ cuttingSize, rapc, gsm: layer.gsm, ups, takeUpFactor: layer.isFlute ? takeUpFactor : 1 });
      addToMap(requirementByKey, { rapcRange, gsm: layer.gsm }, weightPerItem * pendingQty);
    });
  });
  const stockByKey = /* @__PURE__ */ new Map();
  buildReelStockRows({
    materials,
    materialIn,
    packingSlips,
    issueReelLines,
    returnReelLines,
    includeMaterialIn: (entry) => {
      const entryDate = parseAppDate(entry.date || entry.timestamp);
      return Boolean(entryDate && normalizeDate(entryDate).getTime() <= filteredTimestamp);
    },
    includeIssueLine: (line) => {
      const issueDate = parseAppDate(issueMap.get(line.materialIssueId)?.date);
      return Boolean(issueDate && normalizeDate(issueDate).getTime() <= filteredTimestamp);
    },
    includeReturnLine: (line) => {
      const returnDate = parseAppDate(returnMap.get(line.materialReturnId)?.date);
      return Boolean(returnDate && normalizeDate(returnDate).getTime() <= filteredTimestamp);
    }
  }).filter((row) => row.availableWeight > 0).forEach((row) => {
    const material = materialMap.get(row.materialId);
    addToMap(stockByKey, { rapcRange: resolveRapcValue(getMaterialRapcInput(material), effectiveRanges), gsm: Number(material?.gsm || 0) }, row.availableWeight);
  });
  const receivedByPoLine = /* @__PURE__ */ new Map();
  materialIn.filter((entry) => {
    const entryDate = parseAppDate(entry.date || entry.timestamp);
    return Boolean(entryDate && normalizeDate(entryDate).getTime() <= filteredTimestamp);
  }).forEach((entry) => {
    (entry.lines || []).forEach((line) => {
      if (!line.poLineId) return;
      receivedByPoLine.set(line.poLineId, (receivedByPoLine.get(line.poLineId) || 0) + Number(line.actualQty ?? line.qty ?? 0));
    });
  });
  const poMap = new Map(purchaseOrders.map((order) => [order.id, order]));
  const pendingPoByKey = /* @__PURE__ */ new Map();
  purchaseOrderLines.forEach((line) => {
    const po = poMap.get(line.purchaseOrderId);
    const poDate = parseAppDate(po?.poDate);
    if (!po || po.status !== "Approved" || !poDate || normalizeDate(poDate).getTime() > filteredTimestamp) return;
    const material = materialMap.get(line.materialId);
    if (!material || material.type !== "Reel") return;
    const pendingQty = Math.max(0, Number(line.qty || 0) - Number(receivedByPoLine.get(line.id) || 0) - Number(line.cancelledQty || 0));
    if (pendingQty <= 0) return;
    addToMap(pendingPoByKey, { rapcRange: resolveRapcValue(getMaterialRapcInput(material), effectiveRanges), gsm: Number(material.gsm || 0) }, pendingQty);
  });
  const consumptionByKey = /* @__PURE__ */ new Map();
  issueReelLines.forEach((line) => {
    const issueDate = parseAppDate(issueMap.get(line.materialIssueId)?.date);
    if (!issueDate || normalizeDate(issueDate).getTime() > filteredTimestamp) return;
    const material = materialMap.get(line.materialId);
    if (!material || material.type !== "Reel") return;
    addToMap(consumptionByKey, { rapcRange: resolveRapcValue(getMaterialRapcInput(material), effectiveRanges), gsm: Number(material.gsm || 0) }, Number(line.weightKg || 0));
  });
  returnReelLines.forEach((line) => {
    const returnDate = parseAppDate(returnMap.get(line.materialReturnId)?.date);
    if (!returnDate || normalizeDate(returnDate).getTime() > filteredTimestamp) return;
    const material = materialMap.get(line.materialId);
    if (!material || material.type !== "Reel") return;
    addToMap(consumptionByKey, { rapcRange: resolveRapcValue(getMaterialRapcInput(material), effectiveRanges), gsm: Number(material.gsm || 0) }, -Number(line.weightKg || 0));
  });
  const allKeys = /* @__PURE__ */ new Set([
    ...Array.from(requirementByKey.keys()),
    ...Array.from(stockByKey.keys()),
    ...Array.from(pendingPoByKey.keys()),
    ...Array.from(consumptionByKey.keys())
  ]);
  return Array.from(allKeys).map((key6) => {
    const { rapcRange, gsm } = parseKey(key6);
    const totalPaperRequirement = round24(requirementByKey.get(key6) || 0);
    const totalClosingStock = round24(stockByKey.get(key6) || 0);
    const totalPendingPo = round24(pendingPoByKey.get(key6) || 0);
    const consumption = round24(Math.max(0, consumptionByKey.get(key6) || 0));
    const mil = round24(consumption * 7 / 90);
    const calculatedNetPaperToOrder = totalClosingStock > mil ? round24(totalPaperRequirement - totalClosingStock - totalPendingPo) : round24(mil - totalClosingStock + (totalPaperRequirement - totalClosingStock - totalPendingPo));
    const netPaperToOrder = Math.max(0, calculatedNetPaperToOrder);
    return { rapcRange, gsm, totalPaperRequirement, totalClosingStock, totalPendingPo, mil, netPaperToOrder, consumption };
  }).filter((row) => row.gsm > 0).sort((a, b) => {
    if (a.rapcRange === "Unmapped" && b.rapcRange !== "Unmapped") return 1;
    if (a.rapcRange !== "Unmapped" && b.rapcRange === "Unmapped") return -1;
    return Number(a.rapcRange) - Number(b.rapcRange) || a.gsm - b.gsm;
  });
}

// src/lib/productionMachineNames.ts
var MACHINE_NAME_MAP = {
  "Corrugation Finger": "Corrugation Paper",
  "Corrugation Linear": "Corrugation Liner",
  "Sloting": "Slotting",
  "Slotter": "Slotting",
  "Stithing": "Stitching"
};
function normalizeMachineName(name) {
  const trimmed = String(name || "").trim();
  return MACHINE_NAME_MAP[trimmed] || trimmed;
}

// src/lib/reports/jobsInProgress.ts
function text(value) {
  return String(value ?? "").trim();
}
function key(value) {
  return text(value).toLowerCase();
}
function quantity(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
function roundQuantity(value) {
  return Number(quantity(value).toFixed(2));
}
function addQuantity(map, id, amount) {
  if (id && Number.isFinite(amount)) map.set(id, roundQuantity((map.get(id) || 0) + amount));
}
function getLineItemIdentity(line) {
  return `${key(line.itemSource)}::${key(line.itemId)}::${key(line.npdId)}`;
}
function computeJobsInProgressRows(lists, items) {
  const { productions, processing, plans, loadingSlips, invoiceLineItems } = lists;
  const productionById = new Map(productions.map((production) => [production.id, production]));
  const productionByJob = /* @__PURE__ */ new Map();
  productions.forEach((production) => {
    const jobNo = key(production.transactionNo || production.jobCardNo);
    if (jobNo) productionByJob.set(jobNo, production);
  });
  const planById = new Map(plans.map((plan) => [plan.id, plan]));
  const loadingByProduction = /* @__PURE__ */ new Map();
  const loadingEvidence = /* @__PURE__ */ new Set();
  const companyByProduction = /* @__PURE__ */ new Map();
  const itemNameByProduction = /* @__PURE__ */ new Map();
  const loadingAllocationsBySlip = /* @__PURE__ */ new Map();
  const resolveProductionId = (jobId, jobNo) => {
    const directId = text(jobId);
    if (directId && productionById.has(directId)) return directId;
    return productionByJob.get(key(jobNo))?.id || "";
  };
  const recordLoadingMetadata = (productionId, line) => {
    if (text(line.companyName)) companyByProduction.set(productionId, text(line.companyName));
    if (text(line.itemName)) itemNameByProduction.set(productionId, text(line.itemName));
  };
  loadingSlips.forEach((slip) => {
    if (slip.status === "Cancelled") return;
    const slipAllocations = [];
    slip.lines.forEach((line) => {
      const plan = planById.get(line.dispatchPlanId);
      const allocations = (line.allocations || []).filter((allocation) => allocation.sourceType === "job");
      const resolvedAllocations = allocations.map((allocation) => ({ productionId: resolveProductionId(allocation.jobId, allocation.jobNo), qty: quantity(allocation.qty) })).filter((allocation) => allocation.productionId && allocation.qty > 0);
      if (resolvedAllocations.length) {
        resolvedAllocations.forEach((allocation) => {
          const identity = getLineItemIdentity(line);
          recordLoadingMetadata(allocation.productionId, line);
          addQuantity(loadingByProduction, allocation.productionId, allocation.qty);
          loadingEvidence.add(allocation.productionId);
          slipAllocations.push({ ...allocation, identity });
        });
        return;
      }
      const planProductionId = text(plan?.productionId);
      const jobNumbers = (line.jobNos || []).map(key).filter(Boolean);
      const fallbackProductionId = planProductionId && productionById.has(planProductionId) ? planProductionId : jobNumbers.length === 1 ? productionByJob.get(jobNumbers[0])?.id || "" : "";
      if (!fallbackProductionId || quantity(line.loadedQty) <= 0) return;
      const fallback = { productionId: fallbackProductionId, qty: quantity(line.loadedQty), identity: getLineItemIdentity(line) };
      recordLoadingMetadata(fallback.productionId, line);
      addQuantity(loadingByProduction, fallback.productionId, fallback.qty);
      loadingEvidence.add(fallback.productionId);
      slipAllocations.push(fallback);
    });
    if (slipAllocations.length) loadingAllocationsBySlip.set(slip.id, slipAllocations);
  });
  plans.forEach((plan) => {
    const productionId = text(plan.productionId);
    if (productionId && !loadingEvidence.has(productionId)) addQuantity(loadingByProduction, productionId, quantity(plan.loadedQty));
  });
  const invoicedByProduction = /* @__PURE__ */ new Map();
  invoiceLineItems.forEach((invoiceLine) => {
    const invoiceQty = quantity(invoiceLine.qty);
    if (invoiceQty <= 0) return;
    const allocations = loadingAllocationsBySlip.get(invoiceLine.loadingSlipId) || [];
    const invoiceIdentity = getLineItemIdentity(invoiceLine);
    const matchingAllocations = allocations.filter((allocation) => allocation.identity === invoiceIdentity || allocation.identity.split("::")[1] === key(invoiceLine.itemId) || allocation.identity.split("::")[2] === key(invoiceLine.npdId));
    const candidates = matchingAllocations.length ? matchingAllocations : allocations;
    const totalAllocated = candidates.reduce((sum, allocation) => sum + allocation.qty, 0);
    if (totalAllocated > 0) candidates.forEach((allocation) => addQuantity(invoicedByProduction, allocation.productionId, invoiceQty * allocation.qty / totalAllocated));
  });
  const corrugationByProduction = /* @__PURE__ */ new Map();
  processing.forEach((entry) => {
    if (normalizeMachineName(entry.machineName).startsWith("Corrugation")) addQuantity(corrugationByProduction, entry.productionId, quantity(entry.qty));
  });
  return productions.filter((production) => production.status !== "Cancelled" && !production.cancelTimestamp).map((production) => {
    const erp = text(production.erpCode || production.masterErp);
    const item = items.find((candidate) => key(candidate.id) === key(production.itemId) || key(candidate.id) === key(production.npdId) || key(candidate.erp) === key(erp));
    const planQty = quantity(production.plannedQty || production.qty);
    const loading = roundQuantity(loadingByProduction.get(production.id) || 0);
    return { productionId: production.id, jobNo: text(production.transactionNo || production.jobCardNo), jobDate: text(production.date), erp, company: text(production.companyName || item?.companyName || companyByProduction.get(production.id)), itemName: text(production.itemName || item?.name || item?.itemName || itemNameByProduction.get(production.id) || production.itemId), planQty, corrugation: roundQuantity(corrugationByProduction.get(production.id) || 0), fg: roundQuantity(production.prodFromFFG), invoiced: roundQuantity(invoicedByProduction.get(production.id) || 0), loading, balance: roundQuantity(Math.max(0, planQty - loading)) };
  });
}

// src/lib/collectionLoader.ts
var MAX_CONCURRENT_REQUESTS = 4;
var queue = [];
var activeRequests = 0;
var sidebarReleased = false;
var completedNpdLoads = /* @__PURE__ */ new Map();
var completedLoads = /* @__PURE__ */ new Map();
var DERIVED_ENTITIES = /* @__PURE__ */ new Set([
  "npd",
  "items",
  "npd_firm_wise",
  "npd_catalog",
  "materials",
  "invoice_line_items",
  "production_processing"
]);
function normalizeEntityName(name) {
  return String(name || "").trim().toLowerCase().replace(/^\/?api\//, "").replace(/[-/]/g, "_");
}
var JOIN_DEPENDENCIES = {
  // Plain NPD columns (item names etc.), no stock.
  npd_catalog: ["npd"],
  production_processing: ["production_processing", "productions", "npd"],
  invoice_line_items: ["invoice_line_items", "invoices", "items", "npd", "php_item_master", "plate_item_master", "materials"],
  materials: ["materials", "material_firm_openings"]
};
function realtimeChangeAffects(changed, entities, derived = false) {
  if (!changed.length || changed.includes("*")) return true;
  if (derived) return true;
  const names = entities.map(normalizeEntityName);
  const changedNames = new Set(changed.map(normalizeEntityName));
  return names.some((name) => {
    const dependsOn = JOIN_DEPENDENCIES[name];
    if (dependsOn) return dependsOn.some((table) => changedNames.has(table));
    if (DERIVED_ENTITIES.has(name)) return true;
    return changedNames.has(name);
  });
}
function clearCollectionCache(changed = ["*"]) {
  sharedLoads.forEach((task) => {
    task.invalidated = true;
  });
  if (!changed.length || changed.includes("*")) {
    completedLoads.clear();
    completedNpdLoads.clear();
    return;
  }
  for (const [key6, entry] of completedLoads) {
    if (realtimeChangeAffects(changed, Array.from(entry.tables), entry.derived)) completedLoads.delete(key6);
  }
  for (const [key6, entry] of completedNpdLoads) {
    if (!entry.catalog || realtimeChangeAffects(changed, ["npd_catalog"])) completedNpdLoads.delete(key6);
  }
}
if (typeof window !== "undefined" && !window.__lngrpCollectionCacheHooks) {
  window.__lngrpCollectionCacheHooks = true;
  window.addEventListener("app-realtime-data-changed", (event) => {
    clearCollectionCache(event.detail?.entities || ["*"]);
  });
  window.addEventListener("active-firm-changed", () => clearCollectionCache());
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    try {
      const method = String(init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
      if (method !== "GET" && method !== "HEAD") {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (/\/api\//.test(url) && !/\/api\/(?:get-pending-job-closure|realtime\/|reports\/|operations-dashboard\/summary)/.test(url)) clearCollectionCache();
      }
    } catch {
      clearCollectionCache();
    }
    return originalFetch(input, init);
  };
}
if (typeof window !== "undefined") {
  window.setTimeout(() => {
    sidebarReleased = true;
    pumpQueue();
  }, 5e3);
}
function pumpQueue() {
  while (activeRequests < MAX_CONCURRENT_REQUESTS && queue.length) {
    const index = queue.findIndex((entry2) => entry2.priority === "page" || entry2.urgent);
    if (index < 0 && !sidebarReleased) return;
    const [entry] = queue.splice(index < 0 ? 0 : index, 1);
    if (entry.signal.aborted) {
      entry.reject(new DOMException("Request cancelled", "AbortError"));
      continue;
    }
    activeRequests += 1;
    entry.run();
  }
}
var sharedLoads = /* @__PURE__ */ new Map();

// src/lib/npdItems.ts
function normalizeConsumableValue(raw) {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw === 1;
  const normalized2 = String(raw || "").trim().toLowerCase();
  if (!normalized2) return false;
  const truthy = /* @__PURE__ */ new Set(["1", "true", "yes", "y", "on"]);
  return truthy.has(normalized2);
}
function getNpdItemDisplayName(item) {
  return String(item?.name || item?.itemName || item?.erp || "").trim();
}
function normalizeNpdItem(row) {
  const resolvedId = String(row?.id || row?.npdId || row?.itemId || "").trim();
  return {
    ...row,
    id: resolvedId,
    consumable: normalizeConsumableValue(row?.consumable),
    internalUps: calculateInternalUps(row?.rapcForSingleBox),
    internalRapc: row?.internalRapc ?? calculateInternalRapc(row),
    itemId: resolvedId,
    npdId: resolvedId,
    name: getNpdItemDisplayName(row)
  };
}

// src/lib/reports/jobwiseReelConsumption.ts
function getReelRateForSlip({
  slip,
  materialInMap,
  materialMap
}) {
  if (!slip) return 0;
  const receipt = materialInMap.get(slip.materialInId);
  const line = receipt?.lines.find((entry) => entry.id === slip.materialLineId);
  const material = materialMap.get(slip.materialId);
  return Number(line?.invoiceRate ?? line?.poRate ?? line?.rate ?? material?.openingRate ?? 0);
}
function computeJobwiseReelConsumptionRows(lists) {
  const { productions, materialIssues, materials, materialIn, packingSlips, issueReelLines, returnReelLines } = lists;
  const materialMap = new Map(materials.map((material) => [material.id, material]));
  const materialInMap = new Map(materialIn.map((entry) => [entry.id, entry]));
  const packingSlipMap = new Map(packingSlips.map((slip) => [slip.id, slip]));
  const issueDateMap = new Map((materialIssues || []).map((issue) => [issue.id, String(issue.date || "").slice(0, 10)]));
  const reelIssueDateMap = /* @__PURE__ */ new Map();
  issueReelLines.forEach((line) => {
    if (!(Number(line.weightKg || 0) > 0)) return;
    const date = issueDateMap.get(line.materialIssueId);
    if (!date) return;
    const existing = reelIssueDateMap.get(line.productionId);
    if (!existing || date < existing) reelIssueDateMap.set(line.productionId, date);
  });
  const sumByProduction = (lines) => {
    const totals = /* @__PURE__ */ new Map();
    lines.forEach((line) => {
      const current = totals.get(line.productionId) || { weight: 0, value: 0 };
      const slip = packingSlipMap.get(line.packingSlipId);
      const rate = getReelRateForSlip({ slip, materialInMap, materialMap });
      current.weight += Number(line.weightKg || 0);
      current.value += Number(line.weightKg || 0) * rate;
      totals.set(line.productionId, current);
    });
    return totals;
  };
  const issuedByProduction = sumByProduction(issueReelLines);
  const returnedByProduction = sumByProduction(returnReelLines);
  return productions.filter((production) => {
    if (production.status === "Cancelled" || production.cancelTimestamp) return false;
    if (Number(production.prodFromFFG || 0) > 0) return true;
    return Number(issuedByProduction.get(production.id)?.weight || 0) > 0;
  }).map((production) => {
    const issued = issuedByProduction.get(production.id) || { weight: 0, value: 0 };
    const returned = returnedByProduction.get(production.id) || { weight: 0, value: 0 };
    const jobFfg = Number(production.prodFromFFG || 0);
    const jobRate = Number(production.rate || 0);
    const jobValue = jobFfg * jobRate;
    const reelIssued = Number(Number(issued.weight || 0).toFixed(2));
    const reelReturned = Number(Number(returned.weight || 0).toFixed(2));
    const reelConsumed = Number((reelIssued - reelReturned).toFixed(2));
    const consumedValue = Number(Number(issued.value - returned.value || 0).toFixed(2));
    const gp = Number(Number(jobValue - consumedValue || 0).toFixed(2));
    const gpPercent = jobValue > 0 ? Number((gp / jobValue * 100).toFixed(2)) : 0;
    return {
      productionId: production.id,
      jobNo: String(production.transactionNo || production.jobCardNo || ""),
      reelIssueDate: reelIssueDateMap.get(production.id) || "",
      jobFfg,
      jobRate,
      jobValue: Number(jobValue.toFixed(2)),
      reelIssued,
      reelReturned,
      reelConsumed,
      consumedValue,
      gp,
      gpPercent
    };
  });
}

// src/lib/financialYear.ts
var FY_MONTHS = [
  { value: 4, label: "April" },
  { value: 5, label: "May" },
  { value: 6, label: "June" },
  { value: 7, label: "July" },
  { value: 8, label: "August" },
  { value: 9, label: "September" },
  { value: 10, label: "October" },
  { value: 11, label: "November" },
  { value: 12, label: "December" },
  { value: 1, label: "January" },
  { value: 2, label: "February" },
  { value: 3, label: "March" }
];
function getCurrentFinancialYear() {
  const now = /* @__PURE__ */ new Date();
  const startYear = now.getMonth() + 1 >= 4 ? now.getFullYear() : now.getFullYear() - 1;
  return `${String(startYear).slice(-2)}-${String(startYear + 1).slice(-2)}`;
}
function getFinancialYearFromDate(dateValue) {
  const parsed = dateValue ? new Date(dateValue) : null;
  if (!parsed || Number.isNaN(parsed.getTime())) return "";
  const month = parsed.getMonth() + 1;
  const year = parsed.getFullYear();
  const startYear = month >= 4 ? year : year - 1;
  return `${String(startYear).slice(-2)}-${String(startYear + 1).slice(-2)}`;
}
function getFinancialYearOptions(extraYears = []) {
  const current = getCurrentFinancialYear();
  const currentStart = Number(`20${current.slice(0, 2)}`);
  const options = new Set(extraYears.filter(Boolean));
  for (let offset = -2; offset <= 2; offset += 1) {
    const start = currentStart + offset;
    options.add(`${String(start).slice(-2)}-${String(start + 1).slice(-2)}`);
  }
  return [...options].sort((a, b) => b.localeCompare(a));
}

// src/lib/reports/conversionCostMonthWise.ts
function normalizeExpenseLines(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}
function round25(value) {
  return Number(Number(value || 0).toFixed(2));
}
function isConsumableIssue(issue) {
  const type = String(issue?.issueType || "").toLowerCase();
  return type === "without job" || type === "general";
}
function getLineAmount(line, materials, materialIn) {
  const savedAmount = Number(line.amount || 0);
  if (savedAmount > 0) return savedAmount;
  const qty = Number(line.qty || 0);
  const savedRate = Number(line.rate || 0);
  if (savedRate > 0) return qty * savedRate;
  return resolveMaterialIssueRate(line.materialId, materials, materialIn, qty).amount;
}
function computeConversionCostMonthWise(lists, fy) {
  const { materialIssues, issueLines, materials, materialIn, fixedExpenses, productions, packingSlips, issueReelLines, returnReelLines } = lists;
  const normalizedFixedExpenses = fixedExpenses.map((record) => ({ ...record, lines: normalizeExpenseLines(record.lines) }));
  const issueYears = materialIssues.map((issue) => getFinancialYearFromDate(issue.date)).filter(Boolean);
  const fixedYears = normalizedFixedExpenses.map((record) => record.fy);
  const fyOptions = getFinancialYearOptions([...issueYears, ...fixedYears]);
  const issueMap = new Map(materialIssues.map((issue) => [issue.id, issue]));
  const materialMap = new Map(materials.map((material) => [material.id, material]));
  const materialInMap = new Map(materialIn.map((entry) => [entry.id, entry]));
  const packingSlipMap = new Map(packingSlips.map((slip) => [slip.id, slip]));
  const productionMap = new Map(productions.map((production) => [production.id, production]));
  const consumablesByMonth = /* @__PURE__ */ new Map();
  issueLines.forEach((line) => {
    const issue = issueMap.get(line.materialIssueId);
    if (!isConsumableIssue(issue)) return;
    if (getFinancialYearFromDate(issue?.date) !== fy) return;
    const issueMonth = issue?.date ? new Date(issue.date).getMonth() + 1 : 0;
    consumablesByMonth.set(issueMonth, (consumablesByMonth.get(issueMonth) || 0) + getLineAmount(line, materials, materialIn));
  });
  const paperByMonth = (lines) => {
    const totals = /* @__PURE__ */ new Map();
    lines.forEach((line) => {
      const production = productionMap.get(line.productionId);
      if (!production || production.status === "Cancelled" || production.cancelTimestamp) return;
      if (getFinancialYearFromDate(production.date) !== fy) return;
      const productionMonth = production.date ? new Date(production.date).getMonth() + 1 : 0;
      const slip = packingSlipMap.get(line.packingSlipId);
      const rate = getReelRateForSlip({ slip, materialInMap, materialMap });
      totals.set(productionMonth, (totals.get(productionMonth) || 0) + Number(line.weightKg || 0) * rate);
    });
    return totals;
  };
  const issuedPaperByMonth = paperByMonth(issueReelLines);
  const returnedPaperByMonth = paperByMonth(returnReelLines);
  const rows2 = FY_MONTHS.map((month) => {
    const consumables = consumablesByMonth.get(month.value) || 0;
    const fixed = normalizedFixedExpenses.filter((record) => record.fy === fy && Number(record.month) === month.value).reduce((sum, record) => sum + Number(record.totalAmount || 0), 0);
    const actualPaperUsedCost = (issuedPaperByMonth.get(month.value) || 0) - (returnedPaperByMonth.get(month.value) || 0);
    return {
      month: month.label,
      monthValue: month.value,
      consumables: round25(consumables),
      fixed: round25(fixed),
      totalConsumption: round25(consumables),
      actualPaperUsedCost: round25(actualPaperUsedCost),
      ratio: actualPaperUsedCost > 0 ? round25(consumables / actualPaperUsedCost) : 0
    };
  });
  return { rows: rows2, fyOptions };
}

// src/lib/reports/conversionCostSummary.ts
var isReel = (material) => String(material?.type || "").trim().toLowerCase() === "reel";
function computeConversionCostSummary(lists, fy) {
  const { materialIssues, issueLines, materials, materialIn, fixedExpenses, productions, issueReelLines, returnReelLines } = lists;
  const issueMap = new Map(materialIssues.map((issue) => [issue.id, issue]));
  const materialMap = new Map(materials.map((material) => [material.id, material]));
  const productionMap = new Map(productions.map((production) => [production.id, production]));
  const monthOf = (date) => date ? new Date(date).getMonth() + 1 : 0;
  const add = (map, month, value) => map.set(month, (map.get(month) || 0) + value);
  const issuesByMonth = /* @__PURE__ */ new Map();
  issueLines.forEach((line) => {
    const issue = issueMap.get(line.materialIssueId);
    if (!issue || getFinancialYearFromDate(issue.date) !== fy) return;
    if (issue.status === "Cancelled" || issue.cancelTimestamp) return;
    if (isReel(materialMap.get(line.materialId))) return;
    const saved = Number(line.amount || 0);
    const qty = Number(line.qty || 0);
    const amount = saved > 0 ? saved : Number(line.rate || 0) > 0 ? qty * Number(line.rate) : resolveMaterialIssueRate(line.materialId, materials, materialIn, qty).amount;
    add(issuesByMonth, monthOf(issue.date), amount);
  });
  const paperKgByMonth = /* @__PURE__ */ new Map();
  const addPaper = (lines, sign) => lines.forEach((line) => {
    const production = productionMap.get(line.productionId);
    if (!production || production.status === "Cancelled" || production.cancelTimestamp) return;
    if (getFinancialYearFromDate(production.date) !== fy) return;
    add(paperKgByMonth, monthOf(production.date), sign * Number(line.weightKg || 0));
  });
  addPaper(issueReelLines, 1);
  addPaper(returnReelLines, -1);
  const expenses = fixedExpenses.map((record) => ({ ...record, lines: normalizeExpenseLines(record.lines) }));
  const rows2 = FY_MONTHS.map((month) => {
    const materialIssueCost = issuesByMonth.get(month.value) || 0;
    const expense = expenses.filter((r) => r.fy === fy && Number(r.month) === month.value).reduce((s5, r) => s5 + Number(r.totalAmount || 0), 0);
    const total = materialIssueCost + expense;
    const paperUsedKg = paperKgByMonth.get(month.value) || 0;
    return { month: month.label, monthValue: month.value, materialIssues: round25(materialIssueCost), expenses: round25(expense), totalConversion: round25(total), paperUsedKg: round25(paperUsedKg), costPerKg: paperUsedKg > 0 ? round25(total / paperUsedKg) : 0 };
  });
  const fyOptions = getFinancialYearOptions([...materialIssues.map((i) => getFinancialYearFromDate(i.date)).filter(Boolean), ...expenses.map((r) => r.fy)]);
  return { rows: rows2, fyOptions };
}

// src/lib/wastageCalculations.ts
var nonNegative = (value) => {
  const numberValue3 = Number(value || 0);
  return Number.isFinite(numberValue3) && numberValue3 >= 0 ? numberValue3 : 0;
};
var normalizeMachineName2 = (value) => String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function getKgPerBox(production) {
  const paperWeight = nonNegative(production?.totalPaperWeight);
  const plannedQty = nonNegative(production?.qty) || nonNegative(production?.plannedQty);
  return paperWeight > 0 && plannedQty > 0 ? paperWeight / plannedQty : 0;
}
function getProductionWastageTotals(production, processingRows = []) {
  const kgPerBox = getKgPerBox(production);
  let corrugationKg = 0;
  let printingKg = 0;
  let printingBoxes = 0;
  let fullCorrugationQty = 0;
  const jobRows = processingRows.filter((row) => row.productionId === production.id);
  const completedSteps = new Set(
    jobRows.filter((row) => (row.completionStatus || "Full") === "Full").map((row) => normalizeMachineName2(row.machineName))
  );
  jobRows.filter((row) => completedSteps.has(normalizeMachineName2(row.machineName))).forEach((row) => {
    const machine = normalizeMachineName2(row.machineName);
    if (machine === "corrugation liner") {
      fullCorrugationQty += nonNegative(row.qty);
      corrugationKg += nonNegative(row.warpageKg) + nonNegative(row.delaminationKg) + nonNegative(row.misalignmentKg) + nonNegative(row.twoPlyPaperKg) + nonNegative(row.sheerCutterKg);
    }
    if (machine === "printing") {
      printingBoxes += nonNegative(row.slotting) + nonNegative(row.misprinting) + nonNegative(row.jobSetting);
    }
  });
  const noHisabKg = Math.max(
    nonNegative(production.actualPaperUsed) - (kgPerBox * fullCorrugationQty + corrugationKg),
    0
  );
  printingKg = printingBoxes * kgPerBox;
  return {
    corrugationKg,
    sheetPlantWastageKg: corrugationKg,
    printingKg,
    pWastageBoxes: printingBoxes,
    pWastageKg: printingKg,
    noHisabKg,
    cWastagePercent: getWastagePercent(corrugationKg + noHisabKg, nonNegative(production.actualPaperUsed)),
    totalWastagePercent: getWastagePercent(corrugationKg + noHisabKg + printingKg, nonNegative(production.actualPaperUsed)),
    totalCWastageKg: corrugationKg + noHisabKg + printingKg,
    totalWastageKg: corrugationKg + printingKg + noHisabKg
  };
}
function getWastagePercent(totalWastageKg, actualPaperUsedKg) {
  const actual = nonNegative(actualPaperUsedKg);
  return actual > 0 ? nonNegative(totalWastageKg) / actual * 100 : 0;
}

// src/lib/jobLoadingRecords.ts
var key2 = (value) => String(value ?? "").trim().toLowerCase();
var positiveQty = (value) => {
  const qty = Number(value);
  return Number.isFinite(qty) && qty > 0 ? qty : 0;
};
function buildJobLoadingRecords(productions, slips, plans, options = {}) {
  const byId = new Map(productions.map((production) => [key2(production.id), production.id]));
  const byJobNo = new Map(productions.map((production) => [key2(production.transactionNo || production.jobCardNo), production.id]));
  const planById = new Map(plans.map((plan) => [key2(plan.id), plan]));
  const records = /* @__PURE__ */ new Map();
  for (const slip of slips) {
    if (key2(slip.status) === "cancelled") continue;
    for (const line of slip.lines || []) {
      const jobs = (line.allocations || []).filter((allocation) => allocation.sourceType === "job");
      const quantities = /* @__PURE__ */ new Map();
      if (jobs.length) {
        for (const allocation of jobs) {
          if (allocation.sourceType !== "job") continue;
          const productionId = byId.get(key2(allocation.jobId)) || byJobNo.get(key2(allocation.jobNo));
          const qty = positiveQty(allocation.qty);
          if (productionId && qty) quantities.set(productionId, (quantities.get(productionId) || 0) + qty);
        }
        if (options.includeOpeningStock && quantities.size) {
          const opening = (line.allocations || []).filter((allocation) => allocation.sourceType === "opening_stock").reduce((sum, allocation) => sum + positiveQty(allocation.qty), 0);
          const firstJobId = quantities.keys().next().value;
          if (opening) quantities.set(firstJobId, (quantities.get(firstJobId) || 0) + opening);
        }
      } else {
        const plan = planById.get(key2(line.dispatchPlanId));
        const planProductionId = byId.get(key2(plan?.productionId));
        const jobNos = [...new Set((line.jobNos || []).map(key2).filter(Boolean))];
        const productionId = planProductionId || (jobNos.length === 1 ? byJobNo.get(jobNos[0]) : void 0);
        const qty = positiveQty(line.loadedQty);
        if (productionId && qty) quantities.set(productionId, qty);
      }
      for (const [productionId, qty] of quantities) {
        let bySlip = records.get(productionId);
        if (!bySlip) {
          bySlip = /* @__PURE__ */ new Map();
          records.set(productionId, bySlip);
        }
        let record = bySlip.get(slip.id);
        if (!record) {
          record = { slip, qty: 0, itemIds: /* @__PURE__ */ new Set() };
          bySlip.set(slip.id, record);
        }
        record.qty += qty;
        if (line.itemId) record.itemIds.add(key2(line.itemId));
      }
    }
  }
  return new Map(Array.from(records, ([productionId, bySlip]) => [
    productionId,
    Array.from(bySlip.values()).map(({ slip, qty, itemIds }) => ({ slip, qty: Number(qty.toFixed(2)), itemIds: [...itemIds] })).sort((a, b) => String(a.slip.date || "").localeCompare(String(b.slip.date || "")) || String(a.slip.slipNo || "").localeCompare(String(b.slip.slipNo || ""), void 0, { numeric: true }))
  ]));
}

// src/lib/productionMaterialUsage.ts
function hasWorkflowValue(value) {
  if (value === null || value === void 0) return false;
  const asString = String(value).trim();
  if (!asString) return false;
  const asNumber = Number(asString);
  return Number.isFinite(asNumber) ? asNumber > 0 : true;
}
function hasPaperNotRequiredBypass(production) {
  return Boolean(production.paperNotRequired) && String(production.paperNotRequiredReason || "").trim().length > 0;
}
function normalizeMaterialText(value) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}
function isCorrugatedSheetMaterial(material) {
  const normalizedName = normalizeMaterialText(material?.name);
  return normalizedName.includes("corrugated sheet");
}
function buildProductionMaterialUsageMap(materialIssues, materialIssueLines, materialReturns, materialReturnLines, materialIssueReelLines = [], materialReturnReelLines = [], productions = []) {
  const productionIds = new Set(productions.map((production) => production.id));
  const productionIdByJobNo = /* @__PURE__ */ new Map();
  productions.forEach((production) => {
    for (const value of [production.transactionNo, production.jobCardNo]) {
      const jobNo = String(value || "").trim().toLowerCase();
      if (jobNo && !productionIdByJobNo.has(jobNo)) productionIdByJobNo.set(jobNo, production.id);
    }
  });
  const resolveProductionId = (productionId, jobNo) => {
    const id = String(productionId || "").trim();
    if (id && (productions.length === 0 || productionIds.has(id))) return id;
    return productionIdByJobNo.get(String(jobNo || "").trim().toLowerCase());
  };
  const issueProductionMap = new Map(
    materialIssues.filter((issue) => issue.issueType === "Job").map((issue) => [issue.id, resolveProductionId(issue.productionId, issue.jobNo)]).filter((entry) => Boolean(entry[1]))
  );
  const returnProductionMap = new Map(
    materialReturns.filter((entry) => entry.returnType === "Job").map((entry) => [entry.id, resolveProductionId(entry.productionId, entry.jobNo)]).filter((entry) => Boolean(entry[1]))
  );
  const totals = /* @__PURE__ */ new Map();
  const existingIssueLineIds = new Set(materialIssueLines.map((line) => line.id));
  const existingReturnLineIds = new Set(materialReturnLines.map((line) => line.id));
  materialIssueLines.forEach((line) => {
    const productionId = issueProductionMap.get(line.materialIssueId);
    if (!productionId) return;
    totals.set(productionId, (totals.get(productionId) || 0) + Number(line.qty || 0));
  });
  materialReturnLines.forEach((line) => {
    const productionId = returnProductionMap.get(line.materialReturnId);
    if (!productionId) return;
    totals.set(productionId, (totals.get(productionId) || 0) - Number(line.qty || 0));
  });
  materialIssueReelLines.forEach((line) => {
    if (existingIssueLineIds.has(line.materialIssueLineId)) return;
    const productionId = resolveProductionId(line.productionId, line.jobNo) || issueProductionMap.get(line.materialIssueId);
    if (!productionId) return;
    totals.set(productionId, (totals.get(productionId) || 0) + Number(line.weightKg || 0));
  });
  materialReturnReelLines.forEach((line) => {
    if (existingReturnLineIds.has(line.materialReturnLineId)) return;
    const productionId = resolveProductionId(line.productionId, line.jobNo) || returnProductionMap.get(line.materialReturnId);
    if (!productionId) return;
    totals.set(productionId, (totals.get(productionId) || 0) - Number(line.weightKg || 0));
  });
  totals.forEach((value, key6) => {
    totals.set(key6, Math.max(0, Number(value.toFixed(5))));
  });
  return totals;
}
function buildProductionCorrugatedSheetUsageMap(materials, materialIssues, materialIssueLines, materialReturns, materialReturnLines) {
  const materialMap = new Map(materials.map((material) => [material.id, material]));
  const issueProductionMap = new Map(
    materialIssues.filter((issue) => issue.issueType === "Job" && issue.productionId).map((issue) => [issue.id, issue.productionId])
  );
  const returnProductionMap = new Map(
    materialReturns.filter((entry) => entry.returnType === "Job" && entry.productionId).map((entry) => [entry.id, entry.productionId])
  );
  const totals = /* @__PURE__ */ new Map();
  materialIssueLines.forEach((line) => {
    const material = materialMap.get(line.materialId);
    if (!isCorrugatedSheetMaterial(material)) return;
    const productionId = issueProductionMap.get(line.materialIssueId);
    if (!productionId) return;
    totals.set(productionId, (totals.get(productionId) || 0) + Number(line.qty || 0));
  });
  materialReturnLines.forEach((line) => {
    const material = materialMap.get(line.materialId);
    if (!isCorrugatedSheetMaterial(material)) return;
    const productionId = returnProductionMap.get(line.materialReturnId);
    if (!productionId) return;
    totals.set(productionId, (totals.get(productionId) || 0) - Number(line.qty || 0));
  });
  totals.forEach((value, key6) => {
    totals.set(key6, Math.max(0, Number(value.toFixed(5))));
  });
  return totals;
}
function hasProductionCorrugatedSheetUsage(production, usageMap) {
  return Number(usageMap?.get(production.id) || 0) > 0;
}
function getProductionActualPaperUsed(production, usageMap) {
  if (usageMap?.has(production.id)) {
    return usageMap.get(production.id) || 0;
  }
  return Number(production.actualPaperUsed || 0);
}

// src/lib/productionStageFilters.ts
function isFgUnlocked(production, actualPaperUsed, hasCorrugatedSheetUsage = false) {
  return hasWorkflowValue(actualPaperUsed) || hasCorrugatedSheetUsage || hasPaperNotRequiredBypass(production);
}
function isProductionPendingConsumption(production, actualPaperUsed = production.actualPaperUsed, hasCorrugatedSheetUsage = false) {
  if (isMigratedCompletedJobWithoutOrder(production)) return false;
  if (isProductionClosed(production)) return false;
  return !production.cancelTimestamp && !production.tallyTimestamp && !isFgUnlocked(production, actualPaperUsed, hasCorrugatedSheetUsage);
}
function isProductionClosed(production) {
  return production.status === "Completed" || String(production.closeBy || "").trim().toLowerCase() === "yes";
}
function isMigratedCompletedJobWithoutOrder(production) {
  return !String(production.scheduleId || "").trim() && production.status === "Completed";
}

// src/lib/jobCellColors.ts
var dateKey = (value) => {
  const raw = String(value ?? "").trim().slice(0, 10);
  const match = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw.match(/^(\d{4})-(\d{2})-(\d{2})$/) : raw.match(/^(\d{2})[-\/]?(\d{2})[-\/]?(\d{4})$/);
  if (!match) return "";
  const [year, month, day] = match[1].length === 4 ? [Number(match[1]), Number(match[2]), Number(match[3])] : [Number(match[3]), Number(match[2]), Number(match[1])];
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? `${year.toString().padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` : "";
};
var normalizeQcResult = (value) => {
  const normalized2 = String(value ?? "").trim().toLowerCase();
  if (["qc pass", "pdi pass", "pass"].includes(normalized2)) return "QC PASS";
  if (["qc fail", "pdi fail", "fail", "qc hold", "hold"].includes(normalized2)) return "QC FAIL";
  return String(value ?? "").trim();
};

// src/lib/pdiReportData.ts
var text2 = (value) => String(value ?? "").trim();
var normalized = (value) => text2(value).toLowerCase();
function findLatestInspection(inspections, productionId, jobNo) {
  const byProduction = productionId ? inspections.filter((inspection) => normalized(inspection.productionId) === normalized(productionId)) : [];
  const matches = byProduction.length ? byProduction : jobNo ? inspections.filter((inspection) => normalized(inspection.jobNo) === normalized(jobNo)) : [];
  const when = (inspection) => `${text2(inspection.inspectionDate || inspection.updateTimestamp)}|${text2(inspection.updateTimestamp)}`;
  const latest2 = [...matches].sort((left, right) => when(left).localeCompare(when(right))).at(-1);
  return latest2 ? { ...latest2, result: normalizeQcResult(latest2.result) } : void 0;
}
function photoPath(value) {
  const raw = text2(value);
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  return "/uploads/" + encodeURIComponent(raw.replace(/^\/?uploads\//i, ""));
}

// src/lib/reports/summarySheet.ts
var n = (value) => {
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
};
var s = (value) => String(value ?? "").trim();
var isoDateText = (value) => s(value).slice(0, 10);
var money = (value) => Number(value.toFixed(2));
function firstById(rows2) {
  const map = /* @__PURE__ */ new Map();
  rows2.forEach((row) => {
    if (!map.has(row.id)) map.set(row.id, row);
  });
  return map;
}
function combineWithPreApp(preApp, appRecords) {
  const before = preApp.map((row) => ({ slipNo: s(row.slipRef), date: isoDateText(row.invoiceDate || row.date), qty: n(row.qty), preApp: true })).filter((row) => row.qty > 0).sort((a, b) => a.date.localeCompare(b.date));
  return [...before, ...appRecords.map((row) => ({ ...row, preApp: false }))];
}
function computeSummarySheetRows(lists, stockItems) {
  const { productions, processing, orders, schedules, plans, slips, invoices, invoiceLines, trucks, companies, firms } = lists;
  const preAppByJob = /* @__PURE__ */ new Map();
  (lists.preAppDispatches || []).forEach((row) => {
    const key6 = s(row.productionId) || `job:${s(row.jobCardNo).toUpperCase()}`;
    if (key6 === "job:") return;
    const list = preAppByJob.get(key6) || [];
    list.push(row);
    preAppByJob.set(key6, list);
  });
  const orderMap = new Map(orders.map((row) => [row.id, row]));
  const latestWeightByJob = (rows2, pick) => {
    const map = /* @__PURE__ */ new Map();
    [...rows2 || []].sort((a, b) => s(a.updateTimestamp).localeCompare(s(b.updateTimestamp))).forEach((row) => {
      const grams = pick(row);
      if (grams > 0) map.set(s(row.jobNo).toLowerCase(), grams);
    });
    return map;
  };
  const boardlineGramsByJob = latestWeightByJob(lists.boardlineQc, (row) => n(row.sheetWeightGrams));
  const jobKey = (value) => s(value).toUpperCase();
  const boardQcJobs = new Set((lists.boardlineQc || []).map((row) => jobKey(row.jobNo)).filter(Boolean));
  const printQcJobs = new Set((lists.printingQc || []).map((row) => jobKey(row.jobNo)).filter(Boolean));
  const printingGramsByJob = latestWeightByJob(lists.printingQc, (row) => n(row.boxWeightGrams));
  const firstScheduleById = firstById(schedules);
  const companyById = firstById(companies);
  const firmById = firstById(firms);
  const scheduleMap = new Map(schedules.map((row) => [row.id, row]));
  const invoiceMap = new Map(invoices.map((row) => [row.id, row]));
  const truckMap = new Map(trucks.map((row) => [row.id, row]));
  const stockItemById = new Map(stockItems.map((item) => [s(item.id), item]));
  const stockByErp = new Map(stockItems.map((item) => [s(item.erp || item.erpCode || item.masterItemNameErpCode), { name: s(item.name || item.itemName), balance: n(item.balance) }]));
  const invoiceLinesBySlip = /* @__PURE__ */ new Map();
  invoiceLines.forEach((line) => {
    const list = invoiceLinesBySlip.get(line.loadingSlipId) || [];
    list.push(line);
    invoiceLinesBySlip.set(line.loadingSlipId, list);
  });
  const processingByJob = /* @__PURE__ */ new Map();
  processing.forEach((entry) => {
    const list = processingByJob.get(entry.productionId) || [];
    list.push(entry);
    processingByJob.set(entry.productionId, list);
  });
  const dispatchByProduction = /* @__PURE__ */ new Map();
  const addDispatch = (productionId, qty, date = "", slip) => {
    if (!productionId || !Number.isFinite(qty) || qty <= 0) return;
    const current = dispatchByProduction.get(productionId) || { qty: 0, date: "", slips: [], invoiceIds: /* @__PURE__ */ new Set() };
    current.qty += qty;
    current.date = current.date || date;
    if (slip && !current.slips.some((item) => item.id === slip.id)) current.slips.push(slip);
    if (slip?.invoiceId) current.invoiceIds.add(slip.invoiceId);
    dispatchByProduction.set(productionId, current);
  };
  const loadingByJob = buildJobLoadingRecords(productions, slips, plans, { includeOpeningStock: true });
  const invoicedQtyByProduction = /* @__PURE__ */ new Map();
  const dispatchQtyByJobInvoice = /* @__PURE__ */ new Map();
  loadingByJob.forEach((records, productionId) => records.forEach(({ slip, qty, itemIds }) => {
    addDispatch(productionId, qty, isoDateText(slip.date), slip);
    const dispatch = dispatchByProduction.get(productionId);
    const invoicedOnSlip = /* @__PURE__ */ new Set();
    invoiceLinesBySlip.get(slip.id)?.forEach((line) => {
      if (line.invoiceId && (!line.itemId || !itemIds.length || itemIds.includes(s(line.itemId).toLowerCase()))) {
        dispatch?.invoiceIds.add(line.invoiceId);
        invoicedQtyByProduction.set(productionId, (invoicedQtyByProduction.get(productionId) || 0) + n(line.qty));
        invoicedOnSlip.add(line.invoiceId);
      }
    });
    invoicedOnSlip.forEach((invoiceId) => {
      const byInvoice = dispatchQtyByJobInvoice.get(productionId) || /* @__PURE__ */ new Map();
      byInvoice.set(invoiceId, (byInvoice.get(invoiceId) || 0) + n(qty));
      dispatchQtyByJobInvoice.set(productionId, byInvoice);
    });
  }));
  return productions.filter((production) => production.status !== "Cancelled").map((production) => {
    const order = orderMap.get(firstScheduleById.get(production.scheduleId)?.orderId || "");
    const schedule = scheduleMap.get(production.scheduleId || "");
    const company = companyById.get(order?.companyId || production.companyId);
    const firmName = s(production.firmName || order?.firmName || firmById.get(production.firmId)?.firmName);
    const jobNo = s(production.transactionNo || production.jobCardNo);
    const erp = s(production.erpCode || production.masterErp || production.erp);
    const stockItem = stockByErp.get(erp);
    const itemName = s(stockItem?.name || production.itemName || production.name);
    const productionRows = processingByJob.get(production.id) || [];
    const boardline = productionRows.filter((entry) => /corrugation|pasting|stitching|slotting|punching|gluing/i.test(entry.machineName)).reduce((sum, entry) => sum + n(entry.qty), 0);
    const printing = productionRows.filter((entry) => /printing/i.test(entry.machineName)).reduce((sum, entry) => sum + n(entry.qty), 0);
    const printedOn = (name) => productionRows.filter((entry) => /printing/i.test(entry.machineName) && s(entry.printingMachine) === name).reduce((sum, entry) => sum + n(entry.qty), 0);
    const printBig = printedOn("Big Printer");
    const printSmall = printedOn("Small Printer");
    const dispatch = dispatchByProduction.get(production.id) || { qty: 0, date: "", slips: [], invoiceIds: /* @__PURE__ */ new Set() };
    const relatedInvoices = Array.from(dispatch.invoiceIds).map((id) => invoiceMap.get(id)).filter(Boolean);
    relatedInvoices.sort((a, b) => isoDateText(a.tallyInvDate || a.date).localeCompare(isoDateText(b.tallyInvDate || b.date)));
    const invoiceValues = relatedInvoices.map((invoice) => money(n(invoice.totalBeforeGst)));
    const invoiceDates = relatedInvoices.map((invoice) => isoDateText(invoice.tallyInvDate || invoice.date));
    const loadingRecords = (loadingByJob.get(production.id) || []).map(({ slip, qty }) => ({
      slipNo: s(slip.slipNo),
      date: isoDateText(slip.date),
      qty: money(qty),
      vehicle: s(slip.truckNo || truckMap.get(slip.truckId)?.truckNo)
    }));
    const dispatchedQty = loadingRecords.slice(0, 6).reduce((sum, record) => sum + n(record.qty), 0);
    const dispatchedQty3 = loadingRecords.slice(0, 3).reduce((sum, record) => sum + n(record.qty), 0);
    const vehicle = Array.from(new Set(loadingRecords.map((record) => record.vehicle).filter(Boolean))).join(", ");
    const planned = n(production.plannedQty || production.qty || schedule?.qty);
    const pprUsed = n(production.actualPaperUsed);
    const planPaper = n(production.totalPaperWeight);
    const sheetWeightKg = n(production.sheetWeight) || (planned > 0 && planPaper > 0 ? planPaper / planned : 0);
    const pprRqd = boardline > 0 && sheetWeightKg > 0 ? money(sheetWeightKg * boardline) : planPaper;
    const ups = n(production.ups);
    const catalogItem = stockItemById.get(s(production.itemId));
    const cuttingMm = n(production.cuttingWithTrimming) || n(catalogItem?.cuttingSize) || n(catalogItem?.cuttingSizeLengthPiece);
    const linearMeter = ups > 0 && cuttingMm > 0 ? money(boardline / ups * (cuttingMm / 1e3)) : 0;
    const jobWeight = n(production.totalWeightOfSet) * planned;
    const rate = n(production.rate || order?.rate);
    const fgStock = stockItem?.balance || 0;
    const wastage = getProductionWastageTotals(production, productionRows);
    const realizationRaw = String(production.realizationPerKg ?? "").trim();
    const realizationValue = realizationRaw === "" || !Number.isFinite(Number(realizationRaw)) ? "" : Number(realizationRaw);
    const isComplete = (pattern, producedQty) => productionRows.some((entry) => pattern.test(entry.machineName) && s(entry.completionStatus || "Full") === "Full") || planned > 0 && producedQty >= planned;
    const jobClosed = s(production.closeBy).toLowerCase() === "yes" && Boolean(s(production.closeDate));
    const loadingStarted = dispatchedQty > 0;
    const stage = jobClosed ? "Job Closed" : !loadingStarted && !(boardline > 0) ? "Pending Corrugation" : !loadingStarted && isProductionPendingConsumption(production, pprUsed) ? "Pending Material Issue" : !loadingStarted && !isComplete(/corrugation/i, productionRows.filter((entry) => /corrugation/i.test(entry.machineName)).reduce((sum, entry) => sum + n(entry.qty), 0)) ? "Pending Corrugation" : !loadingStarted && !isComplete(/printing/i, printing) ? "Pending Printing" : planned > 0 && dispatchedQty >= planned ? "Pending Job Closure" : "Pending Loading";
    const jobDispatchByInvoice = dispatchQtyByJobInvoice.get(production.id) || /* @__PURE__ */ new Map();
    const dispatchQtys = relatedInvoices.map((invoice) => money(jobDispatchByInvoice.get(invoice.id) || 0));
    const totalDispatchQty = money(dispatchQtys.reduce((sum, value) => sum + value, 0));
    const totalDispatch = totalDispatchQty;
    const totalLoading = money(loadingRecords.reduce((sum, record) => sum + n(record.qty), 0));
    const totalInvoiceValue = money(invoiceValues.slice(0, 6).reduce((sum, value) => sum + value, 0));
    const invoiceNos = relatedInvoices.map((invoice) => s(invoice.invoiceNo || invoice.tallyInvNo)).filter(Boolean).join(", ");
    const boardGrams = boardlineGramsByJob.get(jobNo.toLowerCase()) || printingGramsByJob.get(jobNo.toLowerCase()) || 0;
    const actualRealization = rate > 0 && boardGrams > 0 ? money(rate / (boardGrams / 1e3)) : "";
    const pdiResult = normalizeQcResult(findLatestInspection(lists.inspections || [], s(production.id), jobNo)?.result);
    const pdiReport = pdiResult === "QC PASS" || pdiResult === "QC FAIL" ? pdiResult : "";
    const hasPrinting = printing > 0;
    const fgLeft = hasPrinting ? money(Math.max(0, printing - totalDispatchQty)) : "";
    const overDispatched = hasPrinting && totalDispatchQty > printing ? 1 : "";
    const row = {
      "Job No.": jobNo,
      Date: isoDateText(production.date),
      "Party Name": s(production.companyName || company?.name),
      "Item Name": itemName,
      ERP: erp,
      "Planned Qty": planned,
      "FG Stock": fgStock,
      "Job Weight": money(jobWeight),
      "Customer Complaint": "",
      "PDI REPORT": pdiReport,
      "Realization / kg": realizationValue,
      Meter: linearMeter,
      "Cutting Size": [production.length, production.breadth].filter((value) => n(value) > 0).map((value) => String(Number(n(value).toFixed(2)))).join(" x "),
      UPS: n(production.ups),
      "Sheets prdcd": n(production.productionOutputQty),
      "Plate per box": n(production.setsPerBox),
      "Boardline Prod.": boardline,
      "Printing prod.": printing,
      __printBobst: Math.max(0, printing - printBig - printSmall),
      __printBig: printBig,
      __printSmall: printSmall,
      "PPR Rqd.": pprRqd,
      __pprPlan: planPaper,
      "PPR Used": pprUsed,
      "Paper Wastage": pprUsed && pprRqd ? money(pprUsed - pprRqd) : "",
      "Boardline Wastage": hasPrinting ? money(boardline - printing) : "",
      __boardlineWastageKg: money(wastage.corrugationKg),
      __overDispatched: overDispatched,
      "Actual Realization / kg": actualRealization,
      "Dispatched Qty": money(dispatchedQty),
      "Dispatched Qty (3 slips)": money(dispatchedQty3),
      "Total Dispatch": totalDispatch,
      "Total Loading": totalLoading,
      "Total Invoice Value": totalInvoiceValue,
      "Invoice No": invoiceNos,
      "Dispatch Date": invoiceDates[0] || "",
      "Vehicle No": vehicle,
      "App Stock": fgStock,
      "Invoice Value 1": invoiceValues[0] ?? "",
      "Invoice Value 2": invoiceValues[1] ?? "",
      "Invoice Value 3": invoiceValues[2] ?? "",
      "Invoice No. 1": s(relatedInvoices[0]?.invoiceNo || relatedInvoices[0]?.tallyInvNo),
      "Invoice Date 1": invoiceDates[0] || "",
      "Invoice No. 2": s(relatedInvoices[1]?.invoiceNo || relatedInvoices[1]?.tallyInvNo),
      "Invoice Date 2": invoiceDates[1] || "",
      "Invoice No. 3": s(relatedInvoices[2]?.invoiceNo || relatedInvoices[2]?.tallyInvNo),
      "Invoice Date 3": invoiceDates[2] || "",
      "Invoice No. 4": s(relatedInvoices[3]?.invoiceNo || relatedInvoices[3]?.tallyInvNo),
      "Invoice No. 5": s(relatedInvoices[4]?.invoiceNo || relatedInvoices[4]?.tallyInvNo),
      "Invoice No. 6": s(relatedInvoices[5]?.invoiceNo || relatedInvoices[5]?.tallyInvNo),
      "Invoice Value 4": invoiceValues[3] ?? "",
      "Invoice Value 5": invoiceValues[4] ?? "",
      "Invoice Value 6": invoiceValues[5] ?? "",
      "Dispatch Qty 1": dispatchQtys[0] ?? "",
      "Dispatch Date 1": invoiceDates[0] || "",
      "Dispatch Qty 2": dispatchQtys[1] ?? "",
      "Dispatch Date 2": invoiceDates[1] || "",
      "Dispatch Qty 3": dispatchQtys[2] ?? "",
      "Dispatch Date 3": invoiceDates[2] || "",
      "Dispatch Qty 4": dispatchQtys[3] ?? "",
      "Dispatch Date 4": invoiceDates[3] || "",
      "Dispatch Qty 5": dispatchQtys[4] ?? "",
      "Dispatch Date 5": invoiceDates[4] || "",
      "Dispatch Qty 6": dispatchQtys[5] ?? "",
      "Dispatch Date 6": invoiceDates[5] || "",
      "Loading No 1": loadingRecords[0]?.slipNo || "",
      "Loading Date 1": loadingRecords[0]?.date || "",
      "Loading Qty 1": loadingRecords[0]?.qty ?? "",
      "Vehicle 1": loadingRecords[0]?.vehicle || "",
      "Loading No 2": loadingRecords[1]?.slipNo || "",
      "Loading Date 2": loadingRecords[1]?.date || "",
      "Loading Qty 2": loadingRecords[1]?.qty ?? "",
      "Vehicle 2": loadingRecords[1]?.vehicle || "",
      "Loading No 3": loadingRecords[2]?.slipNo || "",
      "Loading Date 3": loadingRecords[2]?.date || "",
      "Loading Qty 3": loadingRecords[2]?.qty ?? "",
      "Vehicle 3": loadingRecords[2]?.vehicle || "",
      "Loading No 4": loadingRecords[3]?.slipNo || "",
      "Loading Date 4": loadingRecords[3]?.date || "",
      "Loading Qty 4": loadingRecords[3]?.qty ?? "",
      "Vehicle 4": loadingRecords[3]?.vehicle || "",
      "Loading No 5": loadingRecords[4]?.slipNo || "",
      "Loading Date 5": loadingRecords[4]?.date || "",
      "Loading Qty 5": loadingRecords[4]?.qty ?? "",
      "Vehicle 5": loadingRecords[4]?.vehicle || "",
      "Loading No 6": loadingRecords[5]?.slipNo || "",
      "Loading Date 6": loadingRecords[5]?.date || "",
      "Loading Qty 6": loadingRecords[5]?.qty ?? "",
      "Vehicle 6": loadingRecords[5]?.vehicle || "",
      "FG LEFT": fgLeft,
      Rate: rate,
      Status: !jobClosed && printing > 0 && !(totalLoading > 0) && !(totalDispatchQty > 0) ? "Printed but Not Loaded" : !jobClosed && printing > 0 && !(totalDispatchQty > 0) ? "Printed but Never Dispatched" : stage,
      "Printing Wastage": productionRows.filter((entry) => /printing/i.test(entry.machineName)).reduce((sum, entry) => sum + n(entry.misprinting), 0),
      "Sale Value": money(dispatchedQty * rate),
      "Sale Value (3 slips)": money(dispatchedQty3 * rate),
      "FINAL FG LEFT": fgLeft,
      "wip value": money(Math.max(0, planned - dispatchedQty) * rate),
      Remarks: s(production.remarks),
      "Dispatched From FG": dispatchedQty ? "Yes" : "",
      Value: money(dispatchedQty * rate),
      Timestamp: isoDateText(production.updateTimestamp),
      "App sale value": money(dispatchedQty * rate)
    };
    const preApp = [
      ...preAppByJob.get(production.id) || [],
      ...preAppByJob.get(`job:${jobNo.toUpperCase()}`) || [],
      ...s(production.jobCardNo) && s(production.jobCardNo) !== jobNo ? preAppByJob.get(`job:${s(production.jobCardNo).toUpperCase()}`) || [] : []
    ].filter((row2, index, all) => all.findIndex((other) => other.id === row2.id) === index);
    if (preApp.length) {
      const combined = combineWithPreApp(preApp, loadingRecords);
      const preAppQty = combined.filter((record) => record.preApp).reduce((sum, record) => sum + record.qty, 0);
      const preAppDates = combined.filter((record) => record.preApp && record.date).map((record) => record.date).sort();
      const totalQty = combined.slice(0, 6).reduce((sum, record) => sum + record.qty, 0);
      const totalQty3 = combined.slice(0, 3).reduce((sum, record) => sum + record.qty, 0);
      const firstDate = [preAppDates[0], invoiceDates[0]].filter(Boolean).sort()[0] || "";
      if (preAppQty > 0 && (row.Status === "Printed but Never Dispatched" || row.Status === "Printed but Not Loaded")) row.Status = stage;
      row["Pre-App Dispatched Qty"] = money(preAppQty);
      row["Pre-App Sale Value"] = money(preAppQty * rate);
      row["Pre-App Loading No"] = combined.filter((record) => record.preApp).map((record) => record.slipNo).filter(Boolean).join(", ");
      row["Pre-App Invoice No"] = preApp.map((entry) => s(entry.invoiceNo)).filter(Boolean).join(", ");
      row["Pre-App Invoice Date"] = preAppDates[0] || "";
      row["Dispatched Qty incl. Pre-App"] = money(totalQty);
      row["Dispatched Qty incl. Pre-App (3 slips)"] = money(totalQty3);
      row["Sale Value incl. Pre-App"] = money(totalQty * rate);
      row["Sale Value incl. Pre-App (3 slips)"] = money(totalQty3 * rate);
      row["Invoice Date 1 incl. Pre-App"] = firstDate;
    } else {
      row["Dispatched Qty incl. Pre-App"] = money(dispatchedQty);
      row["Dispatched Qty incl. Pre-App (3 slips)"] = money(dispatchedQty3);
      row["Sale Value incl. Pre-App"] = money(dispatchedQty * rate);
      row["Sale Value incl. Pre-App (3 slips)"] = money(dispatchedQty3 * rate);
      row["Invoice Date 1 incl. Pre-App"] = invoiceDates[0] || "";
    }
    row["Board QC"] = boardQcJobs.has(jobKey(jobNo)) || s(production.jobCardNo) && boardQcJobs.has(jobKey(production.jobCardNo)) ? "Done" : "";
    row["Print QC"] = printQcJobs.has(jobKey(jobNo)) || s(production.jobCardNo) && printQcJobs.has(jobKey(production.jobCardNo)) ? "Done" : "";
    row["Job Closed"] = s(production.closeBy).toLowerCase() === "yes" ? "Yes" : "";
    row["Close Date"] = isoDateText(production.closeDate);
    row.__productionId = production.id;
    row.__firmName = s(production.firmName || firmById.get(production.firmId)?.firmName);
    return row;
  });
}

// src/lib/reports/qcMasterData.ts
var text3 = (value) => String(value ?? "").trim();
var sourceValue = (...candidates) => {
  const selected = candidates.find(([value]) => text3(value));
  return selected ? { value: text3(selected[0]), source: selected[1] } : { value: "", source: "Empty / Not Available" };
};
function buildQcMasterRows(items, orders, companies, boardChecks, printingChecks, qcUpdates) {
  const companyById = new Map(companies.map((company) => [company.id, company.name]));
  const newest = (a, b) => text3(b.updatedAt || b.updateTimestamp || b.timestamp || b.orderDate).localeCompare(text3(a.updatedAt || a.updateTimestamp || a.timestamp || a.orderDate));
  const newestIndex = (list, erpOf, idOf) => {
    const byErp = /* @__PURE__ */ new Map(), byId = /* @__PURE__ */ new Map();
    const keep = (map, key6, row) => {
      if (!key6) return;
      const prev = map.get(key6);
      if (!prev || newest(row, prev) < 0) map.set(key6, row);
    };
    for (const row of list) {
      keep(byErp, erpOf(row), row);
      keep(byId, idOf(row), row);
    }
    return (erp, id) => {
      const a = erp ? byErp.get(erp) : void 0, b = id ? byId.get(id) : void 0;
      return a && b ? newest(a, b) <= 0 ? a : b : a || b;
    };
  };
  const orderOf = newestIndex(orders, (row) => text3(row.erp || row.erpCode), (row) => text3(row.itemId || row.npdId));
  const boardOf = newestIndex(boardChecks, (row) => text3(row.erp || row.erpCode), (row) => text3(row.itemId || row.npdId));
  const printingOf = newestIndex(printingChecks, (row) => text3(row.erp || row.erpCode), (row) => text3(row.itemId || row.npdId));
  const updateOf = newestIndex(qcUpdates, (row) => text3(row.erpNo).toLowerCase(), (row) => text3(row.npdId));
  const result = items.map((item) => {
    const erp = text3(item.erp);
    const id = text3(item.id);
    const order = orderOf(erp, id);
    const board = boardOf(erp, id);
    const printing = printingOf(erp, id);
    const latestUpdate = updateOf(erp.toLowerCase(), id);
    const cells = {};
    const sources = {};
    const put = (column, selected) => {
      cells[column] = selected.value;
      sources[column] = selected.source;
    };
    put("ERP", sourceValue([item.erp, "NPD"]));
    put("Party Name", sourceValue([order && companyById.get(order.companyId), "Orders / Company"], [item.customer, "NPD"]));
    put("Item Name", sourceValue([item.name, "NPD"]));
    put("Artwork", sourceValue([item.url, "NPD"], [printing?.standardArtwork, "Printing QC"], [board?.printingArtwork, "Boardline QC"]));
    put("Spec", sourceValue([item.artworkUpload || item.artwork || item.spec, "NPD"], [printing?.standardBoxSize, "Printing QC"], [board?.standard, "Boardline QC"]));
    put("Block No.", sourceValue());
    put("Block Location", sourceValue());
    const status = /^(no|inactive|removed|false|0)$/i.test(text3(item.status ?? item.active)) || /removed|inactive/i.test(text3(item.syncStatus)) ? "Inactive" : "Active";
    put("Status", { value: status, source: "NPD" });
    put("File No.", sourceValue([latestUpdate?.fileNo, "QC Update"]));
    put("Index No", sourceValue([latestUpdate?.indexNo, "QC Update"]));
    put("ZONE NO.", sourceValue([latestUpdate?.zoneNo, "QC Update"]));
    put("Sample No.", sourceValue([latestUpdate?.sampleNo, "QC Update"], [printing?.samplingCheckNo, "Printing QC"], [board?.samplingCheckNo, "Boardline QC"]));
    put("Printing Colour 1", sourceValue([item.printingColour1, "NPD"], [printing?.printingColor1Standard, "Printing QC"], [printing?.colour1Actual, "Printing QC"]));
    put("Printing colour 2", sourceValue([item.printingColour2, "NPD"], [printing?.printingColour2Standard, "Printing QC"], [printing?.colour2Actual, "Printing QC"]));
    put("Composite GSM (+-3%) g", sourceValue([item.gsmLeastCost || item.gsm, "NPD"]));
    put("Individual Layer GSM", sourceValue([[item.l1, item.f1, item.l2, item.f2, item.l3, item.f3].filter((value) => text3(value)).join(" / "), "NPD"]));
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
    const colourCount = [cells["Printing Colour 1"], cells["Printing colour 2"], cells["Printing colour 3"]].filter((c) => c && String(c.value ?? c).trim()).length || "";
    put("TOTAL NO. OF COLOURS", { value: String(colourCount), source: colourCount ? "Derived" : "Empty / Not Available" });
    put("Ply", sourceValue([item.ply, "NPD"]));
    put("Flute", sourceValue([item.flute, "NPD"]));
    put("D1", sourceValue());
    put("110", sourceValue());
    return { __id: text3(item.id), __erp: erp, __name: text3(item.name), __isPreview: Boolean(order || board || printing || latestUpdate), ...cells, __source: sources };
  });
  return result;
}

// src/lib/productionScheduleQty.ts
var linkedSourceJobId = (production) => String(production.phpScheduledJobId || production.plateScheduledJobId || "").trim();
function isSecondaryLinkedJob(production, orderItemSource) {
  if (!linkedSourceJobId(production)) return false;
  const source = String(orderItemSource || "FG").trim().toUpperCase();
  return source !== "PHP" && source !== "PLATE";
}

// src/lib/orderCancelRule.ts
var ORDER_CANCEL_RULE_FROM = "2026-11-17";
function usesOrderLevelCancel(order) {
  return String(order?.orderDate || "").slice(0, 10) >= ORDER_CANCEL_RULE_FROM;
}

// src/lib/scrapSales.ts
var text4 = (value) => String(value ?? "").trim();
var isMeghaTrading = (name) => /megha\s*trading/i.test(text4(name));
var isCorrugatedScrap = (itemName) => /scrap/i.test(text4(itemName)) && !/core\s*pipe/i.test(text4(itemName));

// src/lib/reports/summarySheetTiles.ts
function computePhpPlateCounts(lists) {
  const jobs = [...lists.phpJobs || [], ...lists.plateJobs || []].filter((job) => job.status !== "Cancelled");
  const filled = (value) => s(value) !== "";
  const scheduling = jobs.filter((job) => !filled(job.scheduledDate) || !filled(job.shift) || !filled(job.methodology) || !(n(job.plannedQty) > 0)).length;
  const open = jobs.filter((job) => job.status !== "Completed");
  const sequence = open.filter((job) => filled(job.scheduledDate) && filled(job.shift) && filled(job.methodology) && !filled(job.sequence)).length;
  const production = open.filter((job) => filled(job.scheduledDate) && filled(job.shift) && filled(job.sequence) && (!filled(job.jobCompletionTimeOutput) || !(n(job.productionOutputQty) > 0))).length;
  const jobQty = (job) => n(job.plannedQty) > 0 ? n(job.plannedQty) : n(job.qty);
  const schedulingQty = jobs.filter((job) => !filled(job.scheduledDate) || !filled(job.shift) || !filled(job.methodology) || !(n(job.plannedQty) > 0)).reduce((sum, job) => sum + jobQty(job), 0);
  const productionQty = open.filter((job) => filled(job.scheduledDate) && filled(job.shift) && filled(job.sequence) && (!filled(job.jobCompletionTimeOutput) || !(n(job.productionOutputQty) > 0))).reduce((sum, job) => sum + Math.max(0, jobQty(job) - n(job.productionOutputQty)), 0);
  return { scheduling, sequence, production, schedulingQty, productionQty };
}
var STORE_STOCK_TILES = [
  { id: "starch", label: "Starch", keywords: ["starch", "corrugation gum", "pasting gum"], red: 4e3, green: 7e3, tone: "bg-[#ffd966] text-slate-950" },
  { id: "fevicol", label: "Fevicol", keywords: ["fevicol"], red: 200, green: 400, tone: "bg-[#ffd966] text-slate-950" },
  { id: "diesel", label: "Diesel", keywords: ["diesel"], red: 500, green: 1e3, tone: "bg-[#e69138] text-slate-950" },
  { id: "firewood", label: "Firewood", keywords: ["firewood", "fire wood"], red: 2e4, green: 4e4, tone: "bg-[#93c47d] text-slate-950" },
  { id: "strapping", label: "Strapping Roll", keywords: ["strapping"], red: 30, green: 60, tone: "bg-[#ffd966] text-slate-950" }
];
function computeStoreStocks(lists) {
  const materials = (lists.materials || []).filter((material) => String(material.type || "") !== "Reel");
  const firmOpenings = /* @__PURE__ */ new Map();
  (lists.materialFirmOpenings || []).forEach((row) => firmOpenings.set(String(row.materialId), (firmOpenings.get(String(row.materialId)) || 0) + n(row.openingQty)));
  const receipts = /* @__PURE__ */ new Map();
  (lists.materialIn || []).forEach((receipt) => {
    if (receipt.mrrType === "Reel" || isCancelled(receipt)) return;
    (receipt.lines || []).forEach((line) => {
      const id = String(line.itemId || line.npdId || "").trim();
      if (!id || line.lineType === "Service") return;
      receipts.set(id, (receipts.get(id) || 0) + n(line.actualQty ?? line.qty ?? line.invoiceQty));
    });
  });
  const issues = /* @__PURE__ */ new Map();
  (lists.issueLines || []).forEach((line) => issues.set(String(line.materialId), (issues.get(String(line.materialId)) || 0) + n(line.qty)));
  getMaterialLoadedQtyByMaterial(lists.slips || []).forEach((byFirm, materialId) => {
    const loaded = [...byFirm.values()].reduce((sum, qty) => sum + qty, 0);
    issues.set(materialId, (issues.get(materialId) || 0) + loaded);
  });
  const result = {};
  STORE_STOCK_TILES.forEach((tile) => {
    const matched = materials.filter((material) => {
      const name = s(material.name).toLowerCase();
      return tile.keywords.some((keyword) => name.includes(keyword));
    });
    if (!matched.length) {
      result[tile.id] = null;
      return;
    }
    const qty = matched.reduce((sum, material) => {
      const id = String(material.id);
      const opening = firmOpenings.has(id) ? firmOpenings.get(id) || 0 : n(material.openingQty);
      return sum + opening + (receipts.get(id) || 0) - (issues.get(id) || 0);
    }, 0);
    result[tile.id] = { qty: Math.round(qty * 100) / 100, unit: s(matched[0].unit || matched[0].uom), materials: matched.map((material) => s(material.name)) };
  });
  return result;
}
var isCancelled = (row) => /cancel/i.test(String(row?.status || "")) || Boolean(row?.cancelledAt);
function computeSummarySheetExtras(lists, npdItems) {
  const firmName = new Map((lists.firms || []).map((firm) => [String(firm.id), s(firm.firmName)]));
  const companyName = new Map((lists.companies || []).map((company) => [String(company.id), s(company.name || company.companyName)]));
  const itemById = new Map(npdItems.map((item) => [String(item.id), { name: s(item.name || item.itemName), erp: s(item.erp || item.erpCode) }]));
  const orders = (lists.orders || []).filter((order) => !isCancelled(order));
  const orderById = new Map(orders.map((order) => [String(order.id), order]));
  const orderFirm = (order) => s(order.firmName) || firmName.get(String(order.firmId)) || "";
  const orderParty = (order) => s(order.companyName) || companyName.get(String(order.companyId)) || "";
  const orderItem = (order) => itemById.get(String(order.npdId || order.itemId)) || { name: s(order.itemName), erp: s(order.erpCode) };
  const round = (value) => Math.round(value * 100) / 100;
  const planScheduleById = new Map((lists.plans || []).map((plan) => [String(plan.id), String(plan.scheduleId || "")]));
  const slips = (lists.slips || []).filter((slip) => !isCancelled(slip));
  const loadedBySchedule = /* @__PURE__ */ new Map();
  slips.forEach((slip) => (slip.lines || []).forEach((line) => {
    const scheduleId = planScheduleById.get(String(line?.dispatchPlanId || "").trim());
    if (scheduleId) loadedBySchedule.set(scheduleId, (loadedBySchedule.get(scheduleId) || 0) + n(line?.loadedQty));
  }));
  const pendingOrders = [];
  const scheduledByOrder = /* @__PURE__ */ new Map();
  (lists.schedules || []).forEach((schedule) => {
    const order = orderById.get(String(schedule.orderId));
    if (!order) return;
    const takenQty = usesOrderLevelCancel(order) ? Math.max(n(schedule.qty) - n(schedule.canceledQty), 0) : n(schedule.qty);
    scheduledByOrder.set(String(order.id), (scheduledByOrder.get(String(order.id)) || 0) + takenQty);
    const pending = n(schedule.qty) - n(schedule.canceledQty) - (loadedBySchedule.get(String(schedule.id)) || 0);
    if (pending <= 0) return;
    const item = orderItem(order);
    pendingOrders.push([isoDateText(schedule.scheduledDate), orderFirm(order), orderParty(order), item.name, item.erp, round(pending * n(order.rate))]);
  });
  const pendingScheduling = orders.filter((order) => order.status === "Pending Scheduling").map((order) => {
    const item = orderItem(order);
    return [isoDateText(order.orderDate), orderFirm(order), orderParty(order), item.name, item.erp, round(Math.max(0, n(order.qty) - (scheduledByOrder.get(String(order.id)) || 0) - n(order.cancelledQty)) * n(order.rate))];
  }).filter((record) => record[5] > 0);
  const scheduleById = new Map((lists.schedules || []).map((schedule) => [String(schedule.id), schedule]));
  const linkedSchedule = /* @__PURE__ */ new Map();
  [...lists.phpJobs || [], ...lists.plateJobs || []].forEach((job) => {
    if (job.id && job.scheduleId) linkedSchedule.set(String(job.id).trim(), String(job.scheduleId).trim());
  });
  const orderSourceById = new Map((lists.orders || []).map((order) => [String(order.id), String(order.itemSource || "FG")]));
  const jobQtyBySchedule = /* @__PURE__ */ new Map();
  const jobQtyByOrder = /* @__PURE__ */ new Map();
  (lists.productions || []).forEach((job) => {
    if (job.status === "Cancelled" || job.cancelTimestamp) return;
    const scheduleId = String(job.scheduleId || "").trim() || linkedSchedule.get(String(job.phpScheduledJobId || "").trim()) || linkedSchedule.get(String(job.plateScheduledJobId || "").trim()) || "";
    const orderId = String(scheduleById.get(scheduleId)?.orderId || job.orderId || "").trim();
    if (isSecondaryLinkedJob(job, orderSourceById.get(orderId))) return;
    if (scheduleId) jobQtyBySchedule.set(scheduleId, (jobQtyBySchedule.get(scheduleId) || 0) + n(job.qty));
    if (orderId) jobQtyByOrder.set(orderId, (jobQtyByOrder.get(orderId) || 0) + n(job.qty));
  });
  const cancelByOrder = /* @__PURE__ */ new Map();
  (lists.schedules || []).forEach((schedule) => cancelByOrder.set(String(schedule.orderId), (cancelByOrder.get(String(schedule.orderId)) || 0) + n(schedule.canceledQty)));
  const orderRecord = (order, date, qty) => {
    const item = orderItem(order);
    return [date, orderFirm(order), orderParty(order), item.name, item.erp, round(qty * n(order.rate))];
  };
  const pendingPo = orders.filter((order) => String(order.status || "") !== "Pending PH").map((order) => orderRecord(order, isoDateText(order.orderDate), Math.max(0, n(order.qty) - (cancelByOrder.get(String(order.id)) || 0) - (jobQtyByOrder.get(String(order.id)) || 0)))).filter((record) => record[5] > 0);
  const plans = (lists.plans || []).filter((plan) => !isCancelled(plan));
  const plannedBySchedule = /* @__PURE__ */ new Map();
  plans.forEach((plan) => plannedBySchedule.set(String(plan.scheduleId), (plannedBySchedule.get(String(plan.scheduleId)) || 0) + Math.max(0, n(plan.plannedQty) - n(plan.canceledQty))));
  const missedScheduled = [];
  const pendingDispatchPlan = [];
  (lists.schedules || []).forEach((schedule) => {
    const order = orderById.get(String(schedule.orderId));
    if (!order) return;
    const open = n(schedule.qty) - n(schedule.canceledQty);
    const date = isoDateText(schedule.scheduledDate);
    const noJob = open - (jobQtyBySchedule.get(String(schedule.id)) || 0);
    if (noJob > 0) missedScheduled.push(orderRecord(order, date, noJob));
    const notPlanned = open - (plannedBySchedule.get(String(schedule.id)) || 0);
    if (notPlanned > 0) pendingDispatchPlan.push(orderRecord(order, date, notPlanned));
  });
  const loadedByPlan = /* @__PURE__ */ new Map();
  slips.forEach((slip) => (slip.lines || []).forEach((line) => {
    const planId = String(line?.dispatchPlanId || "").trim();
    if (planId) loadedByPlan.set(planId, (loadedByPlan.get(planId) || 0) + n(line?.loadedQty));
  }));
  const pendingLoadingSlip = [];
  plans.forEach((plan) => {
    const order = orderById.get(String(plan.orderId || scheduleById.get(String(plan.scheduleId))?.orderId || ""));
    if (!order) return;
    const pending = Math.max(0, n(plan.plannedQty) - n(plan.canceledQty)) - (loadedByPlan.get(String(plan.id)) || 0);
    if (pending > 0) pendingLoadingSlip.push(orderRecord(order, isoDateText(plan.date), pending));
  });
  const planById = new Map((lists.plans || []).map((plan) => [String(plan.id), plan]));
  const invoiceRows = (lists.invoices || []).filter((invoice) => !isCancelled(invoice));
  const invoiceIds = new Set(invoiceRows.map((invoice) => String(invoice.id)));
  const invoicedSlipIds = new Set((lists.invoiceLines || []).filter((line) => invoiceIds.has(String(line.invoiceId))).map((line) => String(line.loadingSlipId || "")));
  const pendingInvoicing = slips.filter((slip) => !(slip.invoiceId && invoiceIds.has(String(slip.invoiceId)) || invoicedSlipIds.has(String(slip.id)))).map((slip) => {
    const value = (slip.lines || []).reduce((sum, line) => {
      const plan = planById.get(String(line?.dispatchPlanId || "").trim());
      const order = orderById.get(String(line?.orderId || plan?.orderId || scheduleById.get(String(plan?.scheduleId || ""))?.orderId || ""));
      return sum + n(line?.loadedQty) * n(line?.rate || order?.rate);
    }, 0);
    return [isoDateText(slip.date), firmName.get(String(slip.firmId)) || "", s(slip.companyName) || companyName.get(String(slip.companyId)) || "", "", "", round(value)];
  });
  const loadingSlips = slips.map((slip) => {
    const invoiced = slip.invoiceId && invoiceIds.has(String(slip.invoiceId)) || invoicedSlipIds.has(String(slip.id));
    return [isoDateText(slip.date), firmName.get(String(slip.firmId)) || "", s(slip.companyName) || companyName.get(String(slip.companyId)) || "", "", "", invoiced ? 1 : 0];
  });
  const firmKey = (value) => s(value).toLowerCase().replace(/[^a-z0-9]/g, "");
  const ownFirmKeys = new Set((lists.firms || []).map((firm) => firmKey(firm.firmName)).filter(Boolean));
  const isInterFirm = (invoice) => s(invoice.interFirmFlow).toLowerCase() === "yes" || ownFirmKeys.has(firmKey(s(invoice.companyName) || companyName.get(String(invoice.companyId)) || ""));
  const toInvoiceRecord = (invoice) => [
    isoDateText(invoice.date),
    firmName.get(String(invoice.firmId)) || "",
    s(invoice.companyName) || companyName.get(String(invoice.companyId)) || "",
    "",
    "",
    round(n(invoice.totalAfterGst))
  ];
  const invoices = invoiceRows.filter((invoice) => !isInterFirm(invoice)).map(toInvoiceRecord);
  const interFirmInvoices = invoiceRows.filter(isInterFirm).map(toInvoiceRecord);
  const latestRate = /* @__PURE__ */ new Map();
  orders.forEach((order) => {
    const itemId = String(order.npdId || order.itemId || "");
    const rate = n(order.rate);
    if (!itemId || rate <= 0) return;
    const date = isoDateText(order.orderDate);
    const current = latestRate.get(itemId);
    if (!current || date >= current.date) latestRate.set(itemId, { date, rate });
  });
  const fgStock = npdItems.map((item) => [
    "",
    s(item.firmName),
    "",
    s(item.name || item.itemName),
    s(item.erp || item.erpCode),
    round(Math.max(0, n(item.balance)) * (latestRate.get(String(item.id))?.rate || 0))
  ]).filter((record) => record[5] > 0);
  const fgStockQty = npdItems.filter((item) => n(item.balance) > 0).map((item) => ["", s(item.firmName), "", s(item.name || item.itemName), s(item.erp || item.erpCode), round(n(item.balance))]);
  const meghaIds = new Set((lists.companies || []).filter((company) => isMeghaTrading(company.name || company.companyName)).map((company) => String(company.id)));
  const isMegha = (record) => meghaIds.has(String(record.companyId)) || isMeghaTrading(record.companyName);
  const meghaSlips = slips.filter(isMegha);
  const meghaSlipIds = new Set(meghaSlips.map((slip) => String(slip.id)));
  const scrapSales = [];
  meghaSlips.forEach((slip) => (slip.lines || []).forEach((line) => {
    if (!isCorrugatedScrap(line?.itemName)) return;
    scrapSales.push([isoDateText(slip.date), firmName.get(String(slip.firmId)) || "", "", "", "", round(n(line?.loadedQty))]);
  }));
  const scrapInvoices = new Map(invoiceRows.filter(isMegha).map((invoice) => [String(invoice.id), invoice]));
  (lists.invoiceLines || []).forEach((line) => {
    const invoice = scrapInvoices.get(String(line.invoiceId));
    if (!invoice || !isCorrugatedScrap(line.itemName)) return;
    if (meghaSlipIds.has(String(line.loadingSlipId || invoice.loadingSlipId || ""))) return;
    scrapSales.push([isoDateText(invoice.date), firmName.get(String(invoice.firmId)) || "", "", "", "", round(n(line.qty))]);
  });
  const reelUsage = [];
  const addUsage = (entries, lines, idKey, sign) => {
    const entryById = new Map((entries || []).filter((entry) => !isCancelled(entry)).map((entry) => [String(entry.id), entry]));
    (lines || []).forEach((line) => {
      const entry = entryById.get(String(line[idKey]));
      if (!entry) return;
      reelUsage.push([isoDateText(entry.date), firmName.get(String(entry.firmId)) || "", "", "", "", round(sign * n(line.weightKg))]);
    });
  };
  addUsage(lists.reelIssues, lists.reelIssueLines, "materialIssueId", 1);
  addUsage(lists.reelReturns, lists.reelReturnLines, "materialReturnId", -1);
  const netSales = invoiceRows.filter((invoice) => !isInterFirm(invoice)).map((invoice) => [isoDateText(invoice.date), firmName.get(String(invoice.firmId || invoice.orderFirmId)) || "", s(invoice.companyName) || companyName.get(String(invoice.companyId)) || "", "", "", round(n(invoice.totalBeforeGst))]);
  return { version: 2, reelUsage, netSales, scrapSales, fgStockQty, pendingOrders, pendingScheduling, pendingPo, missedScheduled, pendingDispatchPlan, pendingLoadingSlip, pendingInvoicing, loadingSlips, invoices, interFirmInvoices, fgStock, storeStocks: computeStoreStocks(lists), phpPlate: computePhpPlateCounts(lists) };
}
function computePendingPoDetail(lists, npdItems) {
  const firmName = new Map((lists.firms || []).map((firm) => [String(firm.id), s(firm.firmName)]));
  const companyName = new Map((lists.companies || []).map((company) => [String(company.id), s(company.name || company.companyName)]));
  const itemById = new Map(npdItems.map((item) => [String(item.id), { name: s(item.name || item.itemName), erp: s(item.erp || item.erpCode) }]));
  const orders = (lists.orders || []).filter((order) => !isCancelled(order));
  const scheduleById = new Map((lists.schedules || []).map((schedule) => [String(schedule.id), schedule]));
  const linkedSchedule = /* @__PURE__ */ new Map();
  [...lists.phpJobs || [], ...lists.plateJobs || []].forEach((job) => {
    if (job.id && job.scheduleId) linkedSchedule.set(String(job.id).trim(), String(job.scheduleId).trim());
  });
  const orderSourceById = new Map((lists.orders || []).map((order) => [String(order.id), String(order.itemSource || "FG")]));
  const jobQtyByOrder = /* @__PURE__ */ new Map();
  (lists.productions || []).forEach((job) => {
    if (job.status === "Cancelled" || job.cancelTimestamp) return;
    const scheduleId = String(job.scheduleId || "").trim() || linkedSchedule.get(String(job.phpScheduledJobId || "").trim()) || linkedSchedule.get(String(job.plateScheduledJobId || "").trim()) || "";
    const orderId = String(scheduleById.get(scheduleId)?.orderId || job.orderId || "").trim();
    if (isSecondaryLinkedJob(job, orderSourceById.get(orderId))) return;
    if (orderId) jobQtyByOrder.set(orderId, (jobQtyByOrder.get(orderId) || 0) + n(job.qty));
  });
  const cancelByOrder = /* @__PURE__ */ new Map();
  (lists.schedules || []).forEach((schedule) => cancelByOrder.set(String(schedule.orderId), (cancelByOrder.get(String(schedule.orderId)) || 0) + n(schedule.canceledQty)));
  const round = (value) => Math.round(value * 100) / 100;
  const rows2 = [];
  orders.forEach((order) => {
    if (String(order.status || "") === "Pending PH") return;
    const id = String(order.id);
    const cancelled = cancelByOrder.get(id) || 0;
    const inJobs = jobQtyByOrder.get(id) || 0;
    const pending = Math.max(0, n(order.qty) - cancelled - inJobs);
    if (pending <= 0) return;
    const item = itemById.get(String(order.npdId || order.itemId)) || { name: s(order.itemName), erp: s(order.erpCode) };
    rows2.push({
      orderId: id,
      orderNo: s(order.orderNo),
      orderDate: isoDateText(order.orderDate),
      firm: s(order.firmName) || firmName.get(String(order.firmId)) || "",
      company: s(order.companyName) || companyName.get(String(order.companyId)) || "",
      erp: item.erp || s(order.erpCode),
      item: item.name || s(order.itemName),
      poNumber: s(order.poNumber),
      poType: s(order.poType),
      qty: n(order.qty),
      cancelled,
      inJobs,
      pending,
      rate: n(order.rate),
      value: round(pending * n(order.rate))
    });
  });
  return rows2.sort((a, b) => b.orderDate.localeCompare(a.orderDate));
}

// src/lib/reports/conversionCostDetails.ts
var factoryBuckets = [
  { key: "starch", label: "Starch", keywords: ["starch", "corrugation gum", "pasting gum"], source: "material" },
  { key: "borex", label: "Borex", keywords: ["borex", "borax"], source: "material" },
  { key: "caustic", label: "Caustic", keywords: ["caustic"], source: "material" },
  { key: "ink", label: "INK", keywords: ["ink"], source: "material" },
  { key: "strapping", label: "Strapping Roll", keywords: ["strapping", "sutli", "plastic sutli"], source: "material" },
  { key: "fevicol", label: "Fevicol", keywords: ["fevicol"], source: "material" },
  { key: "stitchingWire", label: "Stitching Wire", keywords: ["stitching wire"], source: "material" },
  { key: "diesel", label: "Diesel", keywords: ["diesel"], source: "both" },
  { key: "firewood", label: "Firewood", keywords: ["firewood", "fire wood"], source: "both" },
  { key: "briquettes", label: "Briquettes", keywords: ["briquette"], source: "both" },
  { key: "woodChips", label: "Wood Chips", keywords: ["wood chip"], source: "both" },
  { key: "salary", label: "Total Salary", keywords: ["salary", "wages", "contractual work"], source: "fixed" },
  { key: "dailyCash", label: "Daily Cash Expenses", keywords: ["daily cash", "cash expense", "petty cash"], source: "fixed" }
];
function normalizeExpenseLines2(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}
function toDateOnly(value) {
  if (!value) return "";
  const trimmed = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const isoDatePrefix = /^(\d{4}-\d{2}-\d{2})[T\s]/.exec(trimmed);
  if (isoDatePrefix) return isoDatePrefix[1];
  const ddmmyyyy = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(trimmed);
  if (ddmmyyyy) return `${ddmmyyyy[3]}-${ddmmyyyy[2]}-${ddmmyyyy[1]}`;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return "";
  const year = parsed.getFullYear();
  const month = String(parsed.getMonth() + 1).padStart(2, "0");
  const day = String(parsed.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
function parseDate(value) {
  const dateValue = toDateOnly(value);
  if (!dateValue) return null;
  const [year, month, day] = dateValue.split("-").map(Number);
  const parsed = new Date(year, month - 1, day);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
function normalizeDateTime(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}
function isWithinRange(value, fromDate, toDate) {
  const parsed = parseDate(value);
  if (!parsed) return false;
  const time = normalizeDateTime(parsed);
  const from = parseDate(fromDate);
  const to = parseDate(toDate);
  if (from && time < normalizeDateTime(from)) return false;
  if (to && time > normalizeDateTime(to)) return false;
  return true;
}
function round26(value) {
  return Number(Number(value || 0).toFixed(2));
}
function normalizeText(value) {
  return String(value || "").trim().toLowerCase();
}
function normalizeLoose(value) {
  return normalizeText(value).replace(/[^a-z0-9]+/g, "");
}
function getBucketForText(text7, source) {
  const normalized2 = normalizeText(text7);
  return factoryBuckets.find((bucket) => {
    if (bucket.source !== "both" && bucket.source !== source) return false;
    return bucket.keywords.some((keyword) => normalized2.includes(keyword));
  });
}
function getLineAmount2(line, materials, materialIn) {
  const savedAmount = Number(line.amount || 0);
  if (savedAmount > 0) return savedAmount;
  const qty = Number(line.qty || 0);
  const savedRate = Number(line.rate || 0);
  if (savedRate > 0) return qty * savedRate;
  return resolveMaterialIssueRate(line.materialId, materials, materialIn, qty, { useLatestRateAsOpeningRate: true }).amount;
}
function getReelRateForSlip2({
  slip,
  materialInMap,
  materialMap
}) {
  if (!slip) return 0;
  const receipt = materialInMap.get(slip.materialInId);
  const line = receipt?.lines.find((entry) => entry.id === slip.materialLineId);
  const material = materialMap.get(slip.materialId);
  return Number(line?.invoiceRate ?? line?.poRate ?? line?.rate ?? material?.openingRate ?? 0);
}
function getProductionFfg(production) {
  return Number(production.prodFromFFG || 0);
}
function getProductionFfgDate(production) {
  return production.ffgTimestamp || production.date;
}
function getExpenseMonthDate(record) {
  const [startYearText] = String(record.fy || getCurrentFinancialYear()).split("-");
  const startYear = 2e3 + Number(startYearText || 0);
  const month = Number(record.month || 0);
  const year = month >= 4 ? startYear : startYear + 1;
  return new Date(year, month - 1, 1);
}
function isExpenseInRange(record, fromDate, toDate) {
  const monthStart = getExpenseMonthDate(record);
  const monthEnd = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0);
  const from = parseDate(fromDate);
  const to = parseDate(toDate);
  if (from && normalizeDateTime(monthEnd) < normalizeDateTime(from)) return false;
  if (to && normalizeDateTime(monthStart) > normalizeDateTime(to)) return false;
  return true;
}
function computeConversionCostBase(lists, fromDate, toDate) {
  const { materialIssues, issueLines, materials, materialIn, packingSlips, issueReelLines, returnReelLines, fixedExpenses, fixedDailyExpenses, productions, processing, invoices, invoiceLines } = lists;
  const processingByProduction = /* @__PURE__ */ new Map();
  processing.forEach((row) => {
    const list = processingByProduction.get(row.productionId);
    if (list) list.push(row);
    else processingByProduction.set(row.productionId, [row]);
  });
  const issueMap = new Map(materialIssues.map((issue) => [issue.id, issue]));
  const materialMap = new Map(materials.map((material) => [material.id, material]));
  const materialInMap = new Map(materialIn.map((entry) => [entry.id, entry]));
  const packingSlipMap = new Map(packingSlips.map((slip) => [slip.id, slip]));
  const bucketTotals = new Map(factoryBuckets.map((bucket) => [bucket.key, 0]));
  let matchingConsumableIssueLines = 0;
  issueLines.forEach((line) => {
    const issue = issueMap.get(line.materialIssueId);
    const issueType = normalizeLoose(issue?.issueType);
    if (issueType !== "withoutjob" && issueType !== "general") return;
    if (!isWithinRange(issue?.date, fromDate, toDate)) return;
    const material = materialMap.get(line.materialId);
    if (normalizeText(material?.type) !== "other") return;
    matchingConsumableIssueLines += 1;
    const amount = getLineAmount2(line, materials, materialIn);
    const bucket = getBucketForText(material?.name, "material");
    if (bucket) bucketTotals.set(bucket.key, (bucketTotals.get(bucket.key) || 0) + amount);
  });
  fixedExpenses.forEach((record) => {
    if (!isExpenseInRange(record, fromDate, toDate)) return;
    normalizeExpenseLines2(record.lines).forEach((line) => {
      const amount = Number(line.amount || 0);
      const bucket = getBucketForText(line.expenseName, "fixed");
      if (bucket && bucket.key !== "dailyCash") bucketTotals.set(bucket.key, (bucketTotals.get(bucket.key) || 0) + amount);
    });
  });
  fixedDailyExpenses.forEach((record) => {
    if (!isWithinRange(record.date, fromDate, toDate)) return;
    normalizeExpenseLines2(record.lines).forEach((line) => {
      bucketTotals.set("dailyCash", (bucketTotals.get("dailyCash") || 0) + Number(line.amount || 0));
    });
  });
  const factoryRows = factoryBuckets.map((bucket, index) => {
    const amount = round26(bucketTotals.get(bucket.key) || 0);
    return {
      slNo: index + 1,
      label: bucket.label,
      amount
    };
  });
  const productionRows = productions.filter(
    (production) => production.status !== "Cancelled" && !production.cancelTimestamp && isWithinRange(getProductionFfgDate(production), fromDate, toDate)
  );
  const productionIds = new Set(productionRows.map((production) => production.id));
  const totalProduction = round26(
    productionRows.reduce((sum, production) => sum + getProductionFfg(production), 0)
  );
  const totalActualPaperUsed = round26(productionRows.reduce((sum, production) => sum + Number(production.actualPaperUsed || 0), 0));
  const totalWastageKg = round26(
    productionRows.reduce((sum, production) => sum + getProductionWastageTotals(production, processingByProduction.get(production.id) || []).totalWastageKg, 0)
  );
  const issuedPaperCost = issueReelLines.reduce((sum, line) => {
    if (!productionIds.has(line.productionId)) return sum;
    const slip = packingSlipMap.get(line.packingSlipId);
    const rate = getReelRateForSlip2({ slip, materialInMap, materialMap });
    return sum + Number(line.weightKg || 0) * rate;
  }, 0);
  const returnedPaperCost = returnReelLines.reduce((sum, line) => {
    if (!productionIds.has(line.productionId)) return sum;
    const slip = packingSlipMap.get(line.packingSlipId);
    const rate = getReelRateForSlip2({ slip, materialInMap, materialMap });
    return sum + Number(line.weightKg || 0) * rate;
  }, 0);
  const actualPaperUsedCost = round26(issuedPaperCost - returnedPaperCost);
  const totalPayable = round26(factoryRows.reduce((sum, row) => sum + row.amount, 0));
  const invoiceMap = new Map(invoices.map((invoice) => [invoice.id, invoice]));
  const totalSold = round26(
    invoiceLines.reduce((sum, line) => {
      const invoice = invoiceMap.get(line.invoiceId);
      if (!isWithinRange(invoice?.date, fromDate, toDate)) return sum;
      return sum + Number(line.qty || 0);
    }, 0)
  );
  const totalSaleBasic = round26(
    invoices.filter((invoice) => isWithinRange(invoice.date, fromDate, toDate)).reduce((sum, invoice) => sum + Number(invoice.totalBeforeGst || 0), 0)
  );
  return { factoryRows, matchingConsumableIssueLines, totalPayable, totalProduction, totalActualPaperUsed, totalSold, totalWastageKg, totalSaleBasic, actualPaperUsedCost };
}

// src/lib/gatePasses.ts
function getInvoiceGrandTotal(invoice) {
  const otherCharges = Number(invoice.otherCharges || 0);
  const otherChargesGstRate = Number(invoice.otherChargesGstRate || 0);
  const nonTaxableOtherCharges = otherCharges !== 0 && otherChargesGstRate > 0 ? 0 : otherCharges;
  return Number(invoice.totalAfterGst || 0) + nonTaxableOtherCharges + Number(invoice.tcsAmount || 0) + Number(invoice.roundOff || 0);
}

// src/lib/reports/auditDashboard.ts
function roundMoney(value) {
  return Number(Number(value || 0).toFixed(2));
}
function getMaterialInPurchaseAuditValue(entry) {
  const lineGst = roundMoney(
    (entry.lines || []).reduce(
      (sum, line) => sum + Number(line.cgst || 0) + Number(line.sgst || 0) + Number(line.igst || 0),
      0
    )
  );
  const expenseGst = roundMoney(Number(entry.expenseCGST || 0) + Number(entry.expenseSGST || 0) + Number(entry.expenseIGST || 0));
  const totalGst = roundMoney(Number(entry.totalCgst || 0) + Number(entry.totalSgst || 0) + Number(entry.totalIgst || 0));
  const hasExpenseOnlyGst = expenseGst !== 0 && lineGst === 0 && expenseGst === totalGst;
  if (hasExpenseOnlyGst) {
    return roundMoney(
      Number(entry.totalInvoiceValueAfterGst || 0) + Number(entry.insurance || 0) + Number(entry.otherCharges || 0) - Number(entry.roundOff || 0)
    );
  }
  return roundMoney(Number(entry.totalAmount || 0));
}
function hasJobNo(issue) {
  return String(issue.jobNo || "").trim() !== "";
}
function isCancelledIssue(issue) {
  return String(issue.tallyPostingStatus || "").trim().toLowerCase() === "cancelled";
}
function isNotApplicableIssue(issue) {
  const normalized2 = String(issue.notApplicable || "").trim().toLowerCase();
  return normalized2 === "yes" || normalized2 === "true" || normalized2 === "1";
}
function isDebitNotePostedToTally(entry) {
  return String(entry.debitTallySync || "").trim() !== "";
}
function isMaterialInPostedToTally(entry) {
  return String(entry.tallyTimestamp || "").trim() !== "" || String(entry.status || "").trim().toLowerCase() === "completed";
}
function isInvoicePostedToTally(invoice) {
  return String(invoice.tallyTimestamp || "").trim() !== "";
}
function isProductionPostedToTally(production) {
  return String(production.tallyTimestamp || "").trim() !== "";
}
function computeAuditAppValues(lists, npdItems) {
  const { materialIn, materialIssues, materialIssueLines, materialReturns, materialReturnLines, invoices, productions } = lists;
  const consumptionIssueIdSet = new Set(
    materialIssues.filter((entry) => !hasJobNo(entry) && !isCancelledIssue(entry) && !isNotApplicableIssue(entry)).map((entry) => entry.id)
  );
  const manufacturingProductions = productions.filter(
    (production) => !production.cancelTimestamp && production.status !== "Cancelled" && isProductionPostedToTally(production) && Number(production.prodFromFFG || 0) > 0
  );
  const manufacturingProductionIdSet = new Set(manufacturingProductions.map((production) => production.id));
  const manufacturingProductionJobNoSet = new Set(
    manufacturingProductions.map((production) => String(production.transactionNo || "").trim()).filter(Boolean)
  );
  const isManufacturingProductionEntry = (entry) => {
    const productionId = String(entry.productionId || "").trim();
    if (productionId) return manufacturingProductionIdSet.has(productionId);
    const jobNo = String(entry.jobNo || "").trim();
    return jobNo ? manufacturingProductionJobNoSet.has(jobNo) : false;
  };
  const manufacturingIssueIdSet = new Set(materialIssues.filter(isManufacturingProductionEntry).map((entry) => entry.id));
  const manufacturingReturnIdSet = new Set(materialReturns.filter(isManufacturingProductionEntry).map((entry) => entry.id));
  const tallyPostedMaterialIn = materialIn.filter(
    (entry) => isMaterialInPostedToTally(entry) && String(entry.transactionNo || "").trim() !== "1"
  );
  const tallyPostedDebitNotes = materialIn.filter(isDebitNotePostedToTally);
  const tallyPostedInvoices = invoices.filter(isInvoicePostedToTally);
  const getIssueLineValue = (issueIds) => materialIssueLines.filter((line) => issueIds.has(line.materialIssueId)).reduce((sum, line) => {
    const savedAmount = Number(line.amount || 0);
    if (savedAmount > 0) return sum + savedAmount;
    const savedRate = Number(line.rate || 0);
    return sum + Number(line.qty || 0) * savedRate;
  }, 0);
  const getReturnLineValue = (returnIds) => materialReturnLines.filter((line) => returnIds.has(line.materialReturnId)).reduce((sum, line) => {
    const savedAmount = Number(line.amount || 0);
    if (savedAmount > 0) return sum + savedAmount;
    const savedRate = Number(line.rate || 0);
    return sum + Number(line.qty || 0) * savedRate;
  }, 0);
  const consumptionValue = getIssueLineValue(consumptionIssueIdSet);
  const manufacturingIssueValue = getIssueLineValue(manufacturingIssueIdSet);
  const manufacturingReturnValue = getReturnLineValue(manufacturingReturnIdSet);
  const manufacturingValue = manufacturingIssueValue - manufacturingReturnValue;
  const activeNpdItems = npdItems.filter((item) => Number(item.balance || 0) > 0);
  const npdStockValue = roundMoney(
    activeNpdItems.reduce((sum, item) => sum + Number(item.balance || 0) * Number(item.rate || 0), 0)
  );
  const npdStockCount = activeNpdItems.length;
  const npdItemsWithTallyStock = npdItems.filter((item) => item.tallyStock != null);
  const npdStockQtyTally = roundMoney(
    npdItemsWithTallyStock.reduce((sum, item) => sum + Number(item.tallyStock || 0), 0)
  );
  const npdStockQtyCountTally = npdItemsWithTallyStock.length;
  const npdStockQtyApp = roundMoney(
    npdItems.reduce((sum, item) => sum + Number(item.balance || 0), 0)
  );
  const npdStockQtyCountApp = npdItems.filter((item) => Number(item.balance || 0) > 0).length;
  return {
    invoiceValue: roundMoney(
      tallyPostedMaterialIn.reduce((sum, entry) => {
        return sum + getMaterialInPurchaseAuditValue(entry);
      }, 0)
    ),
    invoiceCount: tallyPostedMaterialIn.length,
    consumptionValue: roundMoney(consumptionValue),
    consumptionCount: consumptionIssueIdSet.size,
    manufacturingValue: roundMoney(manufacturingValue),
    manufacturingCount: manufacturingProductionIdSet.size,
    saleValue: roundMoney(
      tallyPostedInvoices.reduce((sum, invoice) => sum + getInvoiceGrandTotal(invoice), 0)
    ),
    saleCount: tallyPostedInvoices.length,
    debitNote: roundMoney(tallyPostedDebitNotes.reduce((sum, entry) => sum + Number(entry.debitNoteAmount || 0), 0)),
    debitNoteCount: tallyPostedDebitNotes.filter((entry) => roundMoney(Number(entry.debitNoteAmount || 0)) !== 0).length,
    npdStockValue,
    npdStockCount,
    npdStockQtyTally,
    npdStockQtyCountTally,
    npdStockQtyApp,
    npdStockQtyCountApp
  };
}
function computeNegativeOpeningNpdRows(npdItems) {
  return npdItems.filter((item) => roundMoney(Number(item.opening || 0)) < 0).map((item) => ({
    id: String(item.id || item.erp || item.name || ""),
    itemName: String(item.name || ""),
    erp: String(item.erp || ""),
    opening: roundMoney(Number(item.opening || 0)),
    balance: roundMoney(Number(item.balance || 0)),
    tallyStock: item.tallyStock == null ? null : roundMoney(Number(item.tallyStock || 0))
  })).sort((a, b) => a.itemName.localeCompare(b.itemName) || a.erp.localeCompare(b.erp));
}
function computeAuditDashboard(lists, npdItems) {
  return { appValues: computeAuditAppValues(lists, npdItems), negativeOpeningNpdRows: computeNegativeOpeningNpdRows(npdItems) };
}

// src/lib/productionProcessingProgress.ts
function isProcessingStepFull(entry) {
  return !entry.completionStatus || entry.completionStatus === "Full";
}
function isMachineStepFull(processing, productionId, machineName) {
  const normalizedName = normalizeMachineName(machineName);
  return processing.some(
    (entry) => entry.productionId === productionId && normalizeMachineName(entry.machineName) === normalizedName && isProcessingStepFull(entry)
  );
}
function isCorrugationLinerComplete(processing, productionId) {
  return Boolean(productionId) && processing.some(
    (entry) => entry.productionId === productionId && normalizeMachineName(entry.machineName) === "Corrugation Liner" && isProcessingStepFull(entry)
  );
}
function corrugationLinerQtyByJobId(processing) {
  const totals = /* @__PURE__ */ new Map();
  const target = normalizeMachineName("Corrugation Liner");
  processing.forEach((entry) => {
    if (normalizeMachineName(entry.machineName) !== target) return;
    const jobId = String(entry.productionId || "").trim();
    if (!jobId) return;
    totals.set(jobId, (totals.get(jobId) || 0) + (Number(entry.qty) || 0));
  });
  return totals;
}

// src/lib/samplingPlanQty.ts
var DEFAULT_SAMPLING_PLAN_QTY_DIVISOR = 2e3;
var DEFAULT_SAMPLING_PLAN_QTY_MIN = 2;
var DEFAULT_SAMPLING_PLAN_QTY_MAX = 4;
function normalizePlanQuantity(value) {
  if (typeof value === "string") {
    const normalized2 = value.replace(/,/g, "").trim();
    if (!normalized2) return "";
    value = normalized2;
  } else if (typeof value !== "number") {
    return "";
  }
  const quantity2 = Number(value);
  return Number.isFinite(quantity2) && quantity2 > 0 ? quantity2 : "";
}
function resolvePlanQuantity(...values) {
  for (const value of values) {
    const quantity2 = normalizePlanQuantity(value);
    if (quantity2 !== "") return quantity2;
  }
  return "";
}
function getSamplingPlanQtySettings(settings) {
  const divisor = Number(settings?.samplingPlanQtyDivisor);
  const minimum = Number(settings?.samplingPlanQtyMin);
  const maximum = Number(settings?.samplingPlanQtyMax);
  const safeDivisor = Number.isFinite(divisor) && divisor > 0 ? divisor : DEFAULT_SAMPLING_PLAN_QTY_DIVISOR;
  const safeMinimum = Number.isInteger(minimum) && minimum > 0 ? minimum : DEFAULT_SAMPLING_PLAN_QTY_MIN;
  const safeMaximum = Number.isInteger(maximum) && maximum >= safeMinimum ? maximum : Math.max(DEFAULT_SAMPLING_PLAN_QTY_MAX, safeMinimum);
  return { divisor: safeDivisor, minimum: safeMinimum, maximum: safeMaximum };
}
function calculateSamplingPlanQty(planQty, settings) {
  const quantity2 = normalizePlanQuantity(planQty);
  if (quantity2 === "") return "";
  const { divisor, minimum, maximum } = getSamplingPlanQtySettings(settings);
  return Math.min(maximum, Math.max(minimum, Math.ceil(quantity2 / divisor)));
}

// src/lib/reports/qcView.ts
var s2 = (v) => String(v ?? "").trim();
var key3 = (v) => s2(v).toLowerCase();
var n2 = (v) => v === "" || v == null ? "" : Number.isFinite(Number(v)) ? Number(v) : s2(v);
var formatDate2 = (value) => {
  const normalized2 = dateKey(value);
  return normalized2 ? `${normalized2.slice(8, 10)}-${normalized2.slice(5, 7)}-${normalized2.slice(0, 4)}` : s2(value);
};
var formatFlapHeightFlap = (left, height, right) => {
  const values = [s2(left), s2(height), s2(right)];
  return values.some(Boolean) ? values.join(" - ") : "";
};
var whole = (value) => {
  if (value === "" || value == null) return "";
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.round(numeric) : s2(value);
};
var formatWholeFlapHeightFlap = (left, height, right) => {
  const values = [left, height, right].map(whole);
  return values.some((value) => value !== "") ? values.join(" - ") : "";
};
var checkColumnValues = (checkNo, operatorValue, driveValue, cuttingValue) => {
  const index = Number.parseInt(s2(checkNo), 10);
  const values = ["", "", "", ""];
  if (index < 1 || index > 4) return { checks: values, cutting: ["", "", "", ""] };
  const combined = [operatorValue && `OS ${operatorValue}`, driveValue && `DS ${driveValue}`].filter(Boolean).join(" | ");
  values[index - 1] = combined;
  const cutting = ["", "", "", ""];
  cutting[index - 1] = String(cuttingValue);
  return { checks: values, cutting };
};
var hasPositiveQuantity = (value) => Number(value || 0) > 0;
function getQcProductionStatus(production, actualPaperUsed, hasCorrugatedSheetUsage, processing) {
  if (production.status === "Cancelled" || production.cancelTimestamp || production.tallyTimestamp || production.status === "Completed") return s2(production.status);
  if (!hasPaperNotRequiredBypass(production) && actualPaperUsed <= 0 && !hasCorrugatedSheetUsage) return "Pending Reel Issue";
  if (!isCorrugationLinerComplete(processing, s2(production.id))) return "Pending Corrugation";
  if (!isMachineStepFull(processing, s2(production.id), "Printing")) return "Pending Printing";
  return s2(production.status);
}
function toQcItems(npdItems) {
  return npdItems.map((item) => ({ ...item, artwork: item.url, spec: item.artworkUpload || item.artwork }));
}
function computeQcViewRows(lists, items) {
  const { productions, processing, boardline, printing, inspections, loadingSlips, plans, settings, materials, materialIssues, materialIssueLines, materialIssueReelLines, materialReturns, materialReturnLines, materialReturnReelLines, qcUpdates, blockRecords, controlRecords } = lists;
  const materialUsageMap = buildProductionMaterialUsageMap(materialIssues, materialIssueLines, materialReturns, materialReturnLines, materialIssueReelLines, materialReturnReelLines, productions);
  const corrugatedSheetUsageMap = buildProductionCorrugatedSheetUsageMap(materials, materialIssues, materialIssueLines, materialReturns, materialReturnLines);
  const loadingByJob = buildJobLoadingRecords(productions, loadingSlips, plans);
  const lastByJob = (rows2) => {
    const map = /* @__PURE__ */ new Map();
    rows2.forEach((row) => map.set(key3(row.jobNo), row));
    return map;
  };
  const lastBoardlineByJob = lastByJob(boardline);
  const lastPrintingByJob = lastByJob(printing);
  const latestByErp = (rows2) => {
    const map = /* @__PURE__ */ new Map();
    rows2.forEach((row) => {
      const erpKey = key3(row.erpCode || row.erpNo);
      const current = map.get(erpKey);
      if (!current || s2(row.updateTimestamp).localeCompare(s2(current.updateTimestamp)) > 0) map.set(erpKey, row);
    });
    return map;
  };
  const latestQcUpdateByErp = latestByErp(qcUpdates);
  const latestBlockByErp = latestByErp(blockRecords);
  const latestControlByErp = latestByErp(controlRecords);
  const firstIndex = (values) => {
    const map = /* @__PURE__ */ new Map();
    values.forEach((value, index) => {
      if (!map.has(value)) map.set(value, index);
    });
    return map;
  };
  const itemIndexById = firstIndex(items.map((i) => key3(i.id)));
  const itemIndexByErp = firstIndex(items.map((i) => key3(i.erp)));
  const findItem = (p, erp) => {
    const candidates = [itemIndexById.get(key3(p.itemId)), itemIndexById.get(key3(p.npdId)), itemIndexByErp.get(key3(erp))].filter((index) => index !== void 0);
    return candidates.length ? items[Math.min(...candidates)] : void 0;
  };
  const processingByProductionId = /* @__PURE__ */ new Map();
  processing.forEach((row) => {
    const list = processingByProductionId.get(row.productionId);
    if (list) list.push(row);
    else processingByProductionId.set(row.productionId, [row]);
  });
  const qtyIndexById = /* @__PURE__ */ new Map();
  const qtyIndexByJob = /* @__PURE__ */ new Map();
  processing.forEach((record, index) => {
    const machine = key3(record.machineName);
    const byId = `${machine}|${key3(record.productionId)}`;
    const byJob = `${machine}|${key3(record.jobNo)}`;
    (qtyIndexById.get(byId) || qtyIndexById.set(byId, []).get(byId)).push(index);
    (qtyIndexByJob.get(byJob) || qtyIndexByJob.set(byJob, []).get(byJob)).push(index);
  });
  const processingQuantity2 = (production, job, machine) => {
    const a = qtyIndexById.get(`${key3(machine)}|${key3(production.id)}`) || [];
    const b = qtyIndexByJob.get(`${key3(machine)}|${key3(job)}`) || [];
    let total = 0;
    let i = 0;
    let j = 0;
    let last = -1;
    while (i < a.length || j < b.length) {
      const next = j >= b.length || i < a.length && a[i] <= b[j] ? a[i++] : b[j++];
      if (next === last) continue;
      last = next;
      const record = processing[next];
      total += hasPositiveQuantity(record.qty) ? Number(record.qty) : 0;
    }
    return total;
  };
  return productions.filter((p) => p.status !== "Cancelled" && !(key3(p.closeBy) === "yes" && s2(p.closeDate)) && s2(p.transactionNo || p.jobCardNo)).map((p) => {
    const job = s2(p.transactionNo || p.jobCardNo);
    const b = lastBoardlineByJob.get(key3(job));
    const pr = lastPrintingByJob.get(key3(job));
    const erp = s2(p.erpCode || b?.erp || pr?.erp);
    const item = findItem(p, erp);
    const itemName = s2(p.itemName || item?.name || b?.itemName || pr?.itemName);
    const qcUpdate = latestQcUpdateByErp.get(key3(erp));
    const block = latestBlockByErp.get(key3(erp));
    const control = latestControlByErp.get(key3(erp));
    const pdi = findLatestInspection(inspections, s2(p.id), job);
    const pdiResult = s2(pdi?.result);
    const planQty = resolvePlanQuantity(p.plannedQty, p.qty, b?.planQty, pr?.planQty);
    const operatorCheck = formatWholeFlapHeightFlap(b?.flapAchievedOs, b?.heightAchievedOs, b?.flapLAchievedOs);
    const driveCheck = formatWholeFlapHeightFlap(b?.flapAchievedDs, b?.heightAchievedDs, b?.flapLAchievedDs);
    const mappedChecks = checkColumnValues(b?.checkNo, operatorCheck, driveCheck, whole(b?.cuttingSizeMm));
    const tolerance = Number(settings[0]?.qcBgsmTolerancePercent ?? 3);
    const bgsmTolerance = tolerance >= 0 ? tolerance : 3;
    const requiredBgsm = Number(b?.boardGsm || 0);
    const bgsmMin = whole(requiredBgsm * (1 - bgsmTolerance / 100));
    const bgsmMax = whole(requiredBgsm * (1 + bgsmTolerance / 100));
    return { __rowKey: s2(p.id) || `${job}|${s2(p.date)}|${erp}`, "Job No.": job, Date: formatDate2(p.date), "Party Name": s2(p.companyName || b?.partyName || pr?.partyName), "Item Name": itemName, "ERP Code": erp, "Plan Quantity": planQty, "Item Status": getQcProductionStatus(p, getProductionActualPaperUsed(p, materialUsageMap), hasProductionCorrugatedSheetUsage(p, corrugatedSheetUsageMap), processingByProductionId.get(s2(p.id)) || []), Artwork: s2(item?.artwork), Spec: s2(item?.spec), "File No.": s2(qcUpdate?.fileNo), "Index No": s2(qcUpdate?.indexNo), "Sample Zone No": s2(qcUpdate?.zoneNo), "Sample No.": s2(qcUpdate?.sampleNo), "Block Location": s2(block?.blockLocation), "Block No.": s2(block?.blockNo), "Sample Location": s2(qcUpdate?.location), "Sample No. (Control)": s2(control?.sampleNo), "Boardline AUTO-CORRECTION Message": [b?.systemAutoCorrection1, b?.systemAutoCorrection2, b?.systemAutoCorrection3, b?.systemAutoCorrection4, b?.systemAutoCorrection5, b?.bgsmWarning, b?.csCheckWarning, b?.specialRemarks ? `Special Remarks: ${b.specialRemarks}` : ""].filter(Boolean).join(" | "), "Previous Customer Complaint": s2(b?.previousCustomerComplaintWarning || pr?.previousCustomerComplaintWarning), "PDI RESULT": pdiResult, "Boardline Production": n2(processingQuantity2(p, job, "Corrugation Liner")), "Printing Production": n2(processingQuantity2(p, job, "Printing")), "Loaded Quantity": n2((loadingByJob.get(p.id) || []).reduce((total, record) => total + record.qty, 0)), Length: n2(p.length || b?.length || pr?.lengthId), Width: n2(p.breadth || b?.width || pr?.widthId), Height: n2(p.height || b?.heightOd || pr?.heightId), "L-OD": n2(b?.length), "W-OD": n2(b?.width), "H-OD": n2(b?.heightOd), FLAP: n2(b?.flap), Ply: n2(b?.ply), "No. Of parts": s2(b?.part), "SAMPLING PLAN QTY": calculateSamplingPlanQty(planQty, settings[0]), "Required Size": s2(b?.standard) || formatFlapHeightFlap(b?.flap, b?.heightOd, b?.flap) || s2(pr?.standardBoxSize), "Check 1": mappedChecks.checks[0], "Check 2": mappedChecks.checks[1], "Check 3": mappedChecks.checks[2], "Check 4": mappedChecks.checks[3], "Required Cutting Size": whole(b?.cuttingSizeRequired), "Cutting Check 1": mappedChecks.cutting[0], "Cutting Check 2": mappedChecks.cutting[1], "Cutting Check 3": mappedChecks.cutting[2], "Cutting Check 4": mappedChecks.cutting[3], "Required B.GSM": whole(b?.boardGsm), "BGSM MIN": bgsmMin, "BGSM MAX": bgsmMax, "B.GSM Achieved": whole(b?.bgsmAchieved), "GSM Check 1": bgsmMin, "GSM Check 2": bgsmMax, "GSM Check 3": bgsmMin, "GSM Check 4": bgsmMax, "PLY": whole(b?.ply), "Flute Check": s2(b?.typeOfFlute), "Moisture Check": whole(b?.moisture), "Board Thickness Achieved": whole(b?.boardThickness || pr?.boardThickness), "BS Achieved": whole(b?.bsAchieved || pr?.bsAchieved), "Board Weight Achieved (Grams)": whole(b?.sheetWeightGrams || pr?.boxWeightGrams), "QC Remarks": s2(b?.boardlineRemarks || pr?.column40) };
  });
}

// src/lib/traceabilityData.ts
var text5 = (value) => String(value ?? "").trim();
var key4 = (value) => text5(value).toLowerCase().replace(/\s+/g, " ");
var rows = (value) => Array.isArray(value) ? value : [];
var numberValue2 = (value) => {
  if (value === "" || value === null || value === void 0) return "";
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : text5(value);
};
var firstText = (...values) => values.map(text5).find(Boolean) || "";
var firstValue = (...values) => {
  for (const value of values) {
    if (value !== null && value !== void 0 && text5(value)) return numberValue2(value);
  }
  return "";
};
var latest = (rows2, timestamp) => [...rows2].sort((left, right) => text5(timestamp(left)).localeCompare(text5(timestamp(right)))).at(-1);
var dateText = (value) => text5(value).slice(0, 19);
var formatDate3 = (value) => text5(value).slice(0, 10);
var normalizedJob = (value) => key4(value).replace(/^0+(?=\d)/, "");
var sameJob = (left, right) => normalizedJob(left) === normalizedJob(right);
var reelIdentity = (line) => {
  const packingSlipId = key4(line.packingSlipId);
  const reelNo = key4(line.ourReelNo);
  return packingSlipId || reelNo ? `${packingSlipId}|${reelNo}` : key4(line.id);
};
var joinSize = (...values) => {
  const parts = values.map(text5);
  return parts.some(Boolean) ? parts.join(" x ") : "";
};
var joinNonEmpty = (separator, ...values) => values.map(text5).filter(Boolean).join(separator);
function latestByJob(rows2, jobNo) {
  return latest(rows2.filter((row) => sameJob(row.jobNo, jobNo)), (row) => row.updateTimestamp || row.timestamp);
}
function processingFor(rows2, production, jobNo) {
  return rows2.filter((row) => key4(row.productionId) === key4(production.id) || sameJob(row.jobNo, jobNo));
}
function processingQuantity(rows2, machineName) {
  return rows2.filter((row) => key4(row.machineName) === key4(machineName)).reduce((total, row) => total + Math.max(0, Number(row.qty || 0)), 0);
}
function processingDate(rows2, machineName) {
  return latest(rows2.filter((row) => key4(row.machineName) === key4(machineName)), (row) => row.updateTimestamp || row.date)?.date || "";
}
function productionLoadingSlips(production, jobNo, plans, slips) {
  const planIds = new Set(plans.filter((plan) => key4(plan.productionId) === key4(production.id)).map((plan) => key4(plan.id)));
  return slips.filter((slip) => key4(slip.status) !== "cancelled" && (slip.lines || []).some((line) => {
    if (planIds.has(key4(line.dispatchPlanId))) return true;
    if ((line.jobNos || []).some((value) => sameJob(value, jobNo))) return true;
    return (line.allocations || []).some((allocation) => allocation.sourceType === "job" && (key4(allocation.jobId) === key4(production.id) || sameJob(allocation.jobNo, jobNo)));
  }));
}
function statusOf(production) {
  if (production.status === "Cancelled" || text5(production.cancelTimestamp)) return "JOB CANCELLED";
  if (production.status === "Completed" || text5(production.closeDate) || key4(production.closeBy) === "yes") return "JOB CLOSED";
  return "JOB OPEN";
}
function layerValue(value) {
  const normalized2 = text5(value);
  if (!normalized2) return "";
  const numeric = Number(normalized2);
  if (!Number.isFinite(numeric)) return normalized2;
  if (numeric === 0) return "";
  return String(numeric);
}
function paperSpec(item) {
  if (!item) return "";
  return [
    item.l1,
    item.f1,
    item.l2,
    item.f2,
    item.l3,
    item.f3
  ].map(layerValue).filter(Boolean).join(" - ");
}
function plannedPaper(production) {
  return [production.l1, production.f1, production.l2, production.f2, production.l3].map(layerValue).filter(Boolean).join(" - ");
}
function explicitLineIncharge(board) {
  if (!board) return "";
  const lineInchargeKeys = /* @__PURE__ */ new Set(["lineincharge", "lineinchargename", "lineinchargeperson"]);
  const rawBoard = board;
  return Object.entries(rawBoard).filter(([field]) => lineInchargeKeys.has(field.toLowerCase().replace(/[^a-z0-9]/g, ""))).map(([, value]) => text5(value)).find(Boolean) || "";
}
function processingLineIncharge(rows2) {
  return firstText(latest(
    rows2.filter((row) => key4(row.machineName) === "corrugation liner" && text5(row.operatorName)),
    (row) => row.updateTimestamp || row.date
  )?.operatorName);
}
function buildTraceabilityPaperIssueDetails(production, jobNo, materials = [], issueReelLines = [], returnReelLines = []) {
  const belongsToProduction = (line) => text5(line.productionId) && key4(line.productionId) === key4(production.id) || text5(line.jobNo) && sameJob(line.jobNo, jobNo);
  const eligibleIssues = rows(issueReelLines).filter((line) => belongsToProduction(line) && Number(line.weightKg || 0) > 0);
  const returnedWeights = /* @__PURE__ */ new Map();
  rows(returnReelLines).filter((line) => belongsToProduction(line) && Number(line.weightKg || 0) > 0).forEach((line) => {
    const identity = reelIdentity(line);
    returnedWeights.set(identity, (returnedWeights.get(identity) || 0) + Number(line.weightKg || 0));
  });
  const grouped = /* @__PURE__ */ new Map();
  eligibleIssues.forEach((line) => {
    const identity = reelIdentity(line);
    const existing = grouped.get(identity);
    if (existing) existing.issuedWeight += Number(line.weightKg || 0);
    else grouped.set(identity, { line, issuedWeight: Number(line.weightKg || 0) });
  });
  const materialById = new Map(rows(materials).map((material) => [key4(material.id), material]));
  return Array.from(grouped.entries()).map(([identity, entry]) => {
    const material = materialById.get(key4(entry.line.materialId));
    const netIssue = Math.max(0, Number((entry.issuedWeight - (returnedWeights.get(identity) || 0)).toFixed(2)));
    return {
      reelNo: text5(entry.line.ourReelNo),
      reelSize: numberValue2(material?.size),
      gsm: numberValue2(material?.gsm),
      bf: numberValue2(material?.bf),
      netIssue: numberValue2(netIssue),
      issueTimestamp: text5(entry.line.updateTimestamp)
    };
  }).sort((left, right) => left.issueTimestamp.localeCompare(right.issueTimestamp) || left.reelNo.localeCompare(right.reelNo));
}
function buildTraceabilityRecord(production, input) {
  const jobNo = firstText(production.transactionNo, production.jobCardNo);
  const board = latestByJob(rows(input.boardline), jobNo);
  const printing = latestByJob(rows(input.printing), jobNo);
  const inspection = findLatestInspection(rows(input.inspections), production.id, jobNo);
  const productionProcessing = processingFor(rows(input.processing), production, jobNo);
  const item = rows(input.items).find(
    (candidate) => [candidate.id, candidate.erp].some((value) => key4(value) && (key4(value) === key4(production.itemId) || key4(value) === key4(production.npdId) || key4(value) === key4(production.erpCode) || key4(value) === key4(board?.erp) || key4(value) === key4(printing?.erp)))
  );
  const schedule = rows(input.schedules).find((candidate) => key4(candidate.id) === key4(production.scheduleId));
  const order = rows(input.orders).find((candidate) => key4(candidate.id) === key4(schedule?.orderId));
  const company = rows(input.companies).find((candidate) => key4(candidate.id) === key4(order?.companyId));
  const erpCode = firstText(production.erpCode, inspection?.erpCode, board?.erp, printing?.erp, item?.erp);
  const partyName = firstText(production.companyName, inspection?.partyName, board?.partyName, printing?.partyName, company?.name);
  const itemName = firstText(production.itemName, item?.name, inspection?.itemName, board?.itemName, printing?.itemName);
  const plans = rows(input.dispatchPlans).filter((plan) => key4(plan.productionId) === key4(production.id));
  const slips = productionLoadingSlips(production, jobNo, rows(input.dispatchPlans), rows(input.loadingSlips));
  const latestSlip = latest(slips, (slip) => slip.updateTimestamp || slip.date);
  const invoice = rows(input.invoices).find((candidate) => key4(candidate.id) === key4(latestSlip?.invoiceId));
  const invoiceLine = rows(input.invoiceLineItems).find((line) => key4(line.invoiceId) === key4(invoice?.id) && (key4(line.npdId) === key4(production.npdId) || key4(line.itemId) === key4(production.itemId)));
  const truck = rows(input.trucks).find((candidate) => key4(candidate.id) === key4(latestSlip?.truckId));
  const dispatchAt = text5(latestSlip?.updateTimestamp || latestSlip?.date || invoice?.date);
  const vehicleKey = (v) => text5(v).replace(/[^a-z0-9]/gi, "").toUpperCase();
  const tripsOfTruck = rows(input.driverAssignments).filter((t) => latestSlip?.truckId && key4(t.truckId) === key4(latestSlip.truckId) || vehicleKey(t.truckNo) && vehicleKey(t.truckNo) === vehicleKey(latestSlip?.truckNo || truck?.truckNo));
  const dayOf = (v) => text5(v).slice(0, 10);
  const trip = tripsOfTruck.filter((t) => text5(t.assignedAt) && (!dispatchAt || dayOf(t.assignedAt) <= dayOf(dispatchAt)) && (!t.endedAt || !dispatchAt || dayOf(t.endedAt) >= dayOf(dispatchAt))).sort((a, b) => text5(b.assignedAt).localeCompare(text5(a.assignedAt)))[0] || tripsOfTruck.filter((t) => dispatchAt && dayOf(t.assignedAt) >= dayOf(dispatchAt)).sort((a, b) => text5(a.assignedAt).localeCompare(text5(b.assignedAt)))[0];
  const complaintLots = rows(input.complaints).filter((complaint) => key4(complaint.erpCode) === key4(erpCode) && sameJob(complaint.lotNo, jobNo)).map((complaint) => text5(complaint.lotNo));
  const lotNumbers = [...new Set([text5(inspection?.lotNo), text5(printing?.lotNoPrinted), ...complaintLots].filter(Boolean))];
  const planQuantity = resolvePlanQuantity(production.plannedQty, production.qty, board?.planQty, printing?.planQty, inspection?.plannedQty, plans.reduce((sum, plan) => sum + Number(plan.plannedQty || 0), 0));
  const plannedPaperValue = plannedPaper(production);
  const lineIncharge = firstText(explicitLineIncharge(board), processingLineIncharge(productionProcessing));
  const paperRequired = firstValue(production.totalPaperWeight);
  const paperUsed = numberValue2(getProductionActualPaperUsed(production));
  const requiredNumber = Number(paperRequired || 0);
  const usedNumber = Number(paperUsed || 0);
  const paperWastagePercent = requiredNumber > 0 && usedNumber > 0 ? Number(Math.max(0, (usedNumber - requiredNumber) / requiredNumber * 100).toFixed(2)) : "";
  const customerArtwork = firstText(item?.artwork);
  const customerSpecification = firstText(item?.artworkUpload, item?.artwork, item?.spec);
  const boardWastagePcs = firstValue(production.boardWastagePcs);
  const boardWastagePercent = firstValue(production.boardWastagePercent);
  const boardlineQuantity = processingQuantity(productionProcessing, "Corrugation Liner");
  const printingQuantity = processingQuantity(productionProcessing, "Printing");
  const dispatchQuantity = slips.reduce((total, slip) => total + (slip.lines || []).reduce((lineTotal, line) => {
    const allocationQuantity = (line.allocations || []).filter((allocation) => allocation.sourceType === "job" && (key4(allocation.jobId) === key4(production.id) || sameJob(allocation.jobNo, jobNo))).reduce((sum, allocation) => sum + Number(allocation.qty || 0), 0);
    if (allocationQuantity > 0) return lineTotal + allocationQuantity;
    const belongsToJob = (line.jobNos || []).some((value) => sameJob(value, jobNo));
    return lineTotal + (belongsToJob || plans.some((plan) => key4(plan.id) === key4(line.dispatchPlanId)) ? Number(line.loadedQty || 0) : 0);
  }, 0), 0);
  const latestQcUpdate = latest(rows(input.qcUpdates).filter((record) => key4(record.erpNo) === key4(erpCode)), (record) => record.updateTimestamp || record.updateDate);
  const latestComplaint = latest(rows(input.complaints).filter((record) => key4(record.erpCode) === key4(erpCode)), (record) => record.timestamp || record.dateOfComplaint);
  const latestPlan = latest(plans, (plan) => plan.updateTimestamp || plan.date);
  const plannedDate = firstText(production.scheduledDate, schedule?.scheduledDate, production.date);
  const actualPdiDate = inspection?.inspectionDate || inspection?.updateTimestamp || "";
  const normalizedPrintingColors = joinNonEmpty(" / ", printing?.printingColor1Standard, printing?.printingColour2Standard, printing?.printingColour3Standard);
  const actualPrintingColors = joinNonEmpty(" / ", printing?.colour1Actual, printing?.colour2Actual, printing?.colour3Actual);
  const paperIssue = buildTraceabilityPaperIssueDetails(
    production,
    jobNo,
    rows(input.materials),
    rows(input.materialIssueReelLines),
    rows(input.materialReturnReelLines)
  );
  return {
    id: production.id,
    productionId: production.id,
    firmName: firstText(production.firmName),
    jobNo,
    lotNo: firstText(...lotNumbers),
    lotNumbers,
    itemName,
    partyName,
    erpCode,
    status: statusOf(production),
    paperIssue,
    planning: {
      planQuantity,
      plannedDate: formatDate3(plannedDate),
      jobWeightKg: firstValue(production.totalWeightOfSet, production.totalPaperWeight),
      realizationPerKg: firstValue(production.realizationPerKg),
      customerSpecification,
      customerArtwork
    },
    boardline: {
      quantityProducedPcs: numberValue2(boardlineQuantity || production.prodFromSheetPlant),
      paperRequiredKg: paperRequired,
      paperUsedKg: paperUsed,
      paperWastagePercent,
      boardWastagePcs,
      boardWastagePercent,
      qcExecutive: firstText(board?.qcPerson),
      rapc: firstValue(item?.internalRapc, item?.rapc),
      cuttingSizeMm: firstValue(board?.cuttingSizeMm, item?.cuttingSize),
      ups: firstValue(production.ups, item?.ups),
      ply: firstValue(production.ply, item?.ply, board?.ply),
      flute: firstText(production.flute, item?.flute, board?.typeOfFlute),
      paperSpec: paperSpec(item),
      sizeLxWxHmm: joinSize(production.length || item?.length, production.breadth || item?.breadth, production.height || item?.height),
      plannedPaper: plannedPaperValue,
      lineIncharge,
      sheetPlantRequiredSize: firstText(production.sheetPlantRequiredSize, board?.standard),
      sheetPlantProducedSize: firstText(board?.flapHeightFlapOperatorSide),
      sheetPlantProducedSizeDr: firstText(board?.flapHeightFlapDriveSide),
      cuttingSizeProduced: firstValue(production.cuttingSizeProduced, board?.cuttingSizeMm),
      typeOfFluteProduced: firstText(board?.typeOfFlute),
      bgsmAchieved: firstValue(board?.boardGsm, printing?.csAchieved, printing?.bsAchieved),
      boardThicknessAchieved: firstValue(board?.boardThickness, printing?.boardThickness),
      sheetWeightGramsAchieved: firstValue(board?.sheetWeightGrams, printing?.boxWeightGrams),
      moistureAchieved: firstValue(board?.moisture)
    },
    converting: {
      quantityProduced: numberValue2(printingQuantity || production.prodFromFFG),
      sizeAchieved: firstText(printing?.boxSizeAchieved, joinSize(printing?.lengthId, printing?.widthId, printing?.heightId)),
      boardThicknessAchieved: firstValue(printing?.boardThickness, board?.boardThickness),
      printingColourRequired: normalizedPrintingColors,
      printingColourIdentified: actualPrintingColors,
      boxWeightGrams: firstValue(printing?.boxWeightGrams, inspection?.boxWeightGrams),
      standardCsKg: firstValue(printing?.csStandard),
      achievedCsKg: firstValue(printing?.csAchieved),
      standardBsKg: firstValue(printing?.bsStandard),
      achievedBsKg: firstValue(printing?.bsAchieved),
      operatorIncharge: firstText(printing?.operatorName),
      qcInspector: firstText(printing?.qcPerson)
    },
    pdi: {
      boxSizeRequired: firstText(printing?.standardBoxSize, board?.standard),
      boxSizeAchieved: firstText(inspection?.lengthId && inspection?.widthId && inspection?.heightId ? joinSize(inspection.lengthId, inspection.widthId, inspection.heightId) : ""),
      csAchievedRequired: joinNonEmpty(" / ", inspection?.csAchieved, printing?.csStandard),
      bgsmAchieved: firstValue(inspection?.bGsm, board?.boardGsm),
      boxWeightAchievedGrams: firstValue(inspection?.boxWeightGrams, printing?.boxWeightGrams),
      artworkCheck: firstText(inspection?.printingArtworkCheck),
      printingColorCheck: firstText(inspection?.printingColorCheck),
      boxSquaringCheck: firstText(inspection?.boxSquaringCheck),
      flapGapCheck: firstText(inspection?.flapGapCheck),
      jointPastingDelaminationCheck: firstText(inspection?.jointPastingDelaminationCheck),
      remarks: firstText(inspection?.remarks, board?.boardlineRemarks, printing?.column40, latestQcUpdate?.remarks, latestComplaint?.issueDetails),
      frontPhoto: photoPath(inspection?.frontPhoto),
      backPhoto: photoPath(inspection?.backPhoto),
      photos: [["Front", inspection?.frontPhoto], ["Back", inspection?.backPhoto], ["Length", inspection?.lengthPhoto], ["Width", inspection?.widthPhoto], ["Height", inspection?.heightPhoto]].map(([label, p]) => ({ label, path: photoPath(p) })).filter((x) => x.path),
      qcInspector: firstText(inspection?.qcPerson),
      result: firstText(inspection?.result)
    },
    warnings: {
      boardline: [...new Set([board?.systemAutoCorrection1, board?.systemAutoCorrection2, board?.systemAutoCorrection3, board?.systemAutoCorrection4, board?.systemAutoCorrection5, board?.csCheckWarning, board?.bgsmWarning, board?.previousCustomerComplaintWarning].map(text5).filter(Boolean))],
      printing: [...new Set([printing?.systemAutoCorrection1, printing?.systemAutoCorrection2, printing?.systemAutoCorrection3, printing?.previousCustomerComplaintWarning].map(text5).filter(Boolean))],
      pdi: [
        ...[["Artwork check", inspection?.printingArtworkCheck], ["Printing colour check", inspection?.printingColorCheck], ["Box squaring check", inspection?.boxSquaringCheck], ["Flap gap check", inspection?.flapGapCheck], ["Joint pasting / delamination check", inspection?.jointPastingDelaminationCheck]].filter(([, v]) => text5(v) && !/^ok$/i.test(text5(v))).map(([label, v]) => `${label}: ${text5(v)}`),
        .../fail/i.test(text5(inspection?.result)) ? [`PDI result: ${text5(inspection?.result)}`] : []
      ]
    },
    dispatch: {
      plannedQuantity: firstValue(latestPlan?.plannedQty, planQuantity),
      dispatchQuantity: dispatchQuantity || firstValue(latestPlan?.loadedQty),
      dispatchDate: formatDate3(firstText(latestSlip?.date, invoice?.date)),
      invoiceNo: firstText(invoice?.invoiceNo, latestSlip?.invoiceNo),
      rate: firstValue(invoiceLine?.rate, production.rate, order?.rate),
      saleValue: firstValue(invoiceLine?.amount, order?.orderAmount),
      vehicleNo: firstText(latestSlip?.truckNo, truck?.truckNo),
      driverName: firstText(trip?.driverName, truck?.driverName),
      // Owner, 31-Dec-2026: Driver No. = phone number of the driver's user (by user id, else by name).
      driverNo: firstText(
        rows(input.driverPhones).find((u) => trip?.driverUserId && key4(u.id) === key4(trip.driverUserId))?.mobile,
        rows(input.driverPhones).find((u) => key4(u.name) && key4(u.name) === key4(firstText(trip?.driverName, truck?.driverName)))?.mobile,
        trip?.driverMobile,
        truck?.mobileNo
      )
    },
    timeChart: {
      plannedForProduction: dateText(plannedDate),
      productionFromBoardline: dateText(processingDate(productionProcessing, "Corrugation Liner")),
      productionFromPrinting: dateText(processingDate(productionProcessing, "Printing")),
      preDispatchInspection: dateText(actualPdiDate),
      dispatch: dateText(firstText(latestSlip?.date, invoice?.date))
    },
    searchText: [jobNo, ...lotNumbers, erpCode, partyName, itemName, firstText(production.firmName)].map(key4).join(" ")
  };
}
function buildTraceabilitySearchIndex(input) {
  const pdiNormalized = (value) => text5(value).toLowerCase();
  const groupBy = (list, keyOf) => {
    const map = /* @__PURE__ */ new Map();
    list.forEach((row) => {
      const groupKey = keyOf(row);
      const group = map.get(groupKey);
      if (group) group.push(row);
      else map.set(groupKey, [row]);
    });
    return map;
  };
  const firstByKey = (list, keyOf) => {
    const map = /* @__PURE__ */ new Map();
    list.forEach((row) => {
      const rowKey = keyOf(row);
      if (!map.has(rowKey)) map.set(rowKey, row);
    });
    return map;
  };
  const boardlineByJob = groupBy(rows(input.boardline), (row) => normalizedJob(row.jobNo));
  const printingByJob2 = groupBy(rows(input.printing), (row) => normalizedJob(row.jobNo));
  const latestOfJob = (groups, jobNo) => latest(groups.get(normalizedJob(jobNo)) || [], (row) => row.updateTimestamp || row.timestamp);
  const inspectionsList = rows(input.inspections);
  const inspectionIndexById = groupBy(inspectionsList.map((row, index) => ({ row, index })), (entry) => pdiNormalized(entry.row.productionId));
  const inspectionIndexByJob = groupBy(inspectionsList.map((row, index) => ({ row, index })), (entry) => pdiNormalized(entry.row.jobNo));
  const inspectionsFor = (productionId, jobNo) => {
    const seen = /* @__PURE__ */ new Set();
    return [...inspectionIndexById.get(pdiNormalized(productionId)) || [], ...inspectionIndexByJob.get(pdiNormalized(jobNo)) || []].filter((entry) => seen.has(entry.index) ? false : (seen.add(entry.index), true)).sort((a, b) => a.index - b.index).map((entry) => entry.row);
  };
  const items = rows(input.items);
  const itemIndexByKey = /* @__PURE__ */ new Map();
  items.forEach((candidate, index) => {
    [candidate.id, candidate.erp].forEach((value) => {
      const itemKey = key4(value);
      if (itemKey && !itemIndexByKey.has(itemKey)) itemIndexByKey.set(itemKey, index);
    });
  });
  const findItem = (...candidates) => {
    let best = -1;
    candidates.forEach((value) => {
      const candidateKey = key4(value);
      if (!candidateKey) return;
      const index = itemIndexByKey.get(candidateKey);
      if (index !== void 0 && (best < 0 || index < best)) best = index;
    });
    return best < 0 ? void 0 : items[best];
  };
  const scheduleById = firstByKey(rows(input.schedules), (row) => key4(row.id));
  const orderById = firstByKey(rows(input.orders), (row) => key4(row.id));
  const companyById = firstByKey(rows(input.companies), (row) => key4(row.id));
  const complaintsByErp = groupBy(rows(input.complaints), (row) => key4(row.erpCode));
  return rows(input.productions).filter((production) => Boolean(production && text5(production.id))).map((production) => {
    const jobNo = firstText(production.transactionNo, production.jobCardNo);
    const board = latestOfJob(boardlineByJob, jobNo);
    const printing = latestOfJob(printingByJob2, jobNo);
    const inspection = findLatestInspection(inspectionsFor(production.id, jobNo), production.id, jobNo);
    const item = findItem(production.itemId, production.npdId, production.erpCode, board?.erp, printing?.erp);
    const schedule = scheduleById.get(key4(production.scheduleId));
    const order = orderById.get(key4(schedule?.orderId));
    const company = companyById.get(key4(order?.companyId));
    const erpCode = firstText(production.erpCode, inspection?.erpCode, board?.erp, printing?.erp, item?.erp);
    const partyName = firstText(production.companyName, inspection?.partyName, board?.partyName, printing?.partyName, company?.name);
    const itemName = firstText(production.itemName, item?.name, inspection?.itemName, board?.itemName, printing?.itemName);
    const complaintLots = (complaintsByErp.get(key4(erpCode)) || []).filter((complaint) => sameJob(complaint.lotNo, jobNo)).map((complaint) => text5(complaint.lotNo));
    const lotNumbers = [...new Set([text5(inspection?.lotNo), text5(printing?.lotNoPrinted), ...complaintLots].filter(Boolean))];
    return {
      id: production.id,
      productionId: production.id,
      firmName: firstText(production.firmName),
      jobNo,
      lotNo: firstText(...lotNumbers),
      lotNumbers,
      itemName,
      partyName,
      erpCode,
      status: statusOf(production),
      searchText: [jobNo, ...lotNumbers, erpCode, partyName, itemName, firstText(production.firmName)].map(key4).join(" ")
    };
  });
}
function buildTraceabilityRecordById(input, productionId) {
  const production = rows(input.productions).find((row) => Boolean(row && text5(row.id)) && row.id === productionId);
  return production ? buildTraceabilityRecord(production, input) : null;
}

// src/lib/reports/whatsappReports.ts
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

// src/lib/fluteBatch.ts
var DEFAULT_FLUTE_BATCHES = {
  A: "1",
  B: "2",
  "B+C": "3",
  C: "4",
  E: "5"
};
function normalizeFlute(value) {
  return String(value ?? "").toUpperCase().trim().replace(/\s+/g, "");
}
function buildFluteBatchMap(masters) {
  const rows2 = (masters || []).filter((row) => normalizeFlute(row.flute) && String(row.batchNo ?? "").trim() !== "");
  if (rows2.length === 0) return { ...DEFAULT_FLUTE_BATCHES };
  const map = {};
  rows2.forEach((row) => {
    map[normalizeFlute(row.flute)] = String(row.batchNo).trim();
  });
  return map;
}
function resolveFluteBatch(flute, map, stored) {
  const fromMaster = map[normalizeFlute(flute)];
  if (fromMaster) return fromMaster;
  return String(stored ?? "").trim();
}

// src/lib/serial.ts
function formatDate4(dateStr) {
  return formatDate(dateStr);
}

// src/lib/productionPlanSorting.ts
function toNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
function normalizeText2(value) {
  return String(value || "").trim();
}
function getCompanyName(row) {
  return normalizeText2(row.productionPlanCompanyName || row.companyName);
}
function getFluteBatch(row) {
  return normalizeText2(row.fluteBatches);
}
function compareFluteBatch(a, b) {
  if (!a || !b) return a === b ? 0 : a ? -1 : 1;
  const numA = Number(a);
  const numB = Number(b);
  if (Number.isFinite(numA) && Number.isFinite(numB) && numA !== numB) return numA - numB;
  return a.localeCompare(b, void 0, { sensitivity: "base", numeric: true });
}
function getReel(row) {
  return toNumber(row.reelActualWithTrimming);
}
function getJobNumber(row) {
  const text7 = normalizeText2(row.transactionNo || row.jobCardNo);
  const match = text7.match(/(\d+)\s*$/);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}
function sortByCompanyThenReelDesc(a, b) {
  return getCompanyName(a).localeCompare(getCompanyName(b), void 0, { sensitivity: "base" }) || getReel(b) - getReel(a);
}
function sortByReelDesc(a, b) {
  return getReel(b) - getReel(a);
}
function mergeSmallRowsNearClosestReel(bigRows, smallRows) {
  const merged = [...bigRows];
  if (merged.length === 0) return [...smallRows];
  smallRows.forEach((smallRow) => {
    const smallReel = getReel(smallRow);
    let closestBigRow = bigRows[0];
    let closestDifference = Number.POSITIVE_INFINITY;
    bigRows.forEach((row) => {
      const difference = Math.abs(getReel(row) - smallReel);
      if (difference < closestDifference) {
        closestDifference = difference;
        closestBigRow = row;
      }
    });
    const matchedIndex = merged.indexOf(closestBigRow);
    const insertAfter = smallReel <= getReel(closestBigRow);
    merged.splice(Math.max(0, matchedIndex + (insertAfter ? 1 : 0)), 0, smallRow);
  });
  return merged;
}
function groupMergedRowsByCompany(rows2) {
  const grouped = /* @__PURE__ */ new Map();
  rows2.forEach((row) => {
    const companyName = getCompanyName(row);
    const key6 = companyName.toLowerCase();
    grouped.set(key6, [...grouped.get(key6) || [], row]);
  });
  return Array.from(grouped.values()).sort((a, b) => {
    const maxA = Math.max(...a.map(getReel));
    const maxB = Math.max(...b.map(getReel));
    return maxB - maxA || getCompanyName(a[0]).localeCompare(getCompanyName(b[0]), void 0, { sensitivity: "base" });
  }).flat();
}
function sortProductionPlanRows(rows2) {
  const inJobOrder = [...rows2].sort((a, b) => getJobNumber(a) - getJobNumber(b));
  const groupedByFlute = /* @__PURE__ */ new Map();
  inJobOrder.forEach((row) => {
    const key6 = getFluteBatch(row).toLowerCase();
    groupedByFlute.set(key6, [...groupedByFlute.get(key6) || [], row]);
  });
  return Array.from(groupedByFlute.values()).sort((a, b) => compareFluteBatch(getFluteBatch(a[0]), getFluteBatch(b[0]))).flatMap((batchRows) => {
    const bigRows = batchRows.filter((row) => toNumber(row.plannedProductionInMeter) > 200).sort(sortByCompanyThenReelDesc);
    const smallRows = batchRows.filter((row) => toNumber(row.plannedProductionInMeter) <= 200).sort(sortByReelDesc);
    const mergedRows = mergeSmallRowsNearClosestReel(bigRows, smallRows);
    return groupMergedRowsByCompany(mergedRows);
  });
}

// src/lib/realizationTargets.ts
var MONTH_OPTIONS = ["All", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function parseAppDate2(value) {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  const onlyDate = trimmed.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(onlyDate)) {
    const [year, month, day] = onlyDate.split("-").map(Number);
    const date = new Date(year, month - 1, day);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
function toDateInput(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function normalizeDate2(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}
function fyRangeToDates(fy, month) {
  const match = String(fy || "").trim().match(/^(\d{2})-(\d{2})$/);
  if (!match) return null;
  const startYear = 2e3 + Number(match[1]);
  const monthIndex = MONTH_OPTIONS.indexOf(month);
  if (monthIndex > 0) {
    const calendarYear = monthIndex >= 4 ? startYear : startYear + 1;
    const start = new Date(calendarYear, monthIndex - 1, 1);
    const end = new Date(calendarYear, monthIndex, 0);
    return { dateFrom: toDateInput(start), dateTo: toDateInput(end) };
  }
  return {
    dateFrom: toDateInput(new Date(startYear, 3, 1)),
    dateTo: toDateInput(new Date(startYear + 1, 2, 31))
  };
}
function parseRealizationTargets(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((row) => {
      const value = Number(row?.value || 0);
      const directDateFrom = String(row?.dateFrom || "").trim();
      const directDateTo = String(row?.dateTo || "").trim();
      const parsedDateFrom = parseAppDate2(directDateFrom);
      const parsedDateTo = parseAppDate2(directDateTo);
      if (parsedDateFrom && parsedDateTo) {
        return {
          dateFrom: toDateInput(parsedDateFrom),
          dateTo: toDateInput(parsedDateTo),
          value
        };
      }
      const fy = String((row?.fy ?? row?.year) || "").trim();
      const month = String(row?.month || "All").trim() || "All";
      const legacyRange = fyRangeToDates(fy, MONTH_OPTIONS.includes(month) ? month : "All");
      if (!legacyRange) return null;
      return {
        ...legacyRange,
        value,
        fy,
        month: MONTH_OPTIONS.includes(month) ? month : "All"
      };
    }).filter((row) => Boolean(row) && Number.isFinite(row.value));
  } catch {
    return [];
  }
}
function findRealizationTargetForDate(targets, value) {
  const date = parseAppDate2(value);
  if (!date) return null;
  const dateValue = normalizeDate2(date).getTime();
  return targets.reduce((selected, row) => {
    const from = parseAppDate2(row.dateFrom);
    const to = parseAppDate2(row.dateTo);
    if (!from || !to) return selected;
    const fromValue = normalizeDate2(from).getTime();
    const toValue = normalizeDate2(to).getTime();
    if (dateValue < fromValue || dateValue > toValue) return selected;
    if (!selected) return row;
    const selectedFrom = parseAppDate2(selected.dateFrom);
    const selectedFromValue = selectedFrom ? normalizeDate2(selectedFrom).getTime() : Number.NEGATIVE_INFINITY;
    return fromValue >= selectedFromValue ? row : selected;
  }, null);
}

// src/lib/productionPlanCompany.ts
var text6 = (value) => String(value ?? "").trim();
function resolveProductionPlanCompany(production, schedule, order, companies) {
  const company = order?.companyId ? companies.find((entry) => String(entry.id) === String(order.companyId)) : void 0;
  const sources = [
    { companyName: company?.name },
    production,
    schedule || {},
    order || {}
  ];
  const name = sources.map((source) => text6(source.companyName)).find(Boolean) || text6(production.firmName) || text6(schedule?.firmName) || text6(order?.firmName) || "-";
  return { name, companyId: text6(order?.companyId) };
}

// src/lib/productionPlanStatus.ts
function normalizedText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}
function normalizeProductionPlanJobNumber(value) {
  return String(value ?? "").replace(/,/g, "").replace(/\s+/g, "").trim();
}
function numericJobNumber(value) {
  const normalized2 = normalizeProductionPlanJobNumber(value);
  const match = normalized2.match(/(\d+)$/);
  return match ? Number(match[1]) : null;
}
function buildSampleJobNumbers(requests) {
  const set = /* @__PURE__ */ new Set();
  requests.forEach((row) => {
    const job = normalizeProductionPlanJobNumber(row.jobCardNo);
    if (!job) return;
    set.add(job);
    const number = numericJobNumber(job);
    if (number !== null) set.add(String(number));
  });
  return set;
}
function deriveProductionPlanStatuses(rows2, sampleJobNumbers, minimumRealization) {
  return rows2.map((row, index) => {
    const previous = rows2[index - 1];
    const currentJob = normalizeProductionPlanJobNumber(row.transactionNo || row.jobCardNo);
    const previousJob = numericJobNumber(previous?.transactionNo || previous?.jobCardNo);
    const consecutiveSameItem = Boolean(
      previous && numericJobNumber(currentJob) !== null && previousJob !== null && numericJobNumber(currentJob) === previousJob + 1 && normalizedText(row.itemName) === normalizedText(previous.itemName)
    );
    const currentNumber = numericJobNumber(currentJob);
    const inSampleList = sampleJobNumbers.has(currentJob) || currentNumber !== null && sampleJobNumbers.has(String(currentNumber));
    const isSample = inSampleList || consecutiveSameItem;
    const realization = Number(row.realizationPerKg);
    const shouldHighlight = !isSample && minimumRealization !== null && Number.isFinite(realization) && realization < minimumRealization;
    return { ...row, isSample, shouldHighlight };
  });
}

// src/lib/firmDisplay.ts
var LEGAL_SUFFIXES = /* @__PURE__ */ new Set(["LLP", "LTD", "LIMITED", "PRIVATE", "PVT", "COMPANY"]);
function generateFirmShortName(firmName) {
  const words = String(firmName || "").trim().split(/[^A-Za-z0-9]+/).filter(Boolean).filter((word) => !LEGAL_SUFFIXES.has(word.toUpperCase()));
  const initials = words.map((word) => word[0]).join("").toUpperCase();
  return (initials || String(firmName || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 4)).toUpperCase();
}
function getFirmDisplayName(firm) {
  if (!firm) return "Unknown firm";
  return String(firm.shortName || generateFirmShortName(firm.firmName) || "Unknown firm").trim();
}
function getFirmDisplayNameById(firmId, firms, _legacyTransactionName) {
  const firm = firms.find((item) => String(item.id) === String(firmId || ""));
  if (firm) return getFirmDisplayName(firm);
  return String(firmId || "").trim() ? "Unknown firm" : "Unassigned";
}

// src/lib/phpPlateErps.ts
function firstText2(...values) {
  for (const value of values) {
    const text7 = String(value ?? "").trim();
    if (text7) return text7;
  }
  return "";
}
function getPhpPlateMainErp(job, item, fallback) {
  return firstText2(job?.masterErp, item?.raw?.masterItemNameErpCode, fallback);
}
function getPhpPlateItemErp(job, item) {
  return firstText2(job?.erpCode, item?.raw?.erpItemCode, item?.erp);
}

// src/lib/phpPlateFirm.ts
function resolvePhpPlateFirmId(job, schedules, orders) {
  if (String(job.firmId || "").trim()) return String(job.firmId).trim();
  const schedule = schedules.find((entry) => entry.id === job.scheduleId);
  if (String(schedule?.firmId || "").trim()) return String(schedule?.firmId).trim();
  return String(orders.find((entry) => entry.id === schedule?.orderId)?.firmId || "").trim();
}
function workflowDate(value) {
  return String(value.scheduledDate || value.date || "").slice(0, 10);
}

// src/lib/phpPlatePlan.ts
var s3 = (value) => String(value ?? "").trim();
var n3 = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
function buildPhpPlateWorkflowJobs(source, sourceJobs, fgProductions) {
  const linkField = source === "PHP" ? "phpScheduledJobId" : "plateScheduledJobId";
  const fgByLinkedId = /* @__PURE__ */ new Map();
  fgProductions.forEach((production) => {
    const id = s3(production[linkField]);
    if (id && !fgByLinkedId.has(id)) fgByLinkedId.set(id, production);
  });
  const jobs = sourceJobs.map((job) => {
    const linked = fgByLinkedId.get(job.id);
    return linked && s3(linked.methodology).toUpperCase() === "SCRAP" ? { ...job, methodology: linked.methodology, scheduledDate: linked.scheduledDate || job.scheduledDate, plannedQty: linked.plannedQty || job.plannedQty, productionOutputQty: linked.prodFromFFG || linked.productionOutputQty || job.productionOutputQty, sequence: linked.sequence || job.sequence, shift: linked.shift || job.shift } : job;
  });
  const ids = new Set(jobs.map((job) => job.id));
  const scrap = fgProductions.filter((production) => s3(production.methodology).toUpperCase() === "SCRAP" && s3(production[linkField]) && !ids.has(s3(production[linkField]))).map((production) => ({
    ...production,
    id: s3(production[linkField]),
    scheduledDate: production.scheduledDate || production.date,
    shift: production.shift || "Day",
    productionOutputQty: production.prodFromFFG || production.productionOutputQty || 0
  }));
  return [...jobs, ...scrap];
}
var SHIFT_ORDER = ["day", "night"];
var shiftRank = (shift) => {
  const index = SHIFT_ORDER.indexOf(shift.toLowerCase());
  return index === -1 ? SHIFT_ORDER.length : index;
};
function computePhpPlatePlanRows(args) {
  const { source, date, filters = {} } = args;
  const scheduleById = new Map(args.schedules.map((schedule) => [schedule.id, schedule]));
  const orderById = new Map(args.orders.map((order) => [order.id, order]));
  const companyById = new Map(args.companies.map((company) => [company.id, company]));
  const itemById = new Map(args.sourceItems.map((item) => [s3(item.id), item]));
  const rows2 = args.jobs.filter((job) => job.status !== "Cancelled" && !job.cancelTimestamp).filter((job) => s3(job.scheduledDate) && workflowDate(job) === date).map((job) => {
    const schedule = scheduleById.get(s3(job.scheduleId));
    const order = orderById.get(s3(schedule?.orderId)) || orderById.get(s3(job.orderId));
    const company = companyById.get(s3(order?.companyId) || s3(job.companyId));
    const firmId = resolvePhpPlateFirmId(job, args.schedules, args.orders);
    const item = itemById.get(s3(job.itemId));
    const plannedQty = n3(job.plannedQty || job.qty);
    const producedQty = n3(job.productionOutputQty);
    const done = job.status === "Completed" || s3(job.jobCompletionTimeOutput) && producedQty > 0;
    const sequenceText = s3(job.sequence);
    const sequence = sequenceText && Number.isFinite(Number(sequenceText)) ? Number(sequenceText) : null;
    return {
      job,
      source,
      date,
      shift: s3(job.shift) || "-",
      sequence,
      jobNo: s3(job.transactionNo || job.jobCardNo),
      firmId,
      firmName: getFirmDisplayNameById(firmId, args.firms),
      companyName: s3(company?.name || job.companyName),
      itemName: s3(item?.name || job.itemId),
      mainErp: getPhpPlateMainErp(job, item, order?.erpCode),
      erp: getPhpPlateItemErp(job, item) || s3(order?.erpCode),
      methodology: s3(job.methodology),
      plannedQty,
      producedQty,
      balanceQty: Math.max(0, Math.round((plannedQty - producedQty) * 100) / 100),
      status: done ? "Complete" : producedQty > 0 ? "In Progress" : "Pending"
    };
  }).filter((row) => (!filters.firm || row.firmId === filters.firm) && (!filters.company || row.companyName === filters.company) && (!filters.item || row.itemName === filters.item) && (!filters.shift || row.shift === filters.shift) && (!filters.methodology || row.methodology === filters.methodology));
  return rows2.sort((a, b) => shiftRank(a.shift) - shiftRank(b.shift) || a.shift.localeCompare(b.shift) || (a.sequence === null ? 1 : 0) - (b.sequence === null ? 1 : 0) || (a.sequence ?? 0) - (b.sequence ?? 0) || a.jobNo.localeCompare(b.jobNo, void 0, { numeric: true }));
}
var phpPlatePlanTotals = (rows2) => rows2.reduce((sum, row) => ({
  jobs: sum.jobs + 1,
  planned: sum.planned + row.plannedQty,
  produced: sum.produced + row.producedQty,
  balance: sum.balance + row.balanceQty
}), { jobs: 0, planned: 0, produced: 0, balance: 0 });
function groupPhpPlatePlanByShift(rows2) {
  const groups = [];
  rows2.forEach((row) => {
    const last = groups[groups.length - 1];
    if (last && last.shift === row.shift) last.rows.push(row);
    else groups.push({ shift: row.shift, rows: [row] });
  });
  return groups;
}

// src/lib/reports/whatsappReports.ts
var WHATSAPP_REPORT_MENUS = {
  "production-plan": "/production/plan",
  "dispatch-plan": "/dispatch/plan",
  "pending-loading": "/loading/pending",
  "php-planning": "/production/php/pending-planning",
  "plate-planning": "/production/plate/pending-planning",
  "php-production-plan": "/production/php/plan",
  "plate-production-plan": "/production/plate/plan"
};
var whatsappReportKeyForMenu = (menu) => Object.keys(WHATSAPP_REPORT_MENUS).find((key6) => WHATSAPP_REPORT_MENUS[key6] === menu);
var DEFAULT_WHATSAPP_REPORT_MESSAGES = {
  "production-plan": `\u{1F3ED} *PRODUCTION PLAN*

*Plan Date:* {{date}}
*Firm:* {{firm}}
*Jobs:* {{jobs}}
*Total Plan Qty:* {{totalQty}}
*Total Paper Weight:* {{totalPaperWeight}} Kg
*Total Value:* \u20B9{{totalValue}}

\u{1F4C4} Production Plan PDF attached.`,
  "dispatch-plan": `\u{1F69A} *DISPATCH PLAN*

*Plan Date:* {{date}}
*Plans:* {{plans}}
*Planned Qty:* {{planned}}
*Invoiced Qty:* {{invoiced}}
*Pending Qty:* {{pending}}

\u{1F4C4} Dispatch Plan PDF attached.`,
  "pending-loading": `\u{1F4E6} *PENDING LOADING*

*As on:* {{dateTime}}
*Pending Plans:* {{plans}}
*Planned Qty:* {{planned}}
*Loaded Qty:* {{loaded}}
*Pending Qty:* {{pending}}

\u{1F4C4} Pending Loading PDF attached.`,
  "php-planning": `\u{1F5C2}\uFE0F *PENDING PHP PLANNING*

*As on:* {{dateTime}}
*Firm:* {{firm}}
*Schedules:* {{schedules}}
*Required Qty:* {{required}}
*Already Planned:* {{planned}}
*Remaining to Plan:* {{remaining}}

\u{1F4C4} Pending PHP Planning PDF attached.`,
  "php-production-plan": `\u{1F3ED} *PHP PRODUCTION PLAN*

*Plan Date:* {{date}}
*Jobs:* {{jobs}}
*Planned Qty:* {{planned}}
*Produced:* {{produced}}
*Balance:* {{balance}}

{{shiftLines}}

\u{1F4C4} PHP Production Plan PDF attached.`,
  "plate-production-plan": `\u{1F3ED} *PLATE PRODUCTION PLAN*

*Plan Date:* {{date}}
*Jobs:* {{jobs}}
*Planned Qty:* {{planned}}
*Produced:* {{produced}}
*Balance:* {{balance}}

{{shiftLines}}

\u{1F4C4} Plate Production Plan PDF attached.`,
  "plate-planning": `\u{1F5C2}\uFE0F *PENDING PLATE PLANNING*

*As on:* {{dateTime}}
*Firm:* {{firm}}
*Schedules:* {{schedules}}
*Required Qty:* {{required}}
*Already Planned:* {{planned}}
*Remaining to Plan:* {{remaining}}

\u{1F4C4} Pending Plate Planning PDF attached.`
};
function renderWhatsappReportMessage(template, values) {
  const hidden = String(values.__hide || "").split(",").map((key6) => key6.trim()).filter(Boolean);
  const text7 = hidden.length ? String(template || "").split("\n").filter((line) => !hidden.some((key6) => new RegExp(`\\{\\{\\s*${key6}\\s*\\}\\}`).test(line))).join("\n") : String(template || "");
  return text7.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key6) => values[key6] ?? "");
}
var qtyText = (value) => Number(value || 0).toLocaleString("en-IN");
var money2 = (value) => value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
var s4 = (value) => String(value ?? "").trim();
var localDay = (value) => {
  const date = new Date(s4(value));
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 10);
};
function computeProductionPlanRows(lists, date, filters = {}) {
  const { productions, schedules, orders, companies, sampleRequests, settings, fluteMasters, npdItems } = lists;
  const fluteBatchMap = buildFluteBatchMap(fluteMasters);
  const sampleJobNumbers = buildSampleJobNumbers(sampleRequests);
  const target = findRealizationTargetForDate(parseRealizationTargets(settings[0]?.realizationPerKgTargets), date);
  const requiredRealization = target ? Number(target.value || 0) * 0.98 : null;
  const erpLeastGsm = /* @__PURE__ */ new Map();
  productions.forEach((p) => {
    if (p.status === "Cancelled" || p.cancelTimestamp) return;
    const erp = s4(p.erpCode);
    const gsm = Number(p.gsm || 0);
    if (erp && gsm > 0 && (!erpLeastGsm.has(erp) || gsm < erpLeastGsm.get(erp))) erpLeastGsm.set(erp, gsm);
  });
  const itemById = new Map(npdItems.map((item) => [s4(item.id), item]));
  const scheduleById = new Map(schedules.map((schedule) => [schedule.id, schedule]));
  const orderById = new Map(orders.map((order) => [order.id, order]));
  const rows2 = productions.filter((p) => p.status !== "Cancelled" && !p.cancelTimestamp).filter((p) => (s4(p.date) ? localDay(p.date) || s4(p.date) : "") === date).map((production) => {
    const schedule = scheduleById.get(production.scheduleId);
    const order = schedule ? orderById.get(schedule.orderId) : void 0;
    const company = resolveProductionPlanCompany(production, schedule, order, companies);
    const item = itemById.get(s4(production.itemId));
    return { production, company, item };
  }).filter(({ production, company, item }) => {
    if (filters.companies?.length && !filters.companies.some((selected) => selected === company.companyId || selected === company.name)) return false;
    const itemKey = item?.id || `${item?.name || ""}::${production.erpCode || ""}`;
    return !filters.item || itemKey === filters.item;
  }).map(({ production, company, item }) => ({
    ...production,
    leastGsm: erpLeastGsm.get(s4(production.erpCode)) ?? production.leastGsm,
    // Batch comes from the Flute Master, so a master change re-orders the plan.
    fluteBatches: resolveFluteBatch(production.flute, fluteBatchMap, production.fluteBatches),
    productionPlanCompanyName: company.name,
    productionPlanCompanyId: company.companyId,
    itemName: item?.name || ""
  }));
  return deriveProductionPlanStatuses(sortProductionPlanRows(rows2), sampleJobNumbers, requiredRealization);
}
function productionPlanPdfSpec(rows2, date, firmLabel = "") {
  const pdfNumber = (value) => {
    if (value === "" || value === null || value === void 0) return "";
    const num = Number(value);
    if (!Number.isFinite(num)) return String(value);
    const rounded = Math.round(num * 100) / 100;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
  };
  const jobNumber = (p) => {
    const text7 = s4(p.transactionNo || p.jobCardNo);
    return text7.match(/(\d+)\s*$/)?.[1] || text7 || "-";
  };
  let totalValue = 0;
  let totalPaperWeight = 0;
  let totalQty = 0;
  const highlightRows = [];
  const body = rows2.map((p, index) => {
    const value = (Number(p.qty || 0) || 0) * (Number(p.rate || 0) || 0);
    totalValue += value;
    totalPaperWeight += Number(p.totalPaperWeight || 0) || 0;
    totalQty += Number(p.qty || 0) || 0;
    if (p.shouldHighlight) highlightRows.push(index);
    return [
      jobNumber(p),
      s4(p.productionPlanCompanyName),
      s4(p.itemName),
      s4(p.erpCode),
      pdfNumber(p.ups),
      pdfNumber(p.qty),
      pdfNumber(p.reelAsPerCalc),
      pdfNumber(p.reelActualWithTrimming),
      pdfNumber(p.cuttingWithTrimming),
      pdfNumber(p.ply),
      s4(p.flute),
      pdfNumber(p.l1),
      pdfNumber(p.f1),
      pdfNumber(p.l2),
      pdfNumber(p.f2),
      pdfNumber(p.l3),
      pdfNumber(p.gsm),
      pdfNumber(p.totalPaperWeight),
      pdfNumber(p.plannedProductionInMeter),
      pdfNumber(p.realizationPerKg),
      pdfNumber(p.sheetWeight),
      pdfNumber(p.rate),
      value.toFixed(2),
      p.isSample ? "YES" : "",
      s4(p.remarks)
    ];
  });
  return {
    report: "production-plan",
    title: "Production Plan",
    subtitle: `Date: ${formatDate4(date)}${firmLabel ? `   Firm: ${firmLabel}` : ""}`,
    head: [
      "Job\nNo",
      "Company Name",
      "Item Name",
      "ERP\nCODE",
      "UPS",
      "Plan\nQTY",
      "Reel As\nPer\nCalculation",
      "REEL\nActual\nwith\nTRIMMING",
      "CUTTING\nwith\nTRIMMING",
      "PLY",
      "FLUTE",
      "L1",
      "F1",
      "L2",
      "F2",
      "L3",
      "GSM",
      "TOTAL\nPaper\nWEIGHT",
      "Planned\nProduction\nin Meter",
      "REALIZATION\nPER KG",
      "SHEET\nWEIGHT",
      "Rate",
      "Value",
      "Sample",
      "Remark"
    ],
    body,
    // TOTAL row: Total Paper Weight (column 18) and Value.
    foot: ["TOTAL", ...Array(16).fill(""), totalPaperWeight.toFixed(2), ...Array(4).fill(""), totalValue.toFixed(2), "", ""],
    highlightRows,
    values: {
      date: formatDate4(date),
      firm: firmLabel || "All firms",
      jobs: String(rows2.length),
      totalQty: qtyText(Math.round(totalQty)),
      totalPaperWeight: money2(totalPaperWeight),
      totalValue: money2(totalValue)
    },
    fileName: `Production_Plan_${date}.pdf`
  };
}
function computeDispatchPlanDayRows(lists, resolveOrderItem, date, toDate) {
  const from = date;
  const to = toDate && toDate >= date ? toDate : date;
  const orderById = new Map(lists.orders.map((order) => [order.id, order]));
  const companyById = new Map(lists.companies.map((company) => [company.id, company]));
  const scheduleFirm = new Map(lists.schedules.map((row) => [row.id, row.firmId]));
  const truckById = new Map(lists.trucks.map((truck) => [truck.id, truck]));
  return lists.plans.filter((plan) => {
    const day = localDay(plan.date);
    return day >= from && day <= to;
  }).map((plan) => {
    const order = orderById.get(plan.orderId);
    const item = resolveOrderItem(order);
    const itemName = s4(item?.name);
    const itemErp = s4(order?.erpCode || item?.erp);
    const firmId = String(order?.firmId || plan.orderFirmId || plan.firmId || scheduleFirm.get(plan.scheduleId) || "");
    const planned = Number(plan.plannedQty || 0);
    const invoiced = Number(plan.loadedQty || 0);
    const cancelled = Number(plan.canceledQty || 0);
    return {
      plan,
      firmId,
      firmName: getFirmDisplayNameById(firmId, lists.firms),
      companyName: s4(companyById.get(order?.companyId)?.name),
      orderNo: String(order?.orderNo || ""),
      itemName: itemName && itemErp && !itemName.toLowerCase().includes(itemErp.toLowerCase()) ? `${itemName} - ${itemErp}` : itemName || itemErp,
      itemKey: `${itemName}::${itemErp}`,
      planDate: localDay(plan.date),
      truckNo: String(truckById.get(String(plan.truckId || ""))?.truckNo || plan.truckNo || ""),
      planned,
      invoiced,
      cancelled,
      pending: planned - invoiced - cancelled
    };
  }).filter((row) => row.pending > 1e-4);
}
var sortDispatchPlanDayRows = (rows2) => [...rows2].sort((a, b) => a.planDate.localeCompare(b.planDate) || s4(a.plan.planNo).localeCompare(s4(b.plan.planNo), void 0, { numeric: true, sensitivity: "base" }));
var dispatchPlanRangeLabel = (from, to) => !to || to === from ? formatDate4(from) : `From ${formatDate4(from)} To ${formatDate4(to)}`;
function dispatchPlanColumns(rows2) {
  const showInvoiced = rows2.some((row) => Math.abs(row.invoiced) > 1e-4);
  const showCancelled = rows2.some((row) => Math.abs(row.cancelled) > 1e-4);
  const sum = (pick) => (list) => list.reduce((total, row) => total + pick(row), 0);
  const cols = [
    { key: "sr", label: "Sr.", cell: (_row, index) => index + 1 },
    { key: "planDate", label: "Plan Date", cell: (row) => formatDate4(row.planDate) },
    { key: "planNo", label: "Plan No", cell: (row) => s4(row.plan.planNo) },
    { key: "firmName", label: "Firm", cell: (row) => row.firmName },
    { key: "companyName", label: "Company", cell: (row) => row.companyName },
    { key: "orderNo", label: "Order No", cell: (row) => row.orderNo },
    { key: "itemName", label: "Item", cell: (row) => row.itemName },
    { key: "planned", label: "Planned", qty: true, cell: (row) => row.planned, total: sum((row) => row.planned) },
    ...showInvoiced ? [{ key: "invoiced", label: "Invoice Qty", qty: true, cell: (row) => row.invoiced, total: sum((row) => row.invoiced) }] : [],
    ...showCancelled ? [{ key: "cancelled", label: "Cancl", qty: true, cell: (row) => row.cancelled, total: sum((row) => row.cancelled) }] : [],
    { key: "pending", label: "Pending", qty: true, cell: (row) => row.pending, total: sum((row) => row.pending) }
  ];
  return { cols, showInvoiced, showCancelled };
}
function dispatchPlanPdfSpec(rows2, date, toDate) {
  const to = toDate && toDate >= date ? toDate : date;
  const { cols: allCols, showInvoiced } = dispatchPlanColumns(rows2);
  const cols = allCols.filter((col) => col.key !== "planNo" && col.key !== "orderNo");
  const totalOf = (key6) => cols.find((col) => col.key === key6)?.total?.(rows2) || 0;
  const rangeLabel = dispatchPlanRangeLabel(date, to);
  return {
    report: "dispatch-plan",
    title: "Dispatch Plan",
    orientation: "portrait",
    subtitle: to === date ? `Date: ${rangeLabel}` : rangeLabel,
    head: cols.map((col) => col.label),
    body: rows2.map((row, index) => cols.map((col) => col.qty ? qtyText(col.cell(row, index)) : s4(col.cell(row, index)))),
    foot: cols.map((col, index) => col.total ? qtyText(col.total(rows2)) : index === 0 ? "TOTAL" : ""),
    rightColumns: cols.map((col, index) => col.qty ? index : -1).filter((index) => index >= 0),
    values: {
      date: rangeLabel,
      plans: String(rows2.length),
      planned: qtyText(totalOf("planned")),
      invoiced: qtyText(rows2.reduce((total, row) => total + row.invoiced, 0)),
      cancelled: qtyText(rows2.reduce((total, row) => total + row.cancelled, 0)),
      pending: qtyText(totalOf("pending")),
      ...showInvoiced ? {} : { __hide: "invoiced" }
    },
    fileName: to === date ? `Dispatch_Plan_${date}.pdf` : `Dispatch_Plan_${date}_to_${to}.pdf`
  };
}
function pendingLoadingRowsFromProjections(projections, firms) {
  return projections.map((projection) => ({
    date: s4(projection.plan?.date),
    planNo: s4(projection.plan?.planNo),
    orderNo: s4(projection.order?.orderNo) || "N/A",
    firmName: getFirmDisplayNameById(projection.firmId, firms),
    companyName: s4(projection.company?.name) || "Company unavailable",
    itemName: s4(projection.item?.name) || "Item unavailable",
    itemSource: s4(projection.itemSource),
    planned: Number(projection.plan?.plannedQty || 0),
    loaded: Number(projection.plan?.loadedQty || 0),
    pending: Number(projection.pendingQty || 0)
  })).sort((a, b) => b.date.slice(0, 10).localeCompare(a.date.slice(0, 10)) || a.planNo.localeCompare(b.planNo, void 0, { numeric: true }));
}
var shortDocNo = (value) => value.match(/(\d{2}-\d{2}\/[^/]+)$/)?.[1] || value || "-";
function pendingLoadingPdfSpec(rows2, asOf) {
  const totals = rows2.reduce((sum, row) => ({ planned: sum.planned + row.planned, loaded: sum.loaded + row.loaded, pending: sum.pending + row.pending }), { planned: 0, loaded: 0, pending: 0 });
  const dateTime = asOf.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });
  const stamp = asOf.toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 16).replace(/[: ]/g, "-");
  return {
    report: "pending-loading",
    title: "Pending Loading",
    subtitle: `As on: ${dateTime}`,
    head: ["Sr.", "Plan Date", "Plan No", "Order No", "Firm", "Company", "Item", "Source", "Planned", "Loaded", "Pending"],
    body: rows2.map((row, index) => [
      String(index + 1),
      formatDate4(row.date),
      shortDocNo(row.planNo),
      shortDocNo(row.orderNo),
      row.firmName,
      row.companyName,
      row.itemName,
      row.itemSource,
      qtyText(row.planned),
      qtyText(row.loaded),
      qtyText(row.pending)
    ]),
    foot: ["TOTAL", "", "", "", "", "", "", "", qtyText(totals.planned), qtyText(totals.loaded), qtyText(totals.pending)],
    values: {
      dateTime,
      plans: String(rows2.length),
      planned: qtyText(totals.planned),
      loaded: qtyText(totals.loaded),
      pending: qtyText(totals.pending)
    },
    fileName: `Pending_Loading_${stamp}.pdf`
  };
}
function planningPdfSpec(report, rows2, asOf, firmLabel = "") {
  const source = report === "php-planning" ? "PHP" : "Plate";
  const totals = rows2.reduce((sum, row) => ({ required: sum.required + row.requiredQty, planned: sum.planned + row.alreadyPlannedQty, remaining: sum.remaining + row.remainingQty }), { required: 0, planned: 0, remaining: 0 });
  const dateTime = asOf.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });
  const stamp = asOf.toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 16).replace(/[: ]/g, "-");
  return {
    report,
    title: `Pending ${source} Planning`,
    subtitle: `As on: ${dateTime}${firmLabel ? `   Firm: ${firmLabel}` : ""}`,
    head: ["Sr.", "Sched. Date", "Schedule No", "Firm", "Order No", "Company", "FG Item", "Main ERP", `${source} ERP`, `${source} Item`, "Sched. Qty", "Sets/Pcs", "Required", "Planned", "Remaining"],
    body: rows2.map((row, index) => [
      String(index + 1),
      formatDate4(row.scheduledDate),
      shortDocNo(row.scheduleNo),
      row.firmName,
      shortDocNo(row.orderNo),
      row.companyName,
      row.fgItem,
      row.mainErp,
      row.linkedErp || "",
      row.linkedItem,
      qtyText(row.scheduledQty),
      row.setsPerBox,
      qtyText(row.requiredQty),
      qtyText(row.alreadyPlannedQty),
      qtyText(row.remainingQty)
    ]),
    foot: ["TOTAL", "", "", "", "", "", "", "", "", "", "", "", qtyText(totals.required), qtyText(totals.planned), qtyText(totals.remaining)],
    values: {
      dateTime,
      firm: firmLabel || "All firms",
      schedules: String(rows2.length),
      required: qtyText(totals.required),
      planned: qtyText(totals.planned),
      remaining: qtyText(totals.remaining)
    },
    fileName: `Pending_${source}_Planning_${stamp}.pdf`,
    rightColumns: [10, 11, 12, 13, 14]
  };
}
function phpPlatePlanPdfSpec(report, rows2, date) {
  const label = report === "php-production-plan" ? "PHP" : "Plate";
  const body = [];
  const groupRows = [];
  const shiftLines = [];
  groupPhpPlatePlanByShift(rows2).forEach((group) => {
    groupRows.push(body.length);
    body.push([`${group.shift} Shift`, "", "", "", "", "", "", "", "", "", "", "", ""]);
    group.rows.forEach((row) => body.push([
      row.sequence === null ? "No seq." : String(row.sequence),
      row.shift,
      shortDocNo(row.jobNo),
      row.firmName,
      row.companyName,
      row.itemName,
      row.mainErp,
      row.erp,
      row.methodology,
      qtyText(row.plannedQty),
      qtyText(row.producedQty),
      qtyText(row.balanceQty),
      row.status
    ]));
    const totals2 = phpPlatePlanTotals(group.rows);
    groupRows.push(body.length);
    body.push([`${group.shift} total`, "", "", "", "", "", "", "", `${totals2.jobs} jobs`, qtyText(totals2.planned), qtyText(totals2.produced), qtyText(totals2.balance), ""]);
    shiftLines.push(`*${group.shift}:* ${totals2.jobs} jobs, ${qtyText(totals2.planned)} planned, ${qtyText(totals2.balance)} balance`);
  });
  const totals = phpPlatePlanTotals(rows2);
  return {
    report,
    title: `${label} Production Plan`,
    subtitle: `Date: ${formatDate4(date)}`,
    head: ["Seq", "Shift", "Job No", "Firm", "Company", `${label} Item`, "Main ERP", `${label} ERP`, "Methodology", "Planned", "Produced", "Balance", "Status"],
    body,
    foot: ["TOTAL", "", "", "", "", "", "", "", `${totals.jobs} jobs`, qtyText(totals.planned), qtyText(totals.produced), qtyText(totals.balance), ""],
    groupRows,
    values: {
      date: formatDate4(date),
      jobs: String(totals.jobs),
      planned: qtyText(totals.planned),
      produced: qtyText(totals.produced),
      balance: qtyText(totals.balance),
      shiftLines: shiftLines.join("\n") || "No jobs scheduled."
    },
    fileName: `${label}_Production_Plan_${date}.pdf`
  };
}
function buildReportPdf(spec) {
  const doc = new jsPDF({ orientation: spec.orientation || "landscape", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const isProductionPlan = spec.report === "production-plan";
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(spec.title, pageWidth / 2, 12, { align: "center" });
  doc.setFontSize(isProductionPlan ? 8 : 10);
  doc.text(spec.subtitle, pageWidth / 2, 18, { align: "center" });
  const highlight = new Set(spec.highlightRows || []);
  if (isProductionPlan) {
    autoTable(doc, {
      head: [spec.head],
      body: spec.body,
      foot: spec.foot ? [spec.foot] : void 0,
      startY: 22,
      margin: { left: 6, right: 6 },
      theme: "grid",
      showFoot: "lastPage",
      rowPageBreak: "avoid",
      styles: { font: "helvetica", fontSize: 5.5, cellPadding: 0.8, halign: "center", valign: "middle", textColor: 0, lineColor: 0, lineWidth: 0.15, overflow: "linebreak" },
      headStyles: { fillColor: [255, 255, 255], textColor: 0, fontStyle: "bold", fontSize: 5.5 },
      footStyles: { fillColor: [255, 255, 255], textColor: 0, fontStyle: "bold" },
      columnStyles: {
        0: { cellWidth: 9 },
        1: { cellWidth: 28 },
        2: { cellWidth: 34 },
        3: { cellWidth: 11 },
        19: { cellWidth: 16 },
        22: { cellWidth: 13 },
        23: { cellWidth: 9 },
        24: { cellWidth: 26 }
      },
      didParseCell: (data) => {
        if (data.section === "foot" && data.column.index === 0) data.cell.styles.halign = "left";
        if (data.section === "body" && highlight.has(data.row.index)) data.cell.styles.fillColor = [255, 153, 153];
      }
    });
    return doc;
  }
  const qtyColumns = spec.rightColumns ? spec.rightColumns : spec.report === "pending-loading" ? [8, 9, 10] : spec.report === "php-production-plan" || spec.report === "plate-production-plan" ? [9, 10, 11] : [9, 10, 11, 12, 13];
  const groups = new Set(spec.groupRows || []);
  autoTable(doc, {
    startY: 22,
    head: [spec.head],
    // Total as the last body row in bold (as the Dispatch Plan PDF had it).
    body: spec.foot ? [...spec.body, spec.foot] : spec.body,
    ...spec.orientation === "portrait" ? { margin: { left: 8, right: 8 } } : {},
    styles: { fontSize: 7, cellPadding: 1.2, lineColor: [0, 0, 0], lineWidth: 0.1, overflow: "linebreak" },
    headStyles: { fillColor: [49, 46, 129], textColor: 255, fontStyle: "bold" },
    columnStyles: Object.fromEntries(qtyColumns.map((column) => [column, { halign: "right" }])),
    didParseCell: (data) => {
      if (data.section !== "body") return;
      if (spec.foot && data.row.index === spec.body.length) data.cell.styles.fontStyle = "bold";
      if (groups.has(data.row.index)) {
        data.cell.styles.fontStyle = "bold";
        data.cell.styles.fillColor = [226, 232, 240];
      }
    }
  });
  return doc;
}

// src/lib/pendingLoadingEligibility.ts
var normalizeKey = (value) => String(value ?? "").trim().toLowerCase();
var normalizeText3 = (value) => String(value ?? "").trim();
function firstText3(...values) {
  for (const value of values) {
    const text7 = normalizeText3(value);
    if (text7) return text7;
  }
  return "";
}
function addKey(keys, value) {
  const key6 = normalizeKey(value);
  if (key6) keys.add(key6);
}
function itemKeys(item, order) {
  const keys = /* @__PURE__ */ new Set();
  const raw = item?.raw || {};
  [
    item?.id,
    item?.erp,
    raw.id,
    raw.itemId,
    raw.npdId,
    raw.phpId,
    raw.plateId,
    raw.materialId,
    raw.erp,
    raw.erpCode,
    raw.erpItemCode,
    raw.masterItemNameErpCode,
    order?.itemId,
    order?.npdId,
    order?.erpCode
  ].forEach((value) => addKey(keys, value));
  return keys;
}
function productionItemKeys(production) {
  const keys = /* @__PURE__ */ new Set();
  [production.itemId, production.npdId, production.erpCode, production.masterErp].forEach((value) => addKey(keys, value));
  return keys;
}
function getJobFirmId(production) {
  return firstText3(
    production.orderFirmId,
    production.sourceFirmId,
    production.destinationFirmId,
    production.firmId
  );
}
function isTruthyMarker(value) {
  return ["yes", "true", "1", "posted", "tallied", "completed", "closed"].includes(normalizeKey(value));
}
function isCancelledJob(production) {
  const status = normalizeKey(production.status);
  return ["cancelled", "canceled"].includes(status) || Boolean(normalizeText3(production.cancelTimestamp));
}
function isClosedOrTallied(production) {
  const status = normalizeKey(production.status);
  return ["cancelled", "canceled", "completed", "closed", "tallied"].includes(status) || Boolean(normalizeText3(production.cancelTimestamp)) || Boolean(normalizeText3(production.tallyTimestamp)) || Boolean(normalizeText3(production.closeDate)) || normalizeKey(production.closeBy) === "yes" || isTruthyMarker(production.tallyPostingStatus);
}
function loadedQtyByJobId(slips) {
  const loaded = /* @__PURE__ */ new Map();
  slips.forEach((slip) => {
    if (["cancelled", "canceled"].includes(normalizeKey(slip.status))) return;
    (slip.lines || []).forEach((line) => {
      (line.allocations || []).forEach((allocation) => {
        if (normalizeKey(allocation.sourceType) !== "job") return;
        const jobId = normalizeKey("jobId" in allocation ? allocation.jobId : "");
        if (!jobId) return;
        const quantity2 = Number("qty" in allocation ? allocation.qty || 0 : 0);
        if (!Number.isFinite(quantity2) || quantity2 <= 0) return;
        loaded.set(jobId, (loaded.get(jobId) || 0) + quantity2);
      });
    });
  });
  return loaded;
}
function loadingWastageByJobId(slips) {
  const wastage = /* @__PURE__ */ new Map();
  slips.forEach((slip) => {
    if (["cancelled", "canceled"].includes(normalizeKey(slip.status))) return;
    (slip.jobWastage || []).forEach((row) => {
      const jobId = normalizeKey(row?.jobId);
      const quantity2 = Number(row?.qty || 0);
      if (!jobId || !Number.isFinite(quantity2) || quantity2 <= 0) return;
      wastage.set(jobId, (wastage.get(jobId) || 0) + quantity2);
    });
  });
  return wastage;
}
var LOADING_CLOSED_JOB_FIRST_DATE = "2026-11-17";
function getDispatchPlanPendingQty(plan) {
  const pending = Number(plan.plannedQty || 0) - Number(plan.loadedQty || 0) - Number(plan.canceledQty || 0);
  return Number.isFinite(pending) ? Math.max(
    0,
    pending
  ) : 0;
}
function getLoadingJobNumber(production) {
  return firstText3(production.transactionNo, production.jobCardNo);
}
var jobIndexCache = /* @__PURE__ */ new WeakMap();
function jobIndexFor(jobs) {
  let index = jobIndexCache.get(jobs);
  if (index) return index;
  index = /* @__PURE__ */ new Map();
  jobs.forEach((production, position) => {
    productionItemKeys(production).forEach((key6) => {
      const list = index.get(key6);
      if (list) list.push(position);
      else index.set(key6, [position]);
    });
  });
  jobIndexCache.set(jobs, index);
  return index;
}
function eligibleLoadingJobs(itemSource, itemId, firmId, productions, phpJobs, plateJobs, alreadyLoaded, itemAliases = [], corrugationQtyByJobId, atJobWorkerByJobId, wastageByJobId) {
  const jobQty = (production) => {
    if (source !== "FG") return Number(production.productionOutputQty || 0);
    if (corrugationQtyByJobId) return corrugationQtyByJobId.get(String(production.id || "").trim()) || 0;
    return Number(production.prodFromFFG || 0);
  };
  const source = normalizeOrderItemSource(itemSource);
  const sourceJobs = source === "PHP" ? phpJobs : source === "PLATE" ? plateJobs : productions;
  const targetItemKeys = /* @__PURE__ */ new Set();
  [itemId, ...itemAliases].forEach((value) => addKey(targetItemKeys, value));
  const targetFirm = normalizeKey(firmId);
  if (targetItemKeys.size === 0) return [];
  const index = jobIndexFor(sourceJobs);
  const positions = /* @__PURE__ */ new Set();
  targetItemKeys.forEach((key6) => index.get(key6)?.forEach((position) => positions.add(position)));
  const candidates = Array.from(positions).sort((a, b) => a - b).map((position) => sourceJobs[position]);
  return candidates.filter((production) => {
    const jobFirm = normalizeKey(getJobFirmId(production));
    if (targetFirm && jobFirm && targetFirm !== jobFirm) return false;
    if (!targetFirm && jobFirm) return false;
    if (isCancelledJob(production)) return false;
    if (isClosedOrTallied(production) && String(production.date || "").slice(0, 10) < LOADING_CLOSED_JOB_FIRST_DATE) return false;
    const productionQty = jobQty(production);
    return Number.isFinite(productionQty) && productionQty > 0;
  }).map((production) => {
    const productionQty = jobQty(production);
    const loaded = alreadyLoaded.get(normalizeKey(production.id)) || 0;
    const atJobWorker = atJobWorkerByJobId?.get(String(production.id || "").trim()) || 0;
    const loadingWastage = wastageByJobId?.get(normalizeKey(production.id)) || 0;
    return {
      jobId: production.id,
      jobNo: getLoadingJobNumber(production),
      productionQty,
      alreadyLoaded: loaded,
      loadingWastage,
      atJobWorker,
      yetToLoad: Math.max(0, productionQty - loaded - loadingWastage - atJobWorker)
    };
  }).filter((job) => Boolean(job.jobNo) && job.yetToLoad > 0).sort(
    (a, b) => b.jobNo.localeCompare(a.jobNo, void 0, { numeric: true, sensitivity: "base" })
  );
}
function resolveFirmId(plan, schedule, order, firms = []) {
  const raw = firstText3(plan.orderFirmId, plan.firmId, schedule?.firmId, order?.firmId);
  const firm = firms.find((row) => normalizeKey(row.id) === normalizeKey(raw));
  return normalizeText3(firm?.id || raw);
}
function getPendingLoadingPlanProjections(args) {
  const orderById = new Map(args.orders.map((order) => [normalizeKey(order.id), order]));
  const scheduleById = new Map(args.schedules.map((schedule) => [normalizeKey(schedule.id), schedule]));
  const companyById = new Map((args.companies || []).map((company) => [normalizeKey(company.id), company]));
  const loaded = loadedQtyByJobId(args.loadingSlips);
  const wastage = loadingWastageByJobId(args.loadingSlips);
  return args.plans.flatMap((plan) => {
    const pendingQty = getDispatchPlanPendingQty(plan);
    if (pendingQty <= 0) return [];
    const order = orderById.get(normalizeKey(plan.orderId));
    const schedule = scheduleById.get(normalizeKey(plan.scheduleId));
    const itemFromOrder = args.resolveOrderItem?.(order);
    const source = normalizeOrderItemSource(order?.itemSource || itemFromOrder?.source);
    const item = itemFromOrder || args.findItemAcrossSources?.(
      firstText3(order?.itemId, order?.npdId),
      source,
      firstText3(order?.erpCode)
    );
    const firmId = resolveFirmId(plan, schedule, order, args.firms);
    const eligibleJobs = eligibleLoadingJobs(
      source,
      item?.id || firstText3(order?.itemId, order?.npdId),
      firmId,
      args.productions,
      args.phpJobs,
      args.plateJobs,
      loaded,
      Array.from(itemKeys(item, order)),
      args.corrugationQtyByJobId,
      args.atJobWorkerByJobId,
      wastage
    );
    return [{
      plan,
      order,
      schedule,
      item,
      company: companyById.get(normalizeKey(order?.companyId)),
      firmId,
      itemSource: source,
      pendingQty,
      eligibleJobs
    }];
  });
}

// src/lib/pendingLinkedPlanning.ts
var normalizeErpCode = (value) => String(value || "").trim().toLowerCase();
function toOptionalNumber(value) {
  const numberValue3 = Number(value);
  return Number.isFinite(numberValue3) && numberValue3 > 0 ? numberValue3 : void 0;
}
var round27 = (value) => parseFloat(value.toFixed(2));
var getScheduledQty = (schedule) => Math.max(Number(schedule.qty || 0) - Number(schedule.canceledQty || 0), 0);
function findItemsByErp(items, erpCode) {
  const normalizedErp = normalizeErpCode(erpCode);
  if (!normalizedErp) return [];
  return items.filter((item) => {
    const raw = item.raw || {};
    return [item.erp, raw.erpItemCode, raw.masterItemNameErpCode].some((value) => normalizeErpCode(value) === normalizedErp);
  });
}
function plannedQtyByScheduleItem(jobRows) {
  const byItem = /* @__PURE__ */ new Map();
  const unassigned = /* @__PURE__ */ new Map();
  jobRows.forEach((row) => {
    if (!row.scheduleId) return;
    if (row.status === "Cancelled" || row.cancelTimestamp) return;
    const effectiveQty = Math.max(0, Number(row.plannedQty || row.qty || 0));
    if (effectiveQty <= 0) return;
    const itemId = String(row.itemId || "").trim();
    const key6 = `${row.scheduleId}::${itemId}`;
    byItem.set(key6, (byItem.get(key6) || 0) + effectiveQty);
    if (!itemId) unassigned.set(row.scheduleId, (unassigned.get(row.scheduleId) || 0) + effectiveQty);
  });
  return (scheduleId, itemIds, itemId) => {
    let qty = byItem.get(`${scheduleId}::${itemId}`) || 0;
    if (itemIds[0] === itemId) {
      byItem.forEach((value, key6) => {
        const [sid, iid] = [key6.slice(0, key6.indexOf("::")), key6.slice(key6.indexOf("::") + 2)];
        if (sid === scheduleId && iid && !itemIds.includes(iid)) qty += value;
      });
      qty += unassigned.get(scheduleId) || 0;
    }
    return qty;
  };
}
var getSetsPerBox = (item) => toOptionalNumber((item?.raw || {}).numberOfSetsPerBox);
var LINKED_PLANNING_FIRST_DATE = "2026-11-17";
function isScheduleInLinkedPlanningWindow(_source, schedule) {
  return String(schedule.scheduledDate || "").slice(0, 10) >= LINKED_PLANNING_FIRST_DATE;
}
function computePendingLinkedPlanningRows(args) {
  const { source, schedules, sourceItems } = args;
  const orderById = new Map(args.orders.map((order) => [order.id, order]));
  const companyById = new Map(args.companies.map((company) => [company.id, company]));
  const plannedFor = plannedQtyByScheduleItem(args.jobRows);
  return schedules.filter((schedule) => isScheduleInLinkedPlanningWindow(source, schedule)).flatMap((schedule) => {
    const order = orderById.get(schedule.orderId);
    const fgItem = args.resolveOrderItem(order);
    const company = order?.companyId ? companyById.get(order.companyId) : void 0;
    const scheduledQty = getScheduledQty(schedule);
    const isDirectSourceOrder = order?.itemSource === source;
    const scheduleErp = String(order?.erpCode || fgItem?.erp || "").trim();
    const linkedItems = isDirectSourceOrder ? sourceItems.filter((item) => item.id === String(order?.itemId || "").trim()).slice(0, 1) : findItemsByErp(sourceItems, scheduleErp);
    const itemIds = linkedItems.map((item) => item.id);
    return (linkedItems.length ? linkedItems : [void 0]).map((linkedItem) => {
      const setsPerBox = getSetsPerBox(linkedItem);
      const requiredQty = isDirectSourceOrder ? scheduledQty : linkedItem && setsPerBox ? round27(scheduledQty * setsPerBox) : 0;
      const alreadyPlannedQty = linkedItem ? plannedFor(schedule.id, itemIds, linkedItem.id) : 0;
      const remainingQty = Math.max(0, round27(requiredQty - alreadyPlannedQty));
      let matchStatus = "Ready";
      let selectable = true;
      if (!linkedItem) {
        matchStatus = isDirectSourceOrder ? `No ${source} item found for direct order` : `No ${source} master match for ERP`;
        selectable = false;
      } else if (!isDirectSourceOrder && !setsPerBox) {
        matchStatus = "Sets/Pcs per box missing";
        selectable = false;
      } else if (remainingQty <= 0) {
        matchStatus = "Already fully planned";
        selectable = false;
      }
      const rowKey = `${schedule.id}::${linkedItem?.id || ""}`;
      return { rowKey, schedule, order, company, fgItem, linkedItem, isDirectSourceOrder, scheduledQty, setsPerBox, requiredQty, alreadyPlannedQty, remainingQty, selectable, matchStatus };
    });
  }).filter((row) => {
    if (row.scheduledQty <= 0 || !row.selectable || !row.linkedItem || row.remainingQty <= 0) return false;
    return row.isDirectSourceOrder || Boolean(row.setsPerBox);
  });
}
var planningRowItemKey = (row) => {
  const item = row.linkedItem || row.fgItem;
  return item?.id || `${item?.name || ""}::${item?.erp || row.order?.erpCode || ""}`;
};
var planningRowFirmId = (row) => String(row.schedule.firmId || row.order?.firmId || "");

// src/lib/loadingWastageConfirmation.ts
var LOADING_WASTAGE_CONFIRMATION_FIRST_DATE = "2026-11-17";
var key5 = (value) => String(value ?? "").trim().toLowerCase();
var isCancelled2 = (status) => ["cancelled", "canceled"].includes(key5(status));
function parseJobConfirmations(slip) {
  const raw = slip.jobConfirmations;
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}
function slipFgJobs(slip) {
  const byJob = /* @__PURE__ */ new Map();
  (slip.lines || []).forEach((line) => {
    if (String(line.itemSource || "FG").trim().toUpperCase() !== "FG") return;
    (line.allocations || []).forEach((allocation) => {
      if (key5(allocation?.sourceType) !== "job") return;
      const jobId = String(allocation.jobId || "").trim();
      if (!jobId) return;
      const qty = Number(allocation.qty || 0);
      const current = byJob.get(jobId) || {
        jobId,
        jobNo: String(allocation.jobNo || ""),
        loadedQty: 0,
        itemName: String(line.itemName || ""),
        erpCode: String(line.erpCode || line.masterErp || line.erp || "")
      };
      current.loadedQty += Number.isFinite(qty) ? qty : 0;
      byJob.set(jobId, current);
    });
  });
  return Array.from(byJob.values());
}
function slipUnderWastageRule(slip) {
  if (isCancelled2(slip.status)) return false;
  if (String(slip.date || "").slice(0, 10) < LOADING_WASTAGE_CONFIRMATION_FIRST_DATE) return false;
  return slipFgJobs(slip).length > 0;
}
var isJobConfirmed = (confirmation) => Boolean(confirmation && String(confirmation.confirmedAt || "").trim());
function unconfirmedSlipJobs(slip) {
  if (!slipUnderWastageRule(slip)) return [];
  const confirmations = parseJobConfirmations(slip);
  return slipFgJobs(slip).filter((job) => !isJobConfirmed(confirmations.find((row) => key5(row.jobId) === key5(job.jobId))));
}
function slipAwaitsWastageConfirmation(slip) {
  if (["cancelled", "canceled"].includes(String(slip.status || "").toLowerCase())) return false;
  return unconfirmedSlipJobs(slip).length > 0;
}
function slipJobWastage(slip, jobId) {
  return (slip.jobWastage || []).reduce((sum, row) => key5(row.jobId) === key5(jobId) ? sum + (Number(row.qty) || 0) : sum, 0);
}
function printingByJob(processing, normalizeMachineName3) {
  const printed = /* @__PURE__ */ new Map();
  const corrugated = /* @__PURE__ */ new Map();
  const complete = /* @__PURE__ */ new Set();
  processing.forEach((entry) => {
    const jobId = String(entry.productionId || "").trim();
    if (!jobId) return;
    const machine = normalizeMachineName3(entry.machineName);
    if (machine === "Corrugation Liner") corrugated.set(jobId, (corrugated.get(jobId) || 0) + (Number(entry.qty) || 0));
    if (machine !== "Printing") return;
    printed.set(jobId, (printed.get(jobId) || 0) + (Number(entry.qty) || 0));
    const status = key5(entry.completionStatus);
    if (!status || status === "full") complete.add(jobId);
  });
  return { printed, complete, corrugated };
}
function loadedAndWastageByJob(slips) {
  const loaded = /* @__PURE__ */ new Map();
  const wastage = /* @__PURE__ */ new Map();
  slips.forEach((slip) => {
    if (isCancelled2(slip.status)) return;
    slipFgJobs(slip).forEach((job) => loaded.set(key5(job.jobId), (loaded.get(key5(job.jobId)) || 0) + job.loadedQty));
    (slip.jobWastage || []).forEach((row) => {
      const qty = Number(row.qty || 0);
      if (!row.jobId || !(qty > 0)) return;
      wastage.set(key5(row.jobId), (wastage.get(key5(row.jobId)) || 0) + qty);
    });
  });
  return { loaded, wastage };
}
function computePendingLoadingWastageRows(lists, normalizeMachineName3, firmName) {
  const printing = printingByJob(lists.processing, normalizeMachineName3);
  const totals = loadedAndWastageByJob(lists.loadingSlips);
  const planById = new Map(lists.plans.map((plan) => [String(plan.id), plan]));
  const orderById = new Map(lists.orders.map((order) => [String(order.id), order]));
  const companyById = new Map(lists.companies.map((company) => [String(company.id), company]));
  return lists.loadingSlips.filter((slip) => slipAwaitsWastageConfirmation(slip)).flatMap((slip) => {
    const firstLine = slip.lines?.[0];
    const plan = planById.get(String(firstLine?.dispatchPlanId || ""));
    const order = orderById.get(String(plan?.orderId || ""));
    const companyName = companyById.get(String(order?.companyId || slip.companyId || firstLine?.companyId || ""))?.name || slip.companyName || firstLine?.companyName || "";
    const firmId = String(order?.firmId || slip.orderFirmId || slip.firmId || "");
    return unconfirmedSlipJobs(slip).map((job) => {
      const jobKey = key5(job.jobId);
      const savedWastage = slipJobWastage(slip, job.jobId);
      return {
        key: `${slip.id}::${job.jobId}`,
        slipId: String(slip.id),
        slipNo: String(slip.slipNo || ""),
        date: String(slip.date || "").slice(0, 10),
        jobId: job.jobId,
        jobNo: job.jobNo,
        itemName: job.itemName,
        erpCode: job.erpCode || String(order?.erpCode || ""),
        loadedOnSlip: job.loadedQty,
        companyName,
        firmId,
        firmName: firmName(firmId),
        corrugated: printing.corrugated.get(String(job.jobId).trim()) || 0,
        printed: printing.printed.get(String(job.jobId).trim()) || 0,
        printingComplete: printing.complete.has(String(job.jobId).trim()),
        loadedAll: totals.loaded.get(jobKey) || 0,
        otherWastage: (totals.wastage.get(jobKey) || 0) - savedWastage,
        savedWastage
      };
    });
  });
}

// src/lib/reports/serverReports.ts
function catalogFrom(helpers) {
  const rows2 = helpers.catalogRows || { fgRows: [], phpRows: [], plateRows: [], materialRows: [] };
  return createOrderItemCatalog(rows2);
}
var REPORT_DEFINITIONS = {
  // Pending Loading Wastage (Loading and Billing menus): only the waiting jobs go to the browser.
  "pending-loading-wastage": {
    permission: "/billing/pending-loading-wastage|/loading/pending-loading-wastage",
    lists: [
      { key: "loadingSlips", entity: "loading_slips", scope: "all" },
      { key: "processing", entity: "production_processing", scope: "all" },
      { key: "plans", entity: "dispatch_plans", scope: "all" },
      { key: "orders", entity: "orders", scope: "all" },
      { key: "companies", entity: "companies", scope: "all" },
      { key: "firms", entity: "firms", scope: "all" }
    ],
    compute: (lists) => computePendingLoadingWastageRows(
      { loadingSlips: lists.loadingSlips, processing: lists.processing, plans: lists.plans, orders: lists.orders, companies: lists.companies, firms: lists.firms },
      normalizeMachineName,
      (firmId) => getFirmDisplayNameById(firmId, lists.firms)
    )
  },
  "paper-requirement": {
    permission: "/reports/paper-requirement",
    catalog: true,
    lists: [
      { key: "productions", entity: "productions", scope: "firm" },
      { key: "orders", entity: "orders", scope: "firm" },
      { key: "schedules", entity: "orders_schedule", scope: "firm" },
      { key: "dispatchPlans", entity: "dispatch_plans", scope: "firm" },
      { key: "loadingSlips", entity: "loading_slips", scope: "firm" },
      { key: "materials", entity: "materials", scope: "firm" },
      { key: "materialIn", entity: "material_in", scope: "firm" },
      { key: "packingSlips", entity: "material_in_packing_slips", scope: "firm" },
      { key: "issueEntries", entity: "material_issues", scope: "firm" },
      { key: "issueReelLines", entity: "material_issue_reel_lines", scope: "firm" },
      { key: "returnEntries", entity: "material_returns", scope: "firm" },
      { key: "returnReelLines", entity: "material_return_reel_lines", scope: "firm" },
      { key: "purchaseOrders", entity: "purchase_orders", scope: "firm" },
      { key: "purchaseOrderLines", entity: "purchase_order_lines", scope: "firm" },
      { key: "rapcRanges", entity: "rapc_ranges", scope: "firm" }
    ],
    compute: (lists, params, helpers) => computePaperRequirement(lists, {
      uptoDate: String(params.uptoDate || ""),
      resolveOrderItem: catalogFrom(helpers).resolveOrderItem
    })
  }
};
REPORT_DEFINITIONS["jobs-in-progress"] = {
  permission: "/reports/jobs-in-progress",
  npdItems: true,
  lists: [
    { key: "productions", entity: "productions", scope: "firm" },
    { key: "processing", entity: "production_processing", scope: "firm" },
    { key: "plans", entity: "dispatch_plans", scope: "firm" },
    { key: "loadingSlips", entity: "loading_slips", scope: "all" },
    { key: "invoiceLineItems", entity: "invoice_line_items", scope: "all" }
  ],
  compute: (lists, _params, helpers) => computeJobsInProgressRows(lists, (helpers.npdItems || []).map(normalizeNpdItem))
};
REPORT_DEFINITIONS["jobwise-reel-consumption"] = {
  permission: "/reports/jobwise-reel-consumption",
  lists: [
    { key: "productions", entity: "productions", scope: "firm" },
    { key: "materialIssues", entity: "material_issues", scope: "firm" },
    { key: "materials", entity: "materials", scope: "firm" },
    { key: "materialIn", entity: "material_in", scope: "firm" },
    { key: "packingSlips", entity: "material_in_packing_slips", scope: "firm" },
    { key: "issueReelLines", entity: "material_issue_reel_lines", scope: "firm" },
    { key: "returnReelLines", entity: "material_return_reel_lines", scope: "firm" }
  ],
  compute: (lists) => computeJobwiseReelConsumptionRows(lists)
};
REPORT_DEFINITIONS["conversion-cost-summary"] = {
  permission: "/reports/conversion-cost|/reports/conversion-cost-month-wise|/reports/conversion-cost-details",
  lists: [
    { key: "materialIssues", entity: "material_issues", scope: "firm" },
    { key: "issueLines", entity: "material_issue_lines", scope: "firm" },
    { key: "materials", entity: "materials", scope: "firm" },
    { key: "materialIn", entity: "material_in", scope: "firm" },
    { key: "fixedExpenses", entity: "fixed_monthly_expenses", scope: "firm" },
    { key: "productions", entity: "productions", scope: "firm" },
    { key: "issueReelLines", entity: "material_issue_reel_lines", scope: "firm" },
    { key: "returnReelLines", entity: "material_return_reel_lines", scope: "firm" }
  ],
  compute: (lists, params) => computeConversionCostSummary(lists, String(params.fy || ""))
};
REPORT_DEFINITIONS["conversion-cost-month-wise"] = {
  permission: "/reports/conversion-cost-month-wise",
  lists: [
    { key: "materialIssues", entity: "material_issues", scope: "firm" },
    { key: "issueLines", entity: "material_issue_lines", scope: "firm" },
    { key: "materials", entity: "materials", scope: "firm" },
    { key: "materialIn", entity: "material_in", scope: "firm" },
    { key: "fixedExpenses", entity: "fixed_monthly_expenses", scope: "firm" },
    { key: "productions", entity: "productions", scope: "firm" },
    { key: "packingSlips", entity: "material_in_packing_slips", scope: "firm" },
    { key: "issueReelLines", entity: "material_issue_reel_lines", scope: "firm" },
    { key: "returnReelLines", entity: "material_return_reel_lines", scope: "firm" }
  ],
  compute: (lists, params) => computeConversionCostMonthWise(lists, String(params.fy || ""))
};
REPORT_DEFINITIONS["summary-sheet"] = {
  permission: "/reports/summary-sheet",
  npdItems: true,
  lists: [
    { key: "productions", entity: "productions", scope: "all" },
    { key: "processing", entity: "production_processing", scope: "all" },
    { key: "orders", entity: "orders", scope: "all" },
    { key: "schedules", entity: "orders_schedule", scope: "all" },
    { key: "plans", entity: "dispatch_plans", scope: "all" },
    { key: "slips", entity: "loading_slips", scope: "all" },
    { key: "invoices", entity: "invoices", scope: "all" },
    { key: "invoiceLines", entity: "invoice_line_items", scope: "all" },
    { key: "trucks", entity: "trucks", scope: "all" },
    { key: "companies", entity: "companies", scope: "firm" },
    { key: "firms", entity: "firms", scope: "firm" },
    { key: "preAppDispatches", entity: "pre_app_dispatches", scope: "all" },
    { key: "inspections", entity: "pre_dispatch_inspections", scope: "all" },
    { key: "boardlineQc", entity: "boardline_qc_checks", scope: "all" },
    { key: "printingQc", entity: "printing_qc_checks", scope: "all" }
  ],
  // Blank cells are left out to keep the download small (the page reads a missing value as blank).
  compute: (lists, _params, helpers) => computeSummarySheetRows(lists, (helpers.npdItems || []).map(normalizeNpdItem)).map((row) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== "" && value !== null && value !== void 0)))
};
REPORT_DEFINITIONS["production-plan-status"] = {
  permission: "/production/plan",
  npdItems: true,
  lists: REPORT_DEFINITIONS["summary-sheet"].lists,
  compute: (lists, _params, helpers) => computeSummarySheetRows(lists, (helpers.npdItems || []).map(normalizeNpdItem)).map((row) => ({
    id: String(row.__productionId || ""),
    status: String(row.Status || ""),
    consumed: Number(row["PPR Used"] || 0) || 0,
    loading: Number(row["Total Loading"] || 0) || 0,
    invoice: Number(row["Total Dispatch"] || 0) || 0
  })).filter((row) => row.id)
};
REPORT_DEFINITIONS["summary-sheet-tiles"] = {
  permission: "/reports/summary-sheet",
  npdItems: true,
  lists: [
    { key: "orders", entity: "orders", scope: "all" },
    { key: "schedules", entity: "orders_schedule", scope: "all" },
    { key: "plans", entity: "dispatch_plans", scope: "all" },
    { key: "slips", entity: "loading_slips", scope: "all" },
    { key: "invoices", entity: "invoices", scope: "all" },
    { key: "invoiceLines", entity: "invoice_line_items", scope: "all" },
    { key: "companies", entity: "companies", scope: "all" },
    { key: "firms", entity: "firms", scope: "all" },
    { key: "materials", entity: "materials", scope: "all" },
    { key: "materialFirmOpenings", entity: "material_firm_openings", scope: "all" },
    { key: "materialIn", entity: "material_in", scope: "all" },
    { key: "issueLines", entity: "material_issue_lines", scope: "all" },
    { key: "phpJobs", entity: "php_job_master", scope: "all" },
    { key: "plateJobs", entity: "plate_job_master", scope: "all" },
    { key: "productions", entity: "productions", scope: "all" },
    { key: "reelIssues", entity: "material_issues", scope: "all" },
    { key: "reelIssueLines", entity: "material_issue_reel_lines", scope: "all" },
    { key: "reelReturns", entity: "material_returns", scope: "all" },
    { key: "reelReturnLines", entity: "material_return_reel_lines", scope: "all" }
  ],
  compute: (lists, _params, helpers) => computeSummarySheetExtras(lists, (helpers.npdItems || []).map(normalizeNpdItem))
};
REPORT_DEFINITIONS["qc-master-data"] = {
  permission: "/quality/qc-master-data",
  npdItems: true,
  lists: [
    { key: "orders", entity: "orders", scope: "all" },
    { key: "companies", entity: "companies", scope: "all" },
    { key: "boardChecks", entity: "boardline_qc_checks", scope: "all" },
    { key: "printingChecks", entity: "printing_qc_checks", scope: "all" },
    { key: "qcUpdates", entity: "qc_update_records", scope: "all" }
  ],
  compute: (lists, _params, helpers) => buildQcMasterRows((helpers.npdItems || []).map(normalizeNpdItem), lists.orders || [], lists.companies || [], lists.boardChecks || [], lists.printingChecks || [], lists.qcUpdates || [])
};
REPORT_DEFINITIONS["pending-po-detail"] = {
  permission: "/sales-analysis/pending-po",
  npdItems: true,
  lists: [
    { key: "orders", entity: "orders", scope: "all" },
    { key: "schedules", entity: "orders_schedule", scope: "all" },
    { key: "productions", entity: "productions", scope: "all" },
    { key: "phpJobs", entity: "php_job_master", scope: "all" },
    { key: "plateJobs", entity: "plate_job_master", scope: "all" },
    { key: "companies", entity: "companies", scope: "all" },
    { key: "firms", entity: "firms", scope: "all" }
  ],
  compute: (lists, _params, helpers) => computePendingPoDetail(lists, (helpers.npdItems || []).map(normalizeNpdItem))
};
REPORT_DEFINITIONS["conversion-cost-details"] = {
  permission: "/reports/conversion-cost-details",
  lists: [
    { key: "materialIssues", entity: "material_issues", scope: "firm" },
    { key: "issueLines", entity: "material_issue_lines", scope: "firm" },
    { key: "materials", entity: "materials", scope: "firm" },
    { key: "materialIn", entity: "material_in", scope: "firm" },
    { key: "packingSlips", entity: "material_in_packing_slips", scope: "firm" },
    { key: "issueReelLines", entity: "material_issue_reel_lines", scope: "firm" },
    { key: "returnReelLines", entity: "material_return_reel_lines", scope: "firm" },
    { key: "fixedExpenses", entity: "fixed_monthly_expenses", scope: "firm" },
    { key: "fixedDailyExpenses", entity: "fixed_daily_expenses", scope: "firm" },
    { key: "productions", entity: "productions", scope: "firm" },
    { key: "processing", entity: "production_processing", scope: "firm" },
    { key: "invoices", entity: "invoices", scope: "firm" },
    { key: "invoiceLines", entity: "invoice_line_items", scope: "firm" }
  ],
  compute: (lists, params) => computeConversionCostBase(lists, String(params.fromDate || ""), String(params.toDate || ""))
};
REPORT_DEFINITIONS["audit-dashboard"] = {
  permission: "/audit-dashboard",
  npdItems: true,
  lists: [
    { key: "materialIn", entity: "material_in", scope: "firm" },
    { key: "materialIssues", entity: "material_issues", scope: "firm" },
    { key: "materialIssueLines", entity: "material_issue_lines", scope: "firm" },
    { key: "materialReturns", entity: "material_returns", scope: "firm" },
    { key: "materialReturnLines", entity: "material_return_lines", scope: "firm" },
    { key: "invoices", entity: "invoices", scope: "firm" },
    { key: "productions", entity: "productions", scope: "firm" }
  ],
  compute: (lists, _params, helpers) => computeAuditDashboard(lists, (helpers.npdItems || []).map(normalizeNpdItem))
};
REPORT_DEFINITIONS["qc-view"] = {
  permission: "/quality/qc-view",
  npdItems: true,
  lists: [
    { key: "productions", entity: "productions", scope: "all" },
    { key: "processing", entity: "production_processing", scope: "all" },
    { key: "boardline", entity: "boardline_qc_checks", scope: "firm" },
    { key: "printing", entity: "printing_qc_checks", scope: "firm" },
    { key: "inspections", entity: "pre_dispatch_inspections", scope: "all" },
    { key: "loadingSlips", entity: "loading_slips", scope: "all" },
    { key: "plans", entity: "dispatch_plans", scope: "all" },
    { key: "settings", entity: "settings", scope: "firm" },
    { key: "materials", entity: "materials", scope: "firm" },
    { key: "materialIssues", entity: "material_issues", scope: "all" },
    { key: "materialIssueLines", entity: "material_issue_lines", scope: "all" },
    { key: "materialIssueReelLines", entity: "material_issue_reel_lines", scope: "all" },
    { key: "materialReturns", entity: "material_returns", scope: "all" },
    { key: "materialReturnLines", entity: "material_return_lines", scope: "all" },
    { key: "materialReturnReelLines", entity: "material_return_reel_lines", scope: "all" },
    { key: "qcUpdates", entity: "qc_update_records", scope: "all" },
    { key: "blockRecords", entity: "qc_block_records", scope: "all" },
    { key: "controlRecords", entity: "control_records", scope: "all" }
  ],
  compute: (lists, _params, helpers) => computeQcViewRows(lists, toQcItems((helpers.npdItems || []).map(normalizeNpdItem)))
};
REPORT_DEFINITIONS["traceability-index"] = {
  permission: "/quality/traceability",
  npdItems: true,
  lists: [
    { key: "productions", entity: "productions", scope: "all" },
    { key: "companies", entity: "companies", scope: "all" },
    { key: "orders", entity: "orders", scope: "all" },
    { key: "schedules", entity: "orders_schedule", scope: "all" },
    { key: "processing", entity: "production_processing", scope: "all" },
    { key: "boardline", entity: "boardline_qc_checks", scope: "all" },
    { key: "printing", entity: "printing_qc_checks", scope: "all" },
    { key: "inspections", entity: "pre_dispatch_inspections", scope: "all" },
    { key: "dispatchPlans", entity: "dispatch_plans", scope: "all" },
    { key: "loadingSlips", entity: "loading_slips", scope: "all" },
    { key: "invoices", entity: "invoices", scope: "all" },
    { key: "invoiceLineItems", entity: "invoice_line_items", scope: "all" },
    { key: "trucks", entity: "trucks", scope: "all" },
    { key: "qcUpdates", entity: "qc_update_records", scope: "all" },
    { key: "complaints", entity: "quality_complaints", scope: "all" },
    { key: "materials", entity: "materials", scope: "all" },
    { key: "materialIssueReelLines", entity: "material_issue_reel_lines", scope: "all" },
    { key: "materialReturnReelLines", entity: "material_return_reel_lines", scope: "all" }
  ],
  compute: (lists, _params, helpers) => buildTraceabilitySearchIndex({ ...lists, items: (helpers.npdItems || []).map(normalizeNpdItem) })
};
REPORT_DEFINITIONS["traceability-record"] = {
  permission: "/quality/traceability",
  npdItems: true,
  lists: [
    { key: "productions", entity: "productions", scope: "all" },
    { key: "companies", entity: "companies", scope: "all" },
    { key: "orders", entity: "orders", scope: "all" },
    { key: "schedules", entity: "orders_schedule", scope: "all" },
    { key: "processing", entity: "production_processing", scope: "all" },
    { key: "boardline", entity: "boardline_qc_checks", scope: "all" },
    { key: "printing", entity: "printing_qc_checks", scope: "all" },
    { key: "inspections", entity: "pre_dispatch_inspections", scope: "all" },
    { key: "dispatchPlans", entity: "dispatch_plans", scope: "all" },
    { key: "loadingSlips", entity: "loading_slips", scope: "all" },
    { key: "invoices", entity: "invoices", scope: "all" },
    { key: "invoiceLineItems", entity: "invoice_line_items", scope: "all" },
    { key: "trucks", entity: "trucks", scope: "all" },
    { key: "qcUpdates", entity: "qc_update_records", scope: "all" },
    { key: "complaints", entity: "quality_complaints", scope: "all" },
    { key: "materials", entity: "materials", scope: "all" },
    { key: "materialIssueReelLines", entity: "material_issue_reel_lines", scope: "all" },
    { key: "materialReturnReelLines", entity: "material_return_reel_lines", scope: "all" },
    { key: "driverAssignments", entity: "truck_driver_assignments", scope: "all" },
    { key: "users", entity: "users", scope: "all" }
  ],
  compute: (lists, params, helpers) => buildTraceabilityRecordById({ ...lists, users: void 0, driverPhones: (lists.users || []).map((u) => ({ id: String(u.id || ""), name: String(u.name || ""), mobile: String(u.mobile || "") })), items: (helpers.npdItems || []).map(normalizeNpdItem) }, String(params.productionId || ""))
};
REPORT_DEFINITIONS["wa-production-plan"] = {
  permission: "/production/plan",
  catalog: true,
  lists: [
    { key: "productions", entity: "productions", scope: "firm" },
    { key: "schedules", entity: "orders_schedule", scope: "firm" },
    { key: "orders", entity: "orders", scope: "firm" },
    { key: "companies", entity: "companies", scope: "firm" },
    { key: "sampleRequests", entity: "sample_requests", scope: "firm" },
    { key: "settings", entity: "settings", scope: "firm" },
    { key: "fluteMasters", entity: "flute_masters", scope: "firm" }
  ],
  compute: (lists, params, helpers) => {
    const npdItems = (helpers.catalogRows?.fgRows || []).map(normalizeNpdItem);
    const filters = params.filters || {};
    const rows2 = computeProductionPlanRows({ ...lists, npdItems }, String(params.date || ""), {
      companies: Array.isArray(filters.companies) ? filters.companies.map(String) : [],
      item: String(filters.item || "")
    });
    return productionPlanPdfSpec(rows2, String(params.date || ""), String(params.firmLabel || ""));
  }
};
REPORT_DEFINITIONS["wa-dispatch-plan"] = {
  permission: "/dispatch/plan",
  catalog: true,
  lists: [
    { key: "plans", entity: "dispatch_plans", scope: "all" },
    { key: "orders", entity: "orders", scope: "all" },
    { key: "companies", entity: "companies", scope: "all" },
    { key: "schedules", entity: "orders_schedule", scope: "all" },
    { key: "trucks", entity: "trucks", scope: "all" },
    { key: "firms", entity: "firms", scope: "all" }
  ],
  compute: (lists, params, helpers) => {
    const { resolveOrderItem } = catalogFrom(helpers);
    const filters = params.filters || {};
    const fromDate = String(params.date || "");
    const toDate = /^\d{4}-\d{2}-\d{2}$/.test(String(filters.toDate || "")) ? String(filters.toDate) : fromDate;
    const companyList = (Array.isArray(filters.company) ? filters.company : filters.company ? [filters.company] : []).map((name) => String(name));
    const rows2 = sortDispatchPlanDayRows(computeDispatchPlanDayRows(lists, resolveOrderItem, fromDate, toDate).filter(
      (row) => (!filters.firm || row.firmId === String(filters.firm)) && (!companyList.length || companyList.includes(String(row.companyName))) && (!filters.item || row.itemKey === String(filters.item))
    ));
    return dispatchPlanPdfSpec(rows2, fromDate, toDate);
  }
};
REPORT_DEFINITIONS["wa-pending-loading"] = {
  permission: "/loading/pending",
  catalog: true,
  lists: [
    { key: "plans", entity: "dispatch_plans", scope: "all" },
    { key: "orders", entity: "orders", scope: "all" },
    { key: "schedules", entity: "orders_schedule", scope: "all" },
    { key: "firms", entity: "firms", scope: "all" },
    { key: "companies", entity: "companies", scope: "all" },
    { key: "productions", entity: "productions", scope: "all" },
    { key: "phpJobs", entity: "php_job_master", scope: "all" },
    { key: "plateJobs", entity: "plate_job_master", scope: "all" },
    { key: "loadingSlips", entity: "loading_slips", scope: "all" },
    { key: "processing", entity: "production_processing", scope: "all" }
  ],
  compute: (lists, params, helpers) => {
    const rows2 = helpers.catalogRows || { fgRows: [], phpRows: [], plateRows: [], materialRows: [] };
    const { resolveOrderItem, findItemAcrossSources } = createOrderItemCatalog({ ...rows2, materialRows: [] });
    const atJobWorker = new Map(Object.entries(params.atJobWorkerByJobId || {}).map(([jobId, qty]) => [jobId, Number(qty || 0)]));
    const projections = getPendingLoadingPlanProjections({
      ...lists,
      corrugationQtyByJobId: corrugationLinerQtyByJobId(lists.processing),
      atJobWorkerByJobId: atJobWorker,
      resolveOrderItem,
      findItemAcrossSources
    });
    const filters = params.filters || {};
    const filtered = projections.filter(
      (projection) => (!filters.firm || String(projection.firmId || "").toLowerCase() === String(filters.firm).trim().toLowerCase()) && (!filters.source || projection.itemSource === String(filters.source)) && (!filters.company || (projection.company?.name || "Company unavailable") === String(filters.company)) && (!filters.item || (projection.item?.name || "Item unavailable") === String(filters.item))
    );
    return pendingLoadingPdfSpec(pendingLoadingRowsFromProjections(filtered, lists.firms), new Date(String(params.asOf || (/* @__PURE__ */ new Date()).toISOString())));
  }
};
for (const [name, source, permission] of [["wa-php-planning", "PHP", "/production/php/pending-planning"], ["wa-plate-planning", "PLATE", "/production/plate/pending-planning"]]) {
  REPORT_DEFINITIONS[name] = {
    permission,
    catalog: true,
    lists: [
      { key: "schedules", entity: "orders_schedule", scope: "all" },
      { key: "orders", entity: "orders", scope: "all" },
      { key: "companies", entity: "companies", scope: "firm" },
      { key: "firms", entity: "firms", scope: "all" },
      { key: "jobRows", entity: source === "PHP" ? "php_job_master" : "plate_job_master", scope: "firm" }
    ],
    compute: (lists, params, helpers) => {
      const { resolveOrderItem, itemsBySource } = catalogFrom(helpers);
      const filters = params.filters || {};
      const rows2 = computePendingLinkedPlanningRows({
        source,
        schedules: lists.schedules,
        orders: lists.orders,
        companies: lists.companies,
        jobRows: lists.jobRows,
        sourceItems: itemsBySource[source] || [],
        resolveOrderItem
      }).filter((row) => {
        const date = String(row.schedule.scheduledDate || "").slice(0, 10);
        return (!filters.firm || planningRowFirmId(row) === String(filters.firm)) && (!filters.company || row.company?.id === String(filters.company)) && (!filters.item || planningRowItemKey(row) === String(filters.item)) && (!filters.from || date >= String(filters.from)) && (!filters.to || date <= String(filters.to));
      }).sort((a, b) => new Date(b.schedule.scheduledDate).getTime() - new Date(a.schedule.scheduledDate).getTime());
      return planningPdfSpec(name === "wa-php-planning" ? "php-planning" : "plate-planning", rows2.map((row) => ({
        scheduledDate: String(row.schedule.scheduledDate || ""),
        scheduleNo: String(row.schedule.scheduleNo || ""),
        firmName: getFirmDisplayNameById(planningRowFirmId(row), lists.firms),
        orderNo: String(row.order?.orderNo || ""),
        companyName: String(row.company?.name || ""),
        fgItem: row.isDirectSourceOrder ? "Direct Order" : String(row.fgItem?.name || ""),
        mainErp: String(row.order?.erpCode || row.fgItem?.erp || ""),
        linkedErp: String(row.linkedItem?.erp || ""),
        linkedItem: String(row.linkedItem?.name || ""),
        scheduledQty: row.scheduledQty,
        setsPerBox: row.isDirectSourceOrder ? "Direct" : String(row.setsPerBox ?? ""),
        requiredQty: row.requiredQty,
        alreadyPlannedQty: row.alreadyPlannedQty,
        remainingQty: row.remainingQty
      })), new Date(String(params.asOf || (/* @__PURE__ */ new Date()).toISOString())), String(params.firmLabel || ""));
    }
  };
}
for (const [name, source, permission] of [["wa-php-production-plan", "PHP", "/production/php/plan"], ["wa-plate-production-plan", "PLATE", "/production/plate/plan"]]) {
  REPORT_DEFINITIONS[name] = {
    permission,
    catalog: true,
    lists: [
      { key: "sourceJobs", entity: source === "PHP" ? "php_job_master" : "plate_job_master", scope: "all" },
      { key: "productions", entity: "productions", scope: "all" },
      { key: "schedules", entity: "orders_schedule", scope: "all" },
      { key: "orders", entity: "orders", scope: "all" },
      { key: "companies", entity: "companies", scope: "all" },
      { key: "firms", entity: "firms", scope: "all" }
    ],
    compute: (lists, params, helpers) => {
      const { itemsBySource } = catalogFrom(helpers);
      const date = String(params.date || "");
      const rows2 = computePhpPlatePlanRows({
        source,
        date,
        jobs: buildPhpPlateWorkflowJobs(source, lists.sourceJobs, lists.productions),
        schedules: lists.schedules,
        orders: lists.orders,
        companies: lists.companies,
        firms: lists.firms,
        sourceItems: itemsBySource[source] || [],
        filters: params.filters || {}
      });
      return phpPlatePlanPdfSpec(source === "PHP" ? "php-production-plan" : "plate-production-plan", rows2, date);
    }
  };
}
function runReport(name, lists, params, helpers) {
  const definition = REPORT_DEFINITIONS[name];
  if (!definition) throw new Error(`Unknown report ${name}`);
  return definition.compute(lists, params, helpers);
}
export {
  DEFAULT_WHATSAPP_REPORT_MESSAGES,
  REPORT_DEFINITIONS,
  WHATSAPP_REPORT_MENUS,
  buildReportPdf,
  renderWhatsappReportMessage,
  runReport,
  whatsappReportKeyForMenu
};
