import test from "node:test";
import assert from "node:assert/strict";
import { compileForFields } from "./npdExpr";
const F = [{ key: "boxType", label: "BOX TYPE" }, { key: "ply", label: "Ply" }, { key: "breadthOd", label: "Breadth (OD)" }];
test("AppSheet-style formula", () => {
  const f = compileForFields('IFS([BOX TYPE] = "DIE CUT", 0, [Ply] = 5, [Breadth (OD)] / 2 + 1, [Ply] = 3, [Breadth (OD)] / 2, TRUE, "")', F);
  assert.equal(f({ boxType: "RSC", ply: 5, breadthOd: 345 }), 173.5);
  assert.equal(f({ boxType: "DIE CUT", ply: 5, breadthOd: 345 }), 0);
  const up = compileForFields('IFS([BOX TYPe] = "DIE CUT", 0, [Ply] = 5, CEILING([Breadth (OD)] / 2 + 1), [Ply] = 3, CEILING([Breadth (OD)] / 2), TRUE, "")', F);
  assert.equal(up({ boxType: "RSC", ply: 5, breadthOd: 345 }), 174);
  assert.equal(up({ boxType: "RSC", ply: 3, breadthOd: 301 }), 151);
  assert.equal(up({ boxType: "RSC", ply: 3, breadthOd: 250 }), 125);
  assert.equal(compileForFields('IN([BOX TYPE], {"RSC", "DIE CUT"})', F)({ boxType: "rsc" }), true);
  assert.equal(compileForFields("FLOOR(2230 / [ply])", F)({ ply: 372 }), 5);
  assert.throws(() => compileForFields("[Nope] + 1", F), /Unknown field/);
  assert.throws(() => compileForFields("IF([Ply] = 3, 1", F));
});

import { applyFormulaOverrides, parseNpdParams } from "./npdParams";
test("Admin override replaces a field formula", () => {
  const p = parseNpdParams({ params: { formulas: { "NPD.flapSize": { formula: "[Breadth (OD)] / 2" } } } });
  assert.equal(p.formulas?.["NPD.flapSize"].formula, "[Breadth (OD)] / 2");
});
