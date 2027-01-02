import { test } from "node:test";
import assert from "node:assert/strict";
import { specialRemarksBg } from "./specRemarksColor";
test("remark filled → sky blue", () => { assert.equal(specialRemarksBg("TOP PAPER RED"), "#87ceeb"); });
test("remark blank or spaces → white", () => { assert.equal(specialRemarksBg(""), "#ffffff"); assert.equal(specialRemarksBg("   "), "#ffffff"); assert.equal(specialRemarksBg(undefined), "#ffffff"); });
