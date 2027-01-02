import { test } from "node:test";
import assert from "node:assert/strict";
import { efficiencyMeasures, runMinutes, spanMinutes, totalsFor } from "./machineTime";

const rates = { firewoodRate: 4.8, inkRate: 190, starchRate: 35, makeUpFactor: 0.25 };

test("run minutes = stop − start − hold", () => {
  assert.equal(runMinutes({ startTime: "09:00", stopTime: "21:00", holdMinutes: 60 }), 660);
});
test("night shift past midnight", () => {
  assert.equal(spanMinutes("20:00", "04:00"), 480);
});
test("sheet formulas for one day", () => {
  const m = efficiencyMeasures(totalsFor([{ log: { date: "2027-01-02", startTime: "09:00", stopTime: "19:00", holdMinutes: 0, steamConsumed: 14400, waterOpening: 3059, waterClosing: 3075, endReelProduced: 46 }, auto: { paperKg: 40000, linearMeter: 30000, starchKg: 800, inkQty: 20, firewoodKg: 3600, saleValue: 2000000 } }], rates), rates);
  assert.equal(m.speedMtrMin, 50); // 30000 m ÷ 600 min
  assert.equal(m.steamPerTon, 360); // 14400 ÷ 40 t
  assert.equal(m.makeUpWater, 4000); // 16 × 1000 × 0.25
  assert.equal(m.fuelCostPerTon, 432); // 4.8 × 3600 ÷ 40000 × 1000
  assert.equal(m.steamFuelRatio, 4);
  assert.equal(m.inkPerKg, 0.1); // 20 × 190 ÷ 40000
  assert.equal(m.starchPerKg, 0.7); // 800 × 35 ÷ 40000
  assert.equal(m.productionPerHr, 4000);
  assert.equal(m.wastagePct, 0.09); // 4 ÷ 46
});
test("month ratio is total ÷ total, not a sum of daily ratios", () => {
  const day = (paper: number, meter: number) => ({ log: { date: "d", startTime: "09:00", stopTime: "10:00" }, auto: { paperKg: paper, linearMeter: meter, starchKg: 0, inkQty: 0, firewoodKg: 0, saleValue: 0 } });
  const m = efficiencyMeasures(totalsFor([day(1000, 600), day(1000, 1200)], rates), rates);
  assert.equal(m.speedMtrMin, 15); // 1800 m ÷ 120 min
  assert.equal(m.daysRun, 2);
});
test("no paper or time gives zeros, not errors", () => {
  const m = efficiencyMeasures(totalsFor([{ log: { date: "d" } }], rates), rates);
  assert.equal(m.fuelCostPerTon, 0); assert.equal(m.speedMtrMin, 0); assert.equal(m.wastagePct, 0);
});

import { boilerMinutes, hmToMinutes, toHm, validateMachineTime } from "./machineTime";
test("hold time h:mm converts to minutes and back", () => {
  assert.equal(hmToMinutes("2:35"), 155); assert.equal(toHm(155), "2:35"); assert.ok(Number.isNaN(hmToMinutes("2:75")));
});
test("boiler hours operated past midnight", () => { assert.equal(boilerMinutes({ boilerStart: "23:30", boilerStop: "01:00" }), 90); });
test("validation: whole numbers, water, hold", () => {
  assert.equal(validateMachineTime({ date: "2027-01-02", paperBreak: 1.5 }, ["paperBreak"]), "paperBreak must be a whole number.");
  assert.equal(validateMachineTime({ date: "2027-01-02", waterOpening: 10, waterClosing: 5 }, []), "Water Closing cannot be less than Water Opening.");
  assert.equal(validateMachineTime({ date: "2027-01-02", startTime: "09:00", stopTime: "10:00", holdTime: "2:00" }, []), "Hold Time is more than Start–Stop time.");
  assert.equal(validateMachineTime({ date: "2027-01-02", startTime: "09:00", stopTime: "19:00", holdTime: "2:35", noOfJobs: 20 }, ["noOfJobs"]), "");
});
