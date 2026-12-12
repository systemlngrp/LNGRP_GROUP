import test from "node:test";
import assert from "node:assert/strict";
import { getAllReturnableReelLines, getReturnableReelLinesForJob } from "./materialMovement";

const issue = (id: string, ts: string, kg = 500) => ({ id, materialIssueId: "i" + id, materialIssueLineId: "l" + id, materialId: "m1", packingSlipId: "slip1", ourReelNo: "11112822", weightKg: kg, productionId: "job11584", jobNo: "11584", updateTimestamp: ts });
const ret = (id: string, ts: string, kg = 500) => ({ id, materialReturnId: "r" + id, materialReturnLineId: "rl" + id, materialId: "m1", packingSlipId: "slip1", ourReelNo: "11112822", weightKg: kg, productionId: "job11584", jobNo: "11584", updateTimestamp: ts });
const jobs = [{ id: "job11584", transactionNo: "11584", jobCardNo: "" }];

test("issue -> return: not returnable", () => {
  assert.equal(getAllReturnableReelLines([issue("1", "2026-12-11 10:00")], [ret("1", "2026-12-11 11:00")], jobs).length, 0);
});
test("issue -> return -> issue again: returnable (job 11584 / reel 11112822)", () => {
  const issues = [issue("1", "2026-12-11 10:00"), issue("2", "2026-12-11 12:00", 480)];
  const rows = getAllReturnableReelLines(issues, [ret("1", "2026-12-11 11:00")], jobs);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "2");
  assert.equal(getReturnableReelLinesForJob("m1", "job11584", issues, [ret("1", "2026-12-11 11:00")]).length, 1);
});
test("issue -> return -> issue -> return: not returnable", () => {
  const issues = [issue("1", "a"), issue("2", "c")];
  assert.equal(getAllReturnableReelLines(issues, [ret("1", "b"), ret("2", "d")], jobs).length, 0);
});
