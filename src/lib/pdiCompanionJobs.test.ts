import { test } from "node:test";
import assert from "node:assert/strict";
import { pdiCompanionJobs } from "./pdiCompanionJobs";

test("offers other open jobs of the same ERP whose PDI has not passed", () => {
  const jobs = [
    { id: "a", erpCode: "9001" },
    { id: "b", erpCode: "9001" },                      // no PDI yet
    { id: "c", masterErp: "9001" },                    // PDI failed
    { id: "d", erpCode: "9001" },                      // PDI passed
    { id: "e", erpCode: "9002" },                      // other ERP
    { id: "f", erpCode: "9001", status: "Cancelled" },
    { id: "g", erpCode: "9001", closeBy: "Yes" },
  ];
  const status: Record<string, string> = { b: "NONE", c: "FAIL", d: "PASS", e: "NONE", f: "NONE", g: "NONE" };
  assert.deepEqual(pdiCompanionJobs(jobs[0], jobs, (id) => status[id]).map((job) => job.id), ["b", "c"]);
  assert.deepEqual(pdiCompanionJobs(undefined, jobs, (id) => status[id]), []);
});
