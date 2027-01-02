// Owner, 02-Jan-2027: Machine Time + Efficiency Report formulas (same as the "Machine Time" /
// "Efficiency Report" Google Sheet). Month figures are worked out from totals, not by adding daily ratios.

export type MachineTimeLog = {
  date: string;
  noOfJobs?: number | null; startTime?: string | null; stopTime?: string | null; holdMinutes?: number | null;
  paperBreak?: number | null; fluteChange?: number | null; hotPlateCleaning?: number | null; breakdown?: number | null; others?: number | null;
  boilerStart?: string | null; boilerStop?: string | null; waterOpening?: number | null; waterClosing?: number | null;
  blowDown?: number | null; waterDischarge?: number | null; steamConsumed?: number | null;
  endReelProduced?: number | null; endReelConsumed?: number | null; leftOverGlue?: number | null; wastageSaleValue?: number | null;
  remarks?: string | null;
};
export type MachineTimeAuto = { paperKg: number; linearMeter: number; starchKg: number; inkQty: number; firewoodKg: number; saleValue: number };
export type MachineTimeRates = { firewoodRate: number; inkRate: number; starchRate: number; makeUpFactor: number };

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const div = (a: number, b: number) => (b ? a / b : 0);

/** "HH:MM" → minutes after midnight (NaN when blank). */
export function toMinutes(t?: string | null) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || "").trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
}
/** Minutes between two clock times; a stop before the start means the shift ran past midnight. */
export function spanMinutes(start?: string | null, stop?: string | null) {
  const a = toMinutes(start), b = toMinutes(stop);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return b >= a ? b - a : b + 1440 - a;
}
/** Minutes → "h:mm". */
export function toHm(min: number) {
  const m = Math.max(0, Math.round(Number(min) || 0));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}
/** "h:mm" (or plain minutes) → minutes; NaN when not valid. */
export function hmToMinutes(v: unknown) {
  const s = String(v ?? "").trim();
  if (!s) return NaN;
  const m = /^(\d{1,3}):([0-5]\d)$/.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}
export function boilerMinutes(log: Pick<MachineTimeLog, "boilerStart" | "boilerStop">) {
  return spanMinutes(log.boilerStart, log.boilerStop);
}
/** Form checks; returns a message or "". */
export function validateMachineTime(form: Record<string, any>, intKeys: string[]) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(form.date || ""))) return "Select the date.";
  if (form.startTime && !form.stopTime) return "Enter Stop Time.";
  if (form.stopTime && !form.startTime) return "Enter Start Time.";
  if (form.boilerStart && !form.boilerStop) return "Enter Boiler Stop Time.";
  if (form.holdTime && !Number.isFinite(hmToMinutes(form.holdTime))) return "Hold Time must be h:mm (e.g. 2:35).";
  if (form.holdTime && form.startTime && form.stopTime && hmToMinutes(form.holdTime) > spanMinutes(form.startTime, form.stopTime)) return "Hold Time is more than Start–Stop time.";
  for (const k of intKeys) { const v = form[k]; if (v !== "" && v != null && !Number.isInteger(Number(v))) return `${k} must be a whole number.`; }
  if (form.waterOpening !== "" && form.waterOpening != null && form.waterClosing !== "" && form.waterClosing != null && Number(form.waterClosing) < Number(form.waterOpening)) return "Water Closing cannot be less than Water Opening.";
  return "";
}
export function runMinutes(log: Pick<MachineTimeLog, "startTime" | "stopTime" | "holdMinutes">) {
  return Math.max(0, spanMinutes(log.startTime, log.stopTime) - n(log.holdMinutes));
}

export type EfficiencyTotals = {
  days: number; tonnageKg: number; linearMeter: number; runMinutes: number; holdMinutes: number; noOfJobs: number;
  steam: number; makeUpWater: number; firewoodKg: number; starchKg: number; inkQty: number; leftOverGlue: number;
  saleValue: number; wastageSaleValue: number; endReelProduced: number; endReelConsumed: number; stops: number;
};

export function totalsFor(entries: Array<{ log: MachineTimeLog; auto?: MachineTimeAuto }>, rates: MachineTimeRates): EfficiencyTotals {
  const t: EfficiencyTotals = { days: 0, tonnageKg: 0, linearMeter: 0, runMinutes: 0, holdMinutes: 0, noOfJobs: 0, steam: 0, makeUpWater: 0, firewoodKg: 0, starchKg: 0, inkQty: 0, leftOverGlue: 0, saleValue: 0, wastageSaleValue: 0, endReelProduced: 0, endReelConsumed: 0, stops: 0 };
  for (const { log, auto } of entries) {
    t.days += 1;
    t.tonnageKg += n(auto?.paperKg);
    t.linearMeter += n(auto?.linearMeter);
    t.runMinutes += runMinutes(log);
    t.holdMinutes += n(log.holdMinutes);
    t.noOfJobs += n(log.noOfJobs);
    t.steam += n(log.steamConsumed);
    t.makeUpWater += log.waterClosing != null && log.waterOpening != null ? (n(log.waterClosing) - n(log.waterOpening)) * 1000 * n(rates.makeUpFactor) : 0;
    t.firewoodKg += n(auto?.firewoodKg);
    t.starchKg += n(auto?.starchKg);
    t.inkQty += n(auto?.inkQty);
    t.leftOverGlue += n(log.leftOverGlue);
    t.saleValue += n(auto?.saleValue);
    t.wastageSaleValue += n(log.wastageSaleValue);
    t.endReelProduced += n(log.endReelProduced);
    t.endReelConsumed += n(log.endReelConsumed);
    t.stops += n(log.paperBreak) + n(log.fluteChange) + n(log.hotPlateCleaning) + n(log.breakdown) + n(log.others);
  }
  return t;
}

/** The Efficiency Report measures (sheet rows), computed from totals. */
export function efficiencyMeasures(t: EfficiencyTotals, rates: MachineTimeRates) {
  const steamFuel = div(t.steam, t.firewoodKg);
  return {
    totalTonnage: r2(t.tonnageKg),
    speedMtrMin: r2(div(t.linearMeter, t.runMinutes)),
    holdMinutes: r2(t.holdMinutes),
    noOfJobs: r2(t.noOfJobs),
    steamConsumed: r2(t.steam),
    steamPerTon: r2(div(t.steam, t.tonnageKg / 1000)),
    makeUpWater: r2(t.makeUpWater),
    makeUpWaterPct: r2(div(t.makeUpWater, t.steam) * 100),
    firewoodIssued: r2(t.firewoodKg),
    fuelCostPerTon: r2(div(rates.firewoodRate * t.firewoodKg, t.tonnageKg) * 1000),
    steamFuelRatio: r2(steamFuel),
    starchUsed: r2(t.starchKg),
    leftOverGlue: r2(t.leftOverGlue),
    totalSaleValue: r2(t.saleValue),
    saleValuePerKg: r2(div(t.saleValue, t.tonnageKg)),
    wastageSaleValue: r2(t.wastageSaleValue),
    inkConsumed: r2(t.inkQty),
    inkPerKg: r2(div(t.inkQty * rates.inkRate, t.tonnageKg)),
    starchPerKg: r2(div(t.starchKg * rates.starchRate, t.tonnageKg)),
    endReelProduced: r2(t.endReelProduced),
    endReelConsumed: r2(t.endReelConsumed),
    // Sheet formula (as given by owner): Steam : Fuel ratio ÷ Total End Reel Produced.
    wastagePct: r2(div(steamFuel, t.endReelProduced)),
    runningMinutes: r2(t.runMinutes),
    productionPerHr: r2(div(t.tonnageKg, t.runMinutes / 60)),
    machineStops: r2(t.stops),
    daysRun: t.days,
  };
}
export type EfficiencyMeasures = ReturnType<typeof efficiencyMeasures>;

export const EFFICIENCY_ROWS: Array<{ key: keyof EfficiencyMeasures; label: string; pct?: boolean }> = [
  { key: "totalTonnage", label: "Total Tonnage (kg paper)" },
  { key: "speedMtrMin", label: "Average Sheet Plant Speed Mtr/min" },
  { key: "productionPerHr", label: "Production / Hr (kg)" },
  { key: "holdMinutes", label: "Hold Time (h:mm)" },
  { key: "noOfJobs", label: "No. of Jobs" },
  { key: "machineStops", label: "Machine Stops (No. of Times)" },
  { key: "steamConsumed", label: "Total Steam Consumed" },
  { key: "steamPerTon", label: "Steam Consumed / Ton of Paper" },
  { key: "makeUpWater", label: "Make Up Water" },
  { key: "makeUpWaterPct", label: "% of Make Up Water", pct: true },
  { key: "firewoodIssued", label: "Total Firewood Issued (kg)" },
  { key: "fuelCostPerTon", label: "Fuel Cost / Ton" },
  { key: "steamFuelRatio", label: "Steam : Fuel Ratio" },
  { key: "starchUsed", label: "Total Starch Used (kg)" },
  { key: "leftOverGlue", label: "Left Over Glue" },
  { key: "totalSaleValue", label: "Total Sale Value" },
  { key: "saleValuePerKg", label: "Sale / Kg" },
  { key: "wastageSaleValue", label: "Total Wastage Sale Value" },
  { key: "inkConsumed", label: "Ink Consumed" },
  { key: "inkPerKg", label: "Ink / Kg (₹)" },
  { key: "starchPerKg", label: "Starch / Kg (₹)" },
  { key: "endReelProduced", label: "Total End Reel Produced" },
  { key: "endReelConsumed", label: "Total End Reel Consumed" },
  { key: "wastagePct", label: "Wastage %" },
  { key: "runningMinutes", label: "Total Running Time (h:mm)" },
  { key: "daysRun", label: "Total No. of Days Run" },
];
