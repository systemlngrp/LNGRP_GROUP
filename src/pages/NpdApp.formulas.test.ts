import test from "node:test";
import assert from "node:assert/strict";
import { computeNpdRow } from "../components/NpdAppForm";
import { npdFields } from "./NpdApp";

test("NPD APP formulas follow AppSheet (with the owner's fixes)", () => {
  const fields = npdFields({ companies: [], npdItems: [], colours: [] });
  const row = computeNpdRow(fields, { erp: "1", boxType: "RSC", fluteType: "B+C", lengthId: 400, breadthId: 300, heightId: 200, noOfParts: 1, psL1: 150, psL1Bf: 20, psF1: 120, psF1Bf: 16, psL2: 120, psL2Bf: 16, psF2: 120, psF2Bf: 16, psL3: 150, psL3Bf: 20 });
  assert.equal(row.ply, 5);
  assert.equal(row.lengthOd, 405);
  assert.equal(row.flapSize, 305 / 2 + 1); // 153.5 kept (owner, 11-Dec-2026)
  assert.equal(row.takeUpFactor, 1.33);
  assert.equal(row.cuttingSize, (405 + 305) * 2 + 40);
  assert.equal(row.calculatedBGsm, Math.round(150 + 120 * 1.33 + 120 + 120 * 1.33 + 150));
  assert.equal(row.ups, Math.floor(2230 / (2 * (305 / 2 + 1) + 16 + 205)));
  assert.equal(row.reelSize, (2 * row.flapSize + row.heightOd) * row.ups + 16);
  // UPS is editable (AppSheet initial value): a typed UPS wins and Reel Size follows it.
  const typed = computeNpdRow(fields, { ...row, ups: "3", __typed: ["ups"] });
  assert.equal(typed.ups, "3");
  assert.equal(typed.reelSize, (2 * row.flapSize + row.heightOd) * 3 + 16);
  const cleared = computeNpdRow(fields, { ...row, ups: "", __typed: ["ups"] });
  assert.equal(cleared.ups, row.ups);
  const die = computeNpdRow(fields, { erp: "1", boxType: "DIE CUT", fluteType: "B", lengthId: 525, breadthId: 420, noOfParts: 1 });
  assert.equal(die.rapcForSingleBox, "");
  assert.equal(die.ups, "");
  assert.equal(die.cuttingWithTrimming, "");
  assert.equal(die.reelSize, "");
  assert.equal(die.rapc, (528 + 423) * 2 + 40);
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

test("H Plate Ups / RAPC use Breadth (owner, 10-Dec-2026)", () => {
  const fields = partFields({ kind: "PLATE", npdItems: [], rows: [], categories: ["H PLATE", "V PLATE"] });
  const h = computeNpdRow(fields, { category: "H PLATE", fluteType: "B", length: 225, breadth: 134, l1: 120, f1: 120, l2: 120 });
  assert.equal(h.noOfUpsForRapc, Math.min(5, Math.floor(2084 / (225 + 134 + 1.35 + 1))));
  assert.equal(h.rapc, h.noOfUpsForRapc * 134 + 16);
  const v = computeNpdRow(fields, { category: "V PLATE", fluteType: "B", length: 375, height: 285, l1: 100, f1: 100, l2: 100 });
  assert.equal(v.rapc, v.noOfUpsForRapc * 285 + 16);
});

test("Option A: a saved item keeps its saved (old-rule) values until something is changed", () => {
  const fields = npdFields({ companies: [], npdItems: [], colours: [] } as any);
  const saved = { erp: "94960062", boxType: "RSC", fluteType: "B+C", lengthId: 405, breadthId: 385, heightId: 200, noOfParts: 1, psL1: 150, psF1: 150, psL2: 150, psF2: 150, psL3: 150, cuttingWithTrimming: 1640, calculatedBGsm: 864 };
  const kept = computeNpdRow(fields, { ...saved, __keepSaved: true });
  assert.equal(kept.cuttingWithTrimming, 1640);
  assert.equal(kept.calculatedBGsm, 864);
  const changed = computeNpdRow(fields, { ...saved, __keepSaved: false });
  assert.equal(changed.cuttingWithTrimming, (405 + 385) * 2 + 50 + 40);
  assert.equal(changed.calculatedBGsm, Math.round(150 * 3 + 150 * 1.33 * 2));
});
