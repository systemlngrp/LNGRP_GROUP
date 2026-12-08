import test from "node:test";
import assert from "node:assert/strict";
import { buildScheduleConsumptionByScheduleId } from "./productionScheduleQty";
const P: any[] = [
  { id: "j1", scheduleId: "s1", qty: 1000, prodFromFFG: 900, status: "Pending PH" },
  { id: "j2", scheduleId: "s2", qty: 500, status: "Pending PH" },
];
const DP: any[] = [{ id: "d1", scheduleId: "s1" }, { id: "d3", scheduleId: "s3" }, { id: "d2", scheduleId: "s2" }];
const LS: any[] = [
  { status: "Active", lines: [{ dispatchPlanId: "d1", loadedQty: 1200, allocations: [{ sourceType: "job", jobId: "j1", qty: 900 }, { sourceType: "opening_stock", qty: 300 }] }] },
  { status: "Active", lines: [{ dispatchPlanId: "d3", loadedQty: 400, allocations: [{ sourceType: "opening_stock", qty: 400 }] }] },
  { status: "Cancelled", lines: [{ dispatchPlanId: "d2", loadedQty: 999, allocations: [{ sourceType: "opening_stock", qty: 999 }] }] },
];
test("without supply unchanged", () => {
  const m = buildScheduleConsumptionByScheduleId(P, [], []);
  assert.equal(m.get("s1")!.effectiveConsumedQty, 900);
  assert.equal(m.get("s3"), undefined);
});
test("own job + stock", () => {
  const m = buildScheduleConsumptionByScheduleId(P, [], [], { dispatchPlans: DP, loadingSlips: LS });
  assert.equal(m.get("s1")!.effectiveConsumedQty, 1200); // 900 own + 300 stock
  assert.equal(m.get("s3")!.effectiveConsumedQty, 400);  // stock only, no job
  assert.equal(m.get("s2")!.effectiveConsumedQty, 500);  // cancelled slip ignored
});
test("plate/PHP corrugation job is secondary for FG orders", () => {
  const jobs: any[] = [
    { id: "main", scheduleId: "s1", qty: 1000, status: "Pending PH" },
    { id: "plate-fg", scheduleId: "s2", qty: 7000, prodFromFFG: 7000, plateScheduledJobId: "pl1", status: "Pending PH" },
  ];
  const fg = buildScheduleConsumptionByScheduleId(jobs, [], [], undefined, new Map([["s1", "FG"], ["s2", "FG"]]));
  assert.equal(fg.get("s1")!.effectiveConsumedQty, 1000);
  assert.equal(fg.get("s2"), undefined);
  const plateOrder = buildScheduleConsumptionByScheduleId(jobs, [], [], undefined, new Map([["s2", "PLATE"]]));
  assert.equal(plateOrder.get("s2")!.effectiveConsumedQty, 7000);
});
