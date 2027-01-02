import { test } from "node:test";
import assert from "node:assert/strict";
import { supplyFromGst } from "./gstSupply";
test("Assam 18 → intra", () => { assert.equal(supplyFromGst("18AABCL1234F1Z5"), "INTRA_STATE"); });
test("other state → inter", () => { assert.equal(supplyFromGst("10AABCA1234F1Z5"), "INTER_STATE"); assert.equal(supplyFromGst("19aabca1234f1z5"), "INTER_STATE"); });
test("spaces handled", () => { assert.equal(supplyFromGst(" 18 AABCL1234F1Z5 "), "INTRA_STATE"); });
test("blank or invalid → no change", () => { assert.equal(supplyFromGst(""), ""); assert.equal(supplyFromGst("URP"), ""); assert.equal(supplyFromGst("18ABC"), ""); });
