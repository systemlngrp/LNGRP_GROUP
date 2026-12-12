import test from "node:test";
import assert from "node:assert/strict";
import { buildQcPendingJobs } from "./qcPendingJobs";

const processing = [
  { productionId: "j1", jobNo: "J-1", machineName: "Corrugation Liner", qty: 100, date: "2026-11-20 10:00" },
  { productionId: "j1", jobNo: "J-1", machineName: "Printing", qty: 100, date: "2026-11-21 10:00" },
  { productionId: "j2", jobNo: "J-2", machineName: "Corrugation Liner", qty: 50, date: "2026-11-22 09:00" },
  { productionId: "j3", jobNo: "J-3", machineName: "Corrugation Liner", qty: 50, date: "2026-11-10 09:00" }, // before 16-Nov
  { productionId: "j4", jobNo: "J-4", machineName: "Corrugation Liner", qty: 70, date: "2026-11-25 09:00" },
  { productionId: "j5", jobNo: "J-5", machineName: "Corrugation Liner", qty: 70, date: "2026-11-25 09:00" }, // PHP job: left out
  { productionId: "php9", jobNo: "P-9", machineName: "Corrugation Liner", qty: 70, date: "2026-11-25 09:00" }, // not a box job card
];
const jobs = [{ id: "j1", color1: "Red" }, { id: "j2", color1: "" }, { id: "j3" }, { id: "j4", color1: "Blue" }, { id: "j5", itemSource: "PHP" }];
const base = { processing, jobs, pdis: [] as any[] };

test("pending boardline / printing QC", () => {
  const b = buildQcPendingJobs("boardline", { ...base, boardlineChecks: [{ jobNo: "J-1", timestamp: "2026-11-20" }], printingChecks: [] });
  assert.deepEqual(b.map((r) => r.jobNo), ["J-2", "J-4"]);
  const p = buildQcPendingJobs("printing", { ...base, boardlineChecks: [], printingChecks: [] });
  assert.deepEqual(p.map((r) => r.jobNo), ["J-1"]);
});

test("pending PDI needs production + QC done; plain job needs boardline only", () => {
  const input = { ...base, boardlineChecks: [{ jobNo: "J-1" }, { jobNo: "J-2" }, { jobNo: "J-4" }], printingChecks: [{ jobNo: "J-1" }] };
  assert.deepEqual(buildQcPendingJobs("pdi", input).map((r) => r.jobNo), ["J-1", "J-2"]); // J-4 printed but no Printing yet
  assert.deepEqual(buildQcPendingJobs("pdi", { ...input, pdis: [{ jobNo: "J-1" }] }).map((r) => r.jobNo), ["J-2"]);
});
