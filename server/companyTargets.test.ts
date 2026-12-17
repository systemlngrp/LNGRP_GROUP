import assert from "node:assert/strict";
import test from "node:test";
import { addMonths, automatedTarget, DEFAULT_SETTINGS, finalTarget, nameKey, parseTargetSettings, periodMonths, workingDays } from "./companyTargets.js";

const last = (months: number) => ({ mode: "last" as const, months, from: "", to: "" });

test("months move across years", () => {
  assert.equal(addMonths("2026-12", 1), "2027-01");
  assert.equal(addMonths("2026-01", -1), "2025-12");
});

test("the running month and months before the first data are not averaged", () => {
  assert.deepEqual(periodMonths(last(3), "2026-12", "2026-12", "2026-04").months, ["2026-09", "2026-10", "2026-11"]);
  const long = periodMonths(last(12), "2026-12", "2026-12", "2026-04");
  assert.equal(long.months.length, 8);
  assert.equal(long.asked, 12);
  // January's target, seen in December: December is not finished, so it is left out.
  assert.equal(periodMonths(last(1), "2027-01", "2026-12", "2026-04").months[0], "2026-11");
  assert.deepEqual(periodMonths({ mode: "fixed", months: 0, from: "2026-05", to: "2026-06" }, "2026-12", "2026-12", "2026-04").months, ["2026-05", "2026-06"]);
  assert.deepEqual(periodMonths(last(3), "2026-12", "2026-12", "").months, []);
});

test("automated target: zero months, increase, round off, no negative", () => {
  const sales = new Map([["2026-09", 90000], ["2026-11", 60000]]);
  const months = ["2026-09", "2026-10", "2026-11"];
  assert.equal(automatedTarget(sales, months, DEFAULT_SETTINGS), 50000);
  assert.equal(automatedTarget(sales, months, { ...DEFAULT_SETTINGS, zeroMonths: "skip" }), 75000);
  assert.equal(automatedTarget(sales, months, { ...DEFAULT_SETTINGS, increase: 10 }), 55000);
  assert.equal(automatedTarget(sales, months, { ...DEFAULT_SETTINGS, increase: 5, roundTo: 5000 }), 55000);
  assert.equal(automatedTarget(new Map([["2026-09", -500]]), months, DEFAULT_SETTINGS), 0);
});

test("a typed target wins, also a typed zero", () => {
  assert.equal(finalTarget(null, 700, DEFAULT_SETTINGS), 700);
  assert.equal(finalTarget(0, 700, DEFAULT_SETTINGS), 0);
  assert.equal(finalTarget(null, 700, { ...DEFAULT_SETTINGS, whenEmpty: "zero" }), 0);
});

test("working days leave out Sundays", () => {
  assert.deepEqual(workingDays("2026-12", "2026-12-17"), { total: 27, passed: 14, left: 13 });
  assert.equal(workingDays("2026-11", "2026-12-17").left, 0);
});

test("settings are checked and names compared without signs", () => {
  assert.throws(() => parseTargetSettings({ ...DEFAULT_SETTINGS, avg: last(0) }));
  assert.throws(() => parseTargetSettings({ ...DEFAULT_SETTINGS, auto: { mode: "fixed", from: "2026-08", to: "2026-05" } }));
  assert.deepEqual(parseTargetSettings(DEFAULT_SETTINGS), DEFAULT_SETTINGS);
  assert.equal(nameKey("ITC Limited, Foods Division"), nameKey("ITC LIMITED FOODS DIVISION"));
});
