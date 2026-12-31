import { test } from "node:test";
import assert from "node:assert/strict";
import { coaColoursText } from "./coa";
import { getProductionMatchingFields } from "./productionMatching";

// Printing Colour 3 (31-Dec-2026): existing 1- and 2-colour specifications must not change.

test("COA colours: existing 2-colour item stays the same", () => {
  assert.equal(coaColoursText(["Red", "Black", undefined]), "RED AND BLACK");
});

test("COA colours: 3-colour item lists all three", () => {
  assert.equal(coaColoursText(["Red", "Black", "Blue"]), "RED, BLACK AND BLUE");
});

test("Job printing colour: 2-colour NPD item unchanged when Colour 3 is blank", () => {
  const out = getProductionMatchingFields({}, { raw: { printingColour1: "RED", printingColour2: "BLACK", printingColour3: "" } });
  assert.equal(out.printingColor, "RED / BLACK");
});

test("Job printing colour: 3-colour NPD item joins all three", () => {
  const out = getProductionMatchingFields({}, { raw: { printingColour1: "RED", printingColour2: "BLACK", printingColour3: "BLUE" } });
  assert.equal(out.printingColor, "RED / BLACK / BLUE");
});

test("Job printing colour: a job's saved colour is kept as it is", () => {
  const out = getProductionMatchingFields({ printingColor: "RED / BLACK" } as any, { raw: { printingColour1: "RED", printingColour2: "BLACK", printingColour3: "BLUE" } });
  assert.equal(out.printingColor, "RED / BLACK");
});
