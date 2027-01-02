import { test } from "node:test";
import assert from "node:assert/strict";
import { indexFor, nextIndex, sampleFor } from "./npdQcDetails";
const recs = [
  { npdId: "a", erpNo: "1", fileNo: "B5", indexNo: "17", zoneNo: "Z1", sampleNo: "4", updateTimestamp: "2026-12-01" },
  { npdId: "b", erpNo: "2", fileNo: "B5", indexNo: "18", zoneNo: "Z1", sampleNo: "5", updateTimestamp: "2026-12-02" },
];
test("new item gets last + 1", () => { assert.equal(indexFor(recs, { qcFileNo: "B5" }), "19"); assert.equal(sampleFor(recs, { qcZoneNo: "Z1" }), "6"); });
test("existing item keeps its number while file unchanged", () => { assert.equal(indexFor(recs, { id: "b", erp: "2", qcFileNo: "B5" }), "18"); });
test("existing item moving file gets next in new file", () => { assert.equal(indexFor(recs, { id: "b", erp: "2", qcFileNo: "C1" }), "1"); });
test("own number not counted", () => { assert.equal(nextIndex(recs, "B5", "b", "2"), "18"); });
