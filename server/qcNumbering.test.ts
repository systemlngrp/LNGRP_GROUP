import { test } from "node:test";
import assert from "node:assert/strict";
import { assignQcNumbers, duplicateFileIndex } from "./qcNumbering";

const rows = [
  { npdId: "a", erpNo: "1", fileNo: "B5", indexNo: "17", zoneNo: "Z1", sampleNo: "4", updateTimestamp: "2026-12-01" },
  { npdId: "b", erpNo: "2", fileNo: "B5", indexNo: "18", zoneNo: "Z1", sampleNo: "5", updateTimestamp: "2026-12-02" },
  { npdId: "b", erpNo: "2", fileNo: "B5", indexNo: "9", updateTimestamp: "2026-11-01" }, // older record of b, ignored
];
test("blank index gets last + 1 in that file", () => {
  assert.equal(assignQcNumbers(rows, { npdId: "c" }, { fileNo: "B5", indexNo: "", zoneNo: "", sampleNo: "" }).numbers.indexNo, "19");
});
test("a taken index moves to the next free one with a note", () => {
  const r = assignQcNumbers(rows, { npdId: "c" }, { fileNo: "b5", indexNo: "18", zoneNo: "Z1", sampleNo: "5" });
  assert.equal(r.numbers.indexNo, "19"); assert.equal(r.numbers.sampleNo, "6"); assert.equal(r.notes.length, 2);
});
test("editing an item keeps its own number", () => {
  const r = assignQcNumbers(rows, { npdId: "b", erpNo: "2" }, { fileNo: "B5", indexNo: "18", zoneNo: "Z1", sampleNo: "5" });
  assert.equal(r.numbers.indexNo, "18"); assert.equal(r.notes.length, 0);
});
test("an old index of another item is free again", () => {
  assert.equal(assignQcNumbers(rows, { npdId: "c" }, { fileNo: "B5", indexNo: "9", zoneNo: "", sampleNo: "" }).numbers.indexNo, "9");
});
test("duplicate report lists items sharing File + Index", () => {
  const d = duplicateFileIndex([...rows, { npdId: "c", erpNo: "3", fileNo: "B5", indexNo: "17", updateTimestamp: "2026-12-03" }]);
  assert.equal(d.length, 1); assert.equal(d[0].items.length, 2);
});
