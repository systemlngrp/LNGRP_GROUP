// Job-wise reel consumption: shared by the page (browser fallback) and the
// server report engine. Same calculation the page used before.
import type { Material, MaterialIn, MaterialInPackingSlip, MaterialIssue, MaterialIssueReelLine, MaterialReturnReelLine, Production } from "../../types";

export type JobwiseReelConsumptionRow = {
  productionId: string;
  jobNo: string;
  reelIssueDate: string;
  jobFfg: number;
  jobRate: number;
  jobValue: number;
  reelIssued: number;
  reelReturned: number;
  reelConsumed: number;
  consumedValue: number;
  gp: number;
  gpPercent: number;
};

export function getReelRateForSlip({
  slip,
  materialInMap,
  materialMap,
}: {
  slip?: MaterialInPackingSlip;
  materialInMap: Map<string, MaterialIn>;
  materialMap: Map<string, Material>;
}) {
  if (!slip) return 0;
  const receipt = materialInMap.get(slip.materialInId);
  const line = receipt?.lines.find((entry) => entry.id === slip.materialLineId);
  const material = materialMap.get(slip.materialId);
  return Number(line?.invoiceRate ?? line?.poRate ?? line?.rate ?? material?.openingRate ?? 0);
}

export type JobwiseReelConsumptionLists = {
  productions: Production[];
  materialIssues: MaterialIssue[];
  materials: Material[];
  materialIn: MaterialIn[];
  packingSlips: MaterialInPackingSlip[];
  issueReelLines: MaterialIssueReelLine[];
  returnReelLines: MaterialReturnReelLine[];
};

/** All jobs with their consumption; search/date/GP filters and sorting stay in the page. */
export function computeJobwiseReelConsumptionRows(lists: JobwiseReelConsumptionLists): JobwiseReelConsumptionRow[] {
  const { productions, materialIssues, materials, materialIn, packingSlips, issueReelLines, returnReelLines } = lists;
  const materialMap = new Map(materials.map((material) => [material.id, material]));
  const materialInMap = new Map(materialIn.map((entry) => [entry.id, entry]));
  const packingSlipMap = new Map(packingSlips.map((slip) => [slip.id, slip]));

  // Reel Issue Date = the first (earliest) Material Issue date in which a reel went to the job.
  const issueDateMap = new Map((materialIssues || []).map((issue) => [issue.id, String(issue.date || "").slice(0, 10)]));
  const reelIssueDateMap = new Map<string, string>();
  issueReelLines.forEach((line) => {
    if (!(Number(line.weightKg || 0) > 0)) return;
    const date = issueDateMap.get(line.materialIssueId);
    if (!date) return;
    const existing = reelIssueDateMap.get(line.productionId);
    if (!existing || date < existing) reelIssueDateMap.set(line.productionId, date);
  });

  const sumByProduction = (lines: Array<MaterialIssueReelLine | MaterialReturnReelLine>) => {
    const totals = new Map<string, { weight: number; value: number }>();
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

  return productions
    // A job shows once it has production (Prod. from FFG) or once a reel is issued to it.
    .filter((production) => {
      if (production.status === "Cancelled" || production.cancelTimestamp) return false;
      if (Number(production.prodFromFFG || 0) > 0) return true;
      return Number(issuedByProduction.get(production.id)?.weight || 0) > 0;
    })
    .map((production) => {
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
      const gpPercent = jobValue > 0 ? Number(((gp / jobValue) * 100).toFixed(2)) : 0;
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
        gpPercent,
      };
    });
}
