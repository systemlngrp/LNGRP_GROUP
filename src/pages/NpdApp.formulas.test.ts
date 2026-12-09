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

import { partFields } from "./NpdApp";
test("PHP / Plate formulas with the owner's fixes", () => {
  const fields = partFields({ kind: "PHP", npdItems: [], rows: [], categories: ["PHP"] });
  const row = computeNpdRow(fields, { fluteType: "B+C", l1: 150, l1Bf: 20, f1: 120, f1Bf: 16, l2: 120, l2Bf: 16, f2: 120, f2Bf: 16, l3: 150, l3Bf: 20, length: 300, height: 100, holesOrientationL: 4, holesOrientationW: 3 });
  assert.equal(row.noOfPly, 5);
  assert.equal(row.boardGsmReq, Math.round((150 + 120 * 1.33 + 120 + 120 * 1.33 + 150) * 100) / 100);
  assert.equal(row.brustingStrengthReq, Math.round((3 + 0.96 + 1.92 + 0.96 + 3) * 100) / 100);
  assert.equal(row.noOfLengthPlates, 2);
  assert.equal(row.noOfUpsForRapc, Math.min(5, Math.floor(2084 / (300 + 100 + 1.33 + 3))));
  assert.equal(row.rapc, row.noOfUpsForRapc * 100 + 16);
  assert.equal(row.cutterLocation, (row.rapc - 16) / 2);
});
