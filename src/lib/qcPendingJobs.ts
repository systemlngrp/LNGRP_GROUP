// Pending Boardline QC / Pending Printing QC / Pending PDI (owner, 11-Dec-2026).
// Jobs from 16-Nov-2026. A QC check saved on any day counts for the job.
// Pending PDI: production entered on Corrugation Liner (and on Printing when the job is printed)
// AND those QC checks saved, and no PDI saved for the job yet.
import { normalizeMachineName } from "./productionMachineNames";

export const QC_PENDING_FROM = "2026-11-16";
export type QcPendingStage = "boardline" | "printing" | "pdi";

export type QcPendingJob = {
  productionId: string;
  jobNo: string;
  firstDate: string;
  lastDate: string;
  qty: number;
  boardlineQcAt?: string;
  printingQcAt?: string;
  qcPerson?: string;
  partyName?: string;
  itemName?: string;
  erp?: string;
};

type Processing = { productionId?: unknown; jobNo?: unknown; machineName?: unknown; qty?: unknown; date?: unknown };
type Check = { jobNo?: unknown; timestamp?: unknown; qcPerson?: unknown; partyName?: unknown; itemName?: unknown; erp?: unknown };
type Pdi = { productionId?: unknown; jobNo?: unknown };
type Job = { id?: unknown; itemId?: unknown; itemSource?: unknown; npdId?: unknown; transactionNo?: unknown; jobCardNo?: unknown; status?: unknown; color1?: unknown; color2?: unknown; printingColor?: unknown; companyName?: unknown; erpCode?: unknown; masterErp?: unknown };

const s = (v: unknown) => String(v ?? "").trim();
const key = (v: unknown) => s(v).toLowerCase();
const isBoxJob = (job: Job) => {
  const source = key(job.itemSource);
  if (source && source !== "fg") return false;
  const erp = s(job.erpCode) || s(job.masterErp);
  return !/^7[78]/.test(erp);
};

export function buildQcPendingJobs(stage: QcPendingStage, input: {
  processing: Processing[];
  boardlineChecks: Check[];
  printingChecks: Check[];
  pdis: Pdi[];
  jobs: Job[];
  from?: string;
}): QcPendingJob[] {
  const from = input.from || QC_PENDING_FROM;
  const jobById = new Map(input.jobs.map((job) => [s(job.id), job]));
  type Acc = { productionId: string; jobNo: string; dates: string[]; qty: number; board: boolean; print: boolean };
  const acc = new Map<string, Acc>();
  for (const row of input.processing) {
    const date = s(row.date).slice(0, 10);
    if (!date || date < from || !(Number(row.qty) > 0)) continue;
    const machine = normalizeMachineName(s(row.machineName)).trim().toLowerCase();
    const board = machine === "corrugation liner";
    const print = machine === "printing";
    if (!board && !print) continue;
    const job = jobById.get(s(row.productionId));
    // Box (FG) job cards only (owner, 12-Dec-2026): PHP / Plate jobs are not in the productions list.
    if (!job || key(job.status) === "cancelled" || !isBoxJob(job)) continue;
    const jobNo = s(row.jobNo) || s(job?.transactionNo) || s(job?.jobCardNo);
    const id = s(row.productionId) || jobNo;
    if (!id) continue;
    const a = acc.get(id) || { productionId: s(row.productionId), jobNo, dates: [], qty: 0, board: false, print: false };
    if ((stage === "boardline" && board) || (stage === "printing" && print) || stage === "pdi") { a.dates.push(s(row.date)); a.qty += Number(row.qty) || 0; }
    a.board ||= board;
    a.print ||= print;
    acc.set(id, a);
  }
  const firstCheck = (checks: Check[]) => {
    const map = new Map<string, Check>();
    for (const check of checks) {
      const k = key(check.jobNo);
      if (!k) continue;
      const cur = map.get(k);
      if (!cur || s(check.timestamp) > s(cur.timestamp)) map.set(k, check);
    }
    return map;
  };
  const boardBy = firstCheck(input.boardlineChecks);
  const printBy = firstCheck(input.printingChecks);
  const pdiIds = new Set(input.pdis.map((p) => key(p.productionId)).filter(Boolean));
  const pdiJobs = new Set(input.pdis.map((p) => key(p.jobNo)).filter(Boolean));

  const out: QcPendingJob[] = [];
  for (const a of acc.values()) {
    const job = jobById.get(a.productionId);
    const nos = [a.jobNo, s(job?.transactionNo), s(job?.jobCardNo)].map(key).filter(Boolean);
    const find = (map: Map<string, Check>) => nos.map((n) => map.get(n)).find(Boolean);
    const b = find(boardBy);
    const p = find(printBy);
    const printed = a.print || [job?.color1, job?.color2, job?.printingColor].some((c) => s(c) && !/^(nil|none|plain|-|na|n\/a)$/i.test(s(c)));
    let pending = false;
    if (stage === "boardline") pending = a.board && !b;
    else if (stage === "printing") pending = a.print && !p;
    else {
      const hasPdi = pdiIds.has(key(a.productionId)) || nos.some((n) => pdiJobs.has(n));
      pending = !hasPdi && a.board && !!b && (!printed || (a.print && !!p));
    }
    if (!pending || !a.dates.length) continue;
    const dates = [...a.dates].sort();
    const src = b || p;
    out.push({
      productionId: a.productionId,
      jobNo: a.jobNo,
      firstDate: dates[0],
      lastDate: dates[dates.length - 1],
      qty: a.qty,
      boardlineQcAt: b ? s(b.timestamp) : undefined,
      printingQcAt: p ? s(p.timestamp) : undefined,
      qcPerson: [s(b?.qcPerson), s(p?.qcPerson)].filter(Boolean).filter((v, i, l) => l.indexOf(v) === i).join(", ") || undefined,
      partyName: s(src?.partyName) || s(job?.companyName) || undefined,
      itemName: s(src?.itemName) || undefined,
      erp: s(src?.erp) || s(job?.erpCode) || s(job?.masterErp) || undefined,
    });
  }
  return out.sort((x, y) => x.firstDate.localeCompare(y.firstDate));
}
