import { test } from "node:test";
import assert from "node:assert/strict";
import { partPly } from "./npdPartPly";
test("2 PLY LINER → 2 even with a flute", () => { assert.equal(partPly({ category: "2 PLY LINER", fluteType: "A" }), 2); assert.equal(partPly({ category: " 2 ply liner " }), 2); });
test("other categories follow the flute", () => { assert.equal(partPly({ category: "V PLATE", fluteType: "C" }), 3); assert.equal(partPly({ category: "PHP", fluteType: "B+C" }), 5); assert.equal(partPly({ category: "V PLATE" }), ""); });
