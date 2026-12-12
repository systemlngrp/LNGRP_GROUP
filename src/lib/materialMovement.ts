import {
  Material,
  MaterialIn,
  MaterialInPackingSlip,
  MaterialIssueLine,
  MaterialIssueReelLine,
  MaterialFirmOpening,
  MaterialReturnLine,
  MaterialReturnReelLine,
  Production,
} from "../types";
import { formatOurReelNo, getNextReelNumber } from "./materialNumbering";

export function round2(value: number) {
  return Number((Number(value) || 0).toFixed(2));
}

export const REEL_BALANCE_TOLERANCE_KG = 0.004;
export const OPENING_REEL_MATERIAL_IN_ID = "OPENING";

function normalizeReference(value: unknown) {
  return String(value || "").trim().toLowerCase();
}

function reelBalanceKey(productionId: string, line: Pick<MaterialIssueReelLine, "packingSlipId" | "ourReelNo">) {
  const reelIdentity = String(line.packingSlipId || line.ourReelNo || "").trim();
  return productionId && reelIdentity ? `${productionId}::${reelIdentity}` : "";
}

function reelIdentityKeys(
  productionId: string,
  line: Pick<MaterialIssueReelLine, "packingSlipId" | "ourReelNo">
) {
  if (!productionId) return [];
  const packingSlipId = normalizeReference(line.packingSlipId);
  const reelNo = normalizeReference(line.ourReelNo);
  return [
    packingSlipId ? `${productionId}::slip::${packingSlipId}` : "",
    reelNo ? `${productionId}::reel::${reelNo}` : "",
  ].filter(Boolean);
}

export function isOpeningReelPackingSlip(slip: Pick<MaterialInPackingSlip, "materialInId">) {
  // Older opening entries were saved as "Opening" while newer entries use
  // "OPENING".  Both are the same stock source and must remain issuable.
  return normalizeReference(slip.materialInId) === normalizeReference(OPENING_REEL_MATERIAL_IN_ID);
}

export function isActiveReelMaterial(material: Pick<Material, "type" | "active"> | undefined) {
  return Boolean(
    material &&
      normalizeReference(material.type) === "reel" &&
      normalizeReference(material.active || "Yes") !== "no"
  );
}

function buildProductionResolver(productions: Pick<Production, "id" | "transactionNo" | "jobCardNo">[] = []) {
  const productionIds = new Set(productions.map((production) => String(production.id || "").trim()).filter(Boolean));
  const productionIdByJobNo = new Map<string, string>();

  productions.forEach((production) => {
    const id = String(production.id || "").trim();
    if (!id) return;
    [production.transactionNo, production.jobCardNo].forEach((jobNo) => {
      const normalizedJobNo = normalizeReference(jobNo);
      if (normalizedJobNo) productionIdByJobNo.set(normalizedJobNo, id);
    });
  });

  return (line: Pick<MaterialIssueReelLine, "productionId" | "jobNo">) => {
    const directId = String(line.productionId || "").trim();
    if (directId && (productionIds.size === 0 || productionIds.has(directId))) return directId;
    return productionIdByJobNo.get(normalizeReference(line.jobNo)) || directId;
  };
}

export function calculateMaterialIssueAmount(qty: number, rate: number) {
  return round2(round2(qty) * round2(rate));
}

function getMaterialInLineRate(line: MaterialIn["lines"][number]) {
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

export function resolveMaterialIssueRate(
  materialId: string,
  materials: Pick<Material, "id" | "openingRate">[],
  materialIn: MaterialIn[],
  qty: number,
  options?: {
    useLatestRateAsOpeningRate?: boolean;
    firmId?: string;
    firmOpenings?: Pick<MaterialFirmOpening, "materialId" | "firmId" | "openingRate">[];
  }
) {
  const material = materials.find((entry) => entry.id === materialId);
  const firmId = String(options?.firmId || "").trim();
  const firmOpening = firmId
    ? options?.firmOpenings?.find(
        (opening) => opening.materialId === materialId && String(opening.firmId || "").trim() === firmId
      )
    : undefined;
  const openingRate = round2(Number(firmOpening?.openingRate ?? material?.openingRate ?? 0));
  const latestPurchaseLine = materialIn
    .filter((entry) => !firmId || String(entry.firmId || "").trim() === firmId)
    .flatMap((entry) =>
      entry.lines
        .filter((line) => line.lineType !== "Service" && line.itemId === materialId)
        .map((line) => ({
          line,
          time: new Date(entry.timestamp || entry.date || 0).getTime() || 0,
        }))
    )
    .sort((a, b) => b.time - a.time)[0]?.line;
  const lastPurchaseRate = latestPurchaseLine ? round2(getMaterialInLineRate(latestPurchaseLine)) : 0;
  const effectiveOpeningRate = options?.useLatestRateAsOpeningRate && lastPurchaseRate > 0 ? lastPurchaseRate : openingRate;
  const rate = lastPurchaseRate > 0 ? lastPurchaseRate : openingRate;
  const effectiveRate = options?.useLatestRateAsOpeningRate ? effectiveOpeningRate : rate;
  return {
    lastPurchaseRate,
    openingRate: effectiveOpeningRate,
    rate: effectiveRate,
    amount: calculateMaterialIssueAmount(qty, effectiveRate),
  };
}

function buildSlipNetIssuedWeights(
  issueReelLines: MaterialIssueReelLine[],
  returnReelLines: MaterialReturnReelLine[]
) {
  const weights = new Map<string, number>();
  issueReelLines.forEach((line) => {
    const key = line.packingSlipId;
    weights.set(key, (weights.get(key) || 0) + Number(line.weightKg || 0));
  });
  returnReelLines.forEach((line) => {
    const key = line.packingSlipId;
    weights.set(key, (weights.get(key) || 0) - Number(line.weightKg || 0));
  });
  return weights;
}

function buildReturnedReelKeys(
  returnReelLines: MaterialReturnReelLine[],
  resolveProductionId: (line: Pick<MaterialIssueReelLine, "productionId" | "jobNo">) => string
) {
  const keys = new Set<string>();
  returnReelLines.forEach((line) => {
    if (Number(line.weightKg || 0) <= REEL_BALANCE_TOLERANCE_KG) return;
    reelIdentityKeys(resolveProductionId(line), line).forEach((key) => keys.add(key));
  });
  return keys;
}

export function buildOpeningReelPackingSlips(
  materials: Pick<Material, "id" | "type" | "openingQty">[],
  packingSlips: MaterialInPackingSlip[],
  ourReelNoStartNumber: unknown = 1
) {
  const persistedIds = new Set(packingSlips.map((slip) => slip.id));
  const explicitOpeningMaterialIds = new Set(
    packingSlips
      .filter(isOpeningReelPackingSlip)
      .map((slip) => slip.materialId)
  );
  const firstOpeningReelNo = getNextReelNumber(packingSlips.map((slip) => slip.ourReelNo), ourReelNoStartNumber);

  return materials
    .filter(
      (material) =>
        String(material.type || "").trim().toLowerCase() === "reel" &&
        Number(material.openingQty || 0) > 0 &&
        !persistedIds.has(material.id) &&
        !explicitOpeningMaterialIds.has(material.id)
    )
    .map<MaterialInPackingSlip>((material, index) => ({
      // Opening stock has no MRR packing slip. Use the material UUID as a stable,
      // VARCHAR(36)-safe reel identity so issue/return rows can track its balance.
      id: material.id,
      materialInId: "",
      materialLineId: material.id,
      materialId: material.id,
      supplierReelNo: "OPENING",
      ourReelNo: formatOurReelNo(firstOpeningReelNo + index),
      weightKg: round2(Number(material.openingQty || 0)),
    }));
}
export function getNonReelAvailableQty(
  materialId: string,
  materialIn: MaterialIn[],
  issueLines: MaterialIssueLine[],
  returnLines: MaterialReturnLine[],
  openingQty = 0
) {
  const received = materialIn.reduce(
    (sum, entry) =>
      sum +
      entry.lines
        .filter((line) => line.lineType !== "Service" && line.itemId === materialId)
        .reduce((lineSum, line) => lineSum + Number(line.qty || 0), 0),
    round2(Number(openingQty || 0))
  );
  const issued = issueLines
    .filter((line) => line.materialId === materialId)
    .reduce((sum, line) => sum + Number(line.qty || 0), 0);
  const returned = returnLines
    .filter((line) => line.materialId === materialId)
    .reduce((sum, line) => sum + Number(line.qty || 0), 0);

  return Math.max(0, received - issued + returned);
}

export function getAvailableReelPackingSlips(
  materialId: string,
  packingSlips: MaterialInPackingSlip[],
  issueReelLines: MaterialIssueReelLine[],
  returnReelLines: MaterialReturnReelLine[],
  materials: Pick<Material, "id" | "type" | "active" | "openingQty">[] = [],
  ourReelNoStartNumber: unknown = 1
) {
  const netIssuedBySlip = buildSlipNetIssuedWeights(issueReelLines, returnReelLines);
  const materialById = new Map(materials.map((material) => [material.id, material]));
  const allSlips = [...packingSlips, ...buildOpeningReelPackingSlips(materials, packingSlips, ourReelNoStartNumber)];
  return allSlips.flatMap((slip) => {
    if (slip.materialId !== materialId) return [];
    if (!isActiveReelMaterial(materialById.get(slip.materialId))) return [];
    const baseWeight = Number(slip.weightKg || 0);
    if (baseWeight <= 0) return [];
    const availableWeight = Number((baseWeight - (netIssuedBySlip.get(slip.id) || 0)).toFixed(2));
    if (availableWeight <= 0) return [];
    return [{ ...slip, weightKg: availableWeight }];
  });
}

/** Every available reel of every active reel material, in one pass. */
export function getAllAvailableReelPackingSlips(
  packingSlips: MaterialInPackingSlip[],
  issueReelLines: MaterialIssueReelLine[],
  returnReelLines: MaterialReturnReelLine[],
  materials: Pick<Material, "id" | "type" | "active" | "openingQty">[] = [],
  ourReelNoStartNumber: unknown = 1
) {
  const netIssuedBySlip = buildSlipNetIssuedWeights(issueReelLines, returnReelLines);
  const materialById = new Map(materials.map((material) => [material.id, material]));
  const allSlips = [...packingSlips, ...buildOpeningReelPackingSlips(materials, packingSlips, ourReelNoStartNumber)];
  return allSlips.flatMap((slip) => {
    if (!isActiveReelMaterial(materialById.get(slip.materialId))) return [];
    const baseWeight = Number(slip.weightKg || 0);
    if (baseWeight <= 0) return [];
    const availableWeight = Number((baseWeight - (netIssuedBySlip.get(slip.id) || 0)).toFixed(2));
    if (availableWeight <= 0) return [];
    return [{ ...slip, weightKg: availableWeight }];
  });
}

/**
 * Issue lines still out on a job, one per reel (owner, 12-Dec-2026). A reel can be issued, returned
 * and issued again to the same job: it stays returnable while it has more issues than returns
 * for that job. (Before, any return hid every later issue of the same reel, e.g. job 11584 / reel 11112822.)
 */
function openIssueLinesByReel(
  issueReelLines: MaterialIssueReelLine[],
  returnReelLines: MaterialReturnReelLine[],
  resolveProductionId: (line: Pick<MaterialIssueReelLine, "productionId" | "jobNo">) => string,
  include: (line: MaterialIssueReelLine, productionId: string) => boolean = () => true
) {
  const returnCount = new Map<string, number>();
  returnReelLines.forEach((line) => {
    if (Number(line.weightKg || 0) <= REEL_BALANCE_TOLERANCE_KG) return;
    reelIdentityKeys(resolveProductionId(line), line).forEach((key) => returnCount.set(key, (returnCount.get(key) || 0) + 1));
  });
  const issuesByReel = new Map<string, { identities: string[]; lines: MaterialIssueReelLine[] }>();
  issueReelLines.forEach((line) => {
    const productionId = resolveProductionId(line);
    if (!include(line, productionId)) return;
    const key = reelBalanceKey(productionId, line);
    if (!key) return;
    const entry = issuesByReel.get(key) || { identities: reelIdentityKeys(productionId, line), lines: [] };
    entry.lines.push({ ...line, productionId });
    issuesByReel.set(key, entry);
  });
  const open: MaterialIssueReelLine[] = [];
  issuesByReel.forEach(({ identities, lines }) => {
    const returned = Math.max(0, ...identities.map((identity) => returnCount.get(identity) || 0));
    if (lines.length <= returned) return;
    const sorted = lines.map((line, index) => ({ line, index }))
      .sort((a, b) => String(a.line.updateTimestamp || "").localeCompare(String(b.line.updateTimestamp || "")) || a.index - b.index);
    open.push(sorted[sorted.length - 1].line);
  });
  return open;
}

export function getReturnableReelLinesForJob(
  materialId: string,
  productionId: string,
  issueReelLines: MaterialIssueReelLine[],
  returnReelLines: MaterialReturnReelLine[]
) {
  const latestIssueLineBySlip = openIssueLinesByReel(
    issueReelLines,
    returnReelLines,
    (line) => String(line.productionId || "").trim(),
    (line) => line.materialId === materialId && line.productionId === productionId
  );

  return latestIssueLineBySlip.flatMap((line) => {
    const issuedWeight = round2(Number(line.weightKg || 0));
    if (issuedWeight <= REEL_BALANCE_TOLERANCE_KG) return [];
    return [{ ...line, weightKg: issuedWeight }];
  });
}

export function getAllReturnableReelLines(
  issueReelLines: MaterialIssueReelLine[],
  returnReelLines: MaterialReturnReelLine[],
  productions: Pick<Production, "id" | "transactionNo" | "jobCardNo">[] = []
) {
  const resolveProductionId = buildProductionResolver(productions);
  const latestIssueLineByJobAndSlip = openIssueLinesByReel(issueReelLines, returnReelLines, resolveProductionId);

  return latestIssueLineByJobAndSlip.flatMap((line) => {
    const issuedWeight = round2(Number(line.weightKg || 0));
    return issuedWeight > REEL_BALANCE_TOLERANCE_KG ? [{ ...line, weightKg: issuedWeight }] : [];
  });
}

/**
 * Reel lines for the Pending Material Return list, decided per job (same as AppSheet):
 * a job is pending only while it has issued reels and no return at all has been
 * entered against it. Once any reel is returned for the job, the job leaves the
 * list even if other reels on it were never returned (they were used up).
 * The Reel Return form and journal completion still work per reel.
 */
export function getPendingReturnJobReelLines(
  issueReelLines: MaterialIssueReelLine[],
  returnReelLines: MaterialReturnReelLine[],
  productions: Pick<Production, "id" | "transactionNo" | "jobCardNo">[] = []
) {
  const resolveProductionId = buildProductionResolver(productions);
  const jobsWithReturn = new Set<string>();
  returnReelLines.forEach((line) => {
    if (Number(line.weightKg || 0) <= REEL_BALANCE_TOLERANCE_KG) return;
    const productionId = resolveProductionId(line);
    if (productionId) jobsWithReturn.add(productionId);
  });
  return getAllReturnableReelLines(issueReelLines, returnReelLines, productions)
    .filter((line) => !jobsWithReturn.has(line.productionId));
}

/**
 * Qty of a store material (non-reel) loaded out on active loading slips, e.g. on a Direct Loading
 * Slip (owner, 5-Dec-2026). Cancelled slips do not count, so cancelling a slip puts the qty back.
 * Optional firm and date range; a slip id can be left out (the slip being saved).
 */
export function getMaterialLoadedQtyByMaterial(
  slips: Array<{ id?: string; firmId?: string; date?: string; status?: string; lines?: Array<{ itemId?: string; itemSource?: string; loadedQty?: number | string }> }>,
  options: { firmId?: string; fromDate?: string; toDate?: string; excludeSlipId?: string } = {},
) {
  const map = new Map<string, Map<string, number>>();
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
      const byFirm = map.get(materialId) || new Map<string, number>();
      byFirm.set(firmId, (byFirm.get(firmId) || 0) + qty);
      map.set(materialId, byFirm);
    });
  });
  return map;
}
