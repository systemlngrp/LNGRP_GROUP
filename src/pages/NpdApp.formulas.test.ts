import test from "node:test";
import assert from "node:assert/strict";
import { computeNpdRow } from "../components/NpdAppForm";
import { npdFields } from "./NpdApp";

test("NPD APP formulas follow AppSheet (with the owner's fixes)", () => {
  const fields = npdFields({ companies: [], npdItems: [], colours: [] });
  const row = computeNpdRow(fields, { erp: "1", boxType: "RSC", fluteType: "B+C", lengthId: 400, breadthId: 300, heightId: 200, noOfParts: 1, psL1: 150, psL1Bf: 20, psF1: 120, psF1Bf: 16, psL2: 120, psL2Bf: 16, psF2: 120, psF2Bf: 16, psL3: 150, psL3Bf: 20 });
  assert.equal(row.ply, 5);
  assert.equal(row.lengthOd, 405);
  assert.equal(row.flapSize, 305 / 2 + 1);
  assert.equal(row.takeUpFactor, 1.33);
  assert.equal(row.cuttingSize, (405 + 305) * 2 + 40);
  assert.equal(row.calculatedBGsm, 150 + 120 * 1.33 + 120 + 120 * 1.33 + 150);
  assert.equal(row.ups, Math.floor(2230 / (2 * (305 / 2 + 1) + 16 + 205)));
  const bb = computeNpdRow(fields, { fluteType: "B+B" });
  assert.equal(bb.ply, 5);
});
