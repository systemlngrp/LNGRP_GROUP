import React, { useEffect, useMemo, useState } from "react";
import { NpdAppList, type NpdAppColumn } from "../components/NpdAppList";
import { computeNpdRow, type NpdField } from "../components/NpdAppForm";
import { compileForFields } from "../lib/npdExpr";
import { BOX_TYPES, TAKE_UP, npdFields, partFields } from "./NpdApp";
import NPD_APP_SOURCE from "./NpdApp.tsx?raw";
import { extractFieldRules } from "../lib/npdAppFormulaText";
import { useAuth } from "../auth/AuthContext";
import { useData } from "../hooks/useData";
import { DEFAULT_NPD_PARAMS, NPD_PARAM_LABELS, getNpdParams, npdParamsHistory, parseNpdParams, useNpdParams, type NpdParams } from "../lib/npdParams";
import { APPSHEET_COLUMNS, APPSHEET_READ_DATE, type AppSheetColumn } from "./npdAppSheetColumns";

// AppSheet column matched to each app field (owner, 11-Dec-2026: show AppSheet formula / show / editable /
// required / initial value / display name beside each field). Match is by name; ALIAS covers renamed ones.
const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
const ALIAS: Record<string, string> = {
  boxType: "BOX TYPE", customerName: "Company Id", erp: "ERP", lengthId: "Length (ID)", breadthId: "Breadth (ID)",
  calculatedWeightPerBox: "Calculated Weight per Box", printingColour1: "Color Id 1", printingColour2: "Color Id 2", printingColour3: "Color Id 3", plainBox: "PLAIN BOX",
  relatedPlateItems: "Related PLATE ITEM MASTERs", relatedPhpItems: "Related PHP ITEM MASTERs", bsKgCm2Calculated: "BS (kg/cm2) Calculated",
  dieCutUps: "No Of Die Cut Ups(No Of Boxes In One Die Sheet)", boxesPerSheetDieCut: "No. of Boxes per Sheet in case of Die Cut Box", manualRapc: "MANUAL RAPC", erpItemCode: "ERP Item Code",
  masterItemNameErpCode: "Master Item Name ERP Code", npdItemName: "NPD_ID", numberOfSetsPerBox: "Number of Sets/ Pcs per Box",
  brustingStrengthReq: "Brusting Strength (Req) KG/cm2", weightPerPcReq: "Weight Per Pc/ Set (req)", calculatedWeightPerPcReq: "Calculated Weight Per PC/Set(req)",
  holesOrientationL: "Holes Oreintation (L )", holesOrientationW: "Holes Oreintation (W)", noOfUpsForCuttingLengthPiece: "No. of Ups for Cutting Length (Length piece)",
  noOfUpsForCuttingWidthPiece: "No. of Ups for Cutting Length (Width Piece)", focOrNonFoc: "FOC or non FOC", nonFocRate: "If Non FOC then Rate", category: "CATEGORY",
};
const yn = (value: string, fallback: string) => (value === "Y" ? "Yes" : value === "n" ? "No" : value || fallback);
const appSheetCells = (col?: AppSheetColumn) => col ? {
  asName: col[0], asType: col[1], asFormula: col[2], asShow: yn(col[3], "Yes"), asEdit: col[2] ? "No (formula)" : yn(col[4], "Yes"), asRequired: yn(col[5], "No"), asInitial: col[6], asDisplay: col[7],
} : { asName: "", asType: "", asFormula: "", asShow: "", asEdit: "", asRequired: "", asInitial: "", asDisplay: "" };

// NPD APP Parameters (owner, 10-Dec-2026): view only. One tab each for NPD, PHP and PLATE listing every
// form field and its rule in plain words, with the fixed numbers on top. The field list, sections, types,
// required and show-if flags are read from the same field definitions the forms use, so the page always
// lists what the forms have; the rule text below explains each formula.

type Kind = "NPD" | "PHP" | "PLATE";
type Rule = { rule?: string; required?: string; shown?: string; change?: string };

const NPD_RULES: Record<string, Rule> = {
  boxType: { rule: "Pick from list (" + BOX_TYPES.join(", ") + ")" },
  customerName: { rule: "Pick a company from Companies" },
  contactPerson: { rule: "From the company's Contact Person" },
  contactNumber: { rule: "From the company's Contact Number" },
  email: { rule: "From the company's Email" },
  itemName: { rule: "Typed. Must not repeat an existing NPD item name" },
  erp: { rule: "Starts at highest 8-digit ERP + 1 (series from 94960027)", change: "Only 8-digit ERPs count (a mistyped long code does not jump the series)" },
  status: { rule: "Starts as Active" },
  fluteType: { rule: "Pick from list (" + Object.keys(TAKE_UP).join(", ") + ")" },
  ply: { rule: "A, B, C, E = 3 ply; B+C, B+E, B+B = 5 ply", change: "B+B counted as 5 ply (AppSheet left it blank)" },
  idToOd2: { rule: "3 ply = 40; 5 ply = 50" },
  lengthId: { required: "Yes, except 2 PLY ROLL" },
  breadthId: { required: "Yes, except 2 PLY ROLL" },
  heightId: { required: "Yes, except 2 PLY ROLL", shown: "Hidden for DIE CUT" },
  lengthOd: { rule: "Length (ID) + 3 for 3 ply, + 5 for 5 ply" },
  breadthOd: { rule: "Breadth (ID) + 3 for 3 ply, + 5 for 5 ply" },
  heightOd: { rule: "Height (ID) + 3 for 3 ply, + 5 for 5 ply" },
  flapSize: { rule: "3 ply: Breadth OD ÷ 2; 5 ply: Breadth OD ÷ 2 + 1; rounded UP to a whole number (150.5 → 151); DIE CUT: 0", change: "Owner 21-Dec: rounded up everywhere (was exact .5 from 11-Dec)" },
  takeUpFactor: { rule: "From the Take Up table by Flute Type" },
  calculatedBGsm: { rule: "PS-L1 + PS F1 × Take Up + PS L2 + PS F2 × Take Up + PS L3. Whole number" },
  bsKgCm2Calculated: { rule: "Starts at L1×BF/1000 + F1×BF/2000 + L2×BF/1000 + F2×BF/2000 + L3×BF/1000 (PS papers); can be typed over" },
  calculatedWeightPerBox: { rule: "RSC: 2 × (Length OD + Breadth OD + 40) × (2 × Flap + Height OD + 16) × Calculated B GSM ÷ 1,000,000. DIE CUT: Length OD × Breadth OD × GSM ÷ (1,000,000 × Die Cut Ups). Whole number" },
  plainBox: { shown: "Only when no Printing Colour is chosen" },
  printingBlockItemName: { rule: "Item Name + \" Printing Block\"" },
  boxesPerSheetDieCut: { shown: "Only for DIE CUT" },
  manualRapc: { required: "Yes for 2 PLY ROLL", shown: "Only for 2 PLY ROLL" },
  rapcForSingleBox: { rule: "RSC / DIE CUT: 2 × Flap + 16 + Height OD; ONE SIDE FLAP: Flap + Height OD + 16; NON - CONVENTIONAL: 2 × (Length OD + Breadth OD) + 66", change: "Owner 26-Dec: DIE CUT as AppSheet again" },
  ups: { rule: "Starts at 2230 ÷ RAPC for single box (rounded down); can be typed over", change: "Editable, as AppSheet's initial value" },
  rapc: { rule: "RSC / DIE CUT: (Length OD + Breadth OD) × 2 + 40; ONE SIDE FLAP: (Flap + Height OD) × UPS + 16; NON - CONVENTIONAL: ((Length OD + Breadth OD) × 2 + 50) × UPS + 16; 2 PLY ROLL: Manual RAPC" },
  cuttingWithTrimming: { rule: "ONE SIDE FLAP / DIE CUT: (Length ID + 10) × UPS + 16; no Breadth: Length ID; 1 part: (Length ID + Breadth ID) × 2 + Id to Od 2 + 40; 2 parts: Length ID + Breadth ID + Id to Od 2 + 40", change: "Owner 10-Dec: blank for DIE CUT" },
  cuttingSize: { rule: "NON - CONVENTIONAL: 2 × Flap + Height OD + 20; RSC / DIE CUT / ONE SIDE FLAP: (Length OD + Breadth OD) × 2 + 40" },
  reelSize: { rule: "(2 × Flap + Height OD) × UPS + 16", change: "Owner 26-Dec: DIE CUT as AppSheet again" },
  whetherPlateApplicable: { rule: "Yes / No. Yes needs at least one Plate line" },
  whetherPhpApplicable: { rule: "Yes / No. Yes needs at least one PHP line" },
};

const PART_RULES = (kind: "PHP" | "PLATE"): Record<string, Rule> => ({
  erpItemCode: { rule: kind === "PHP" ? "Last PHP code (78…) + 1. Locked" : "Last Plate code (77…) + 1. Locked", change: "Owner 9-Dec: locked to own series" },
  masterItemNameErpCode: { rule: "ERP of the NPD item it is added from. Locked", change: "Owner 9-Dec: locked" },
  npdItemName: { rule: "From the NPD item" },
  company: { rule: "Customer of the NPD item" },
  boxType: { rule: "Box Type of the NPD item" },
  itemName: { rule: "Starts as NPD Item Name - Category; can be typed over" },
  breadth: kind === "PLATE" ? { shown: "Only for H PLATE" } : {},
  height: kind === "PLATE" ? { shown: "Hidden for H PLATE" } : {},
  creasor1: { shown: kind === "PHP" ? "Only for C / U / Z PLATE" : "Hidden for H PLATE and V PLATE", change: kind === "PHP" ? "AppSheet's AND never matched" : undefined },
  creasor2: { shown: kind === "PHP" ? "Only for C / U / Z PLATE" : "Hidden for H PLATE and V PLATE", change: kind === "PHP" ? "AppSheet's AND never matched" : undefined },
  noOfPly: { rule: "A, B, C, E = 3; B+C, B+E = 5" },
  takeUp: { rule: "From the Take Up table by Flute Type", change: kind === "PLATE" ? "AppSheet stored Plate Take Up as a whole number (1 / 2); app keeps the real value" : "B+C 1.33 (AppSheet 1.38)" },
  f2: kind === "PHP" ? { shown: "Only for 5 ply" } : {},
  f2Bf: kind === "PHP" ? { shown: "Only for 5 ply" } : {},
  l3: kind === "PHP" ? { shown: "Only for 5 ply" } : {},
  l3Bf: kind === "PHP" ? { shown: "Only for 5 ply" } : {},
  boardGsmReq: { rule: "L1 + F1 × Take Up + L2 + F2 × Take Up + L3" + (kind === "PHP" ? "; can be typed over" : ""), change: "Owner 9-Dec: AppSheet counted flutes twice and missed L3" },
  brustingStrengthReq: { rule: "L1×BF/1000 + F1×BF/2000 + L2×BF/1000 + F2×BF/2000 + L3×BF/1000", change: "Owner 9-Dec: F2 ÷ 2000 (AppSheet ÷ 1000)" },
  calculatedWeightPerPcReq: { rule: "Length × Breadth × Board GSM ÷ 1,000,000,000" },
  numberOfHolesInPhp: { rule: "Holes (L) × Holes (W)", shown: "Only for category PHP" },
  noOfLengthPlates: { rule: "Holes (W) − 1" },
  noOfWidthPlates: { rule: "Holes (L) − 1" },
  noOfUpsForRapc: { rule: kind === "PLATE" ? "(2100 − 16) ÷ (Length + Height + Take Up + ply add), max 5. H PLATE uses Breadth in place of Height" : "(2100 − 16) ÷ (Length + Height + Take Up + ply add), max 5", change: kind === "PLATE" ? "Owner 10-Dec: H PLATE uses Breadth (AppSheet gave RAPC 16)" : undefined },
  rapc: { rule: kind === "PLATE" ? "Ups for RAPC × Height + 16 (H PLATE: × Breadth)" : "Ups for RAPC × Height + 16" },
  noOfUpsForCuttingLengthPiece: { rule: "(1200 − 16) ÷ (Length + Height + Take Up + ply add), between 1 and 5" },
  cuttingSizeLengthPiece: kind === "PHP" ? { rule: "Ups (Length piece) × Length + 10" } : { rule: "Typed" },
  noOfUpsForCuttingWidthPiece: { rule: "Same as Length piece ups" },
  cuttingSizeWidthPiece: { rule: "Ups (Width piece) × Height" },
  noOfUpsForCutting: { rule: "Same as Ups for RAPC (H PLATE uses Breadth)" },
  cutterLocation: { rule: "(RAPC − 16) ÷ 2", change: kind === "PHP" ? "Owner 9-Dec: AppSheet used the FOC text (always −8)" : "AppSheet: typed by hand" },
  nonFocRate: kind === "PHP" ? { required: "Yes when NON FOC", shown: "Only when NON FOC" } : { required: "No", shown: "Always (as AppSheet)" },
});

// Old rules found in old sheet rows (owner, 12-Dec-2026: old items keep their saved values — option A).
const OLD_RULES = "Old items keep their saved values. Old rules seen in old rows: B+C Take Up 1.38 (now 1.33); Cutting with Trimming +52 (3 ply) / +60 (5 ply) (now Id to Od 2 + allowance). Opening an old item shows its saved values; editing it uses today's numbers.";

const fixedText = (tab: Kind, p: NpdParams): Array<[string, string]> => {
  const takeUp = Object.entries(p.takeUp).filter(([flute]) => tab === "NPD" || flute !== "B+B").map(([flute, value]) => `${flute} ${value}`).join(" · ");
  if (tab === "NPD") return [
    ["Take Up table", takeUp],
    ["Id to Od 2", `3 ply ${p.idToOd3} · 5 ply ${p.idToOd5}`],
    ["OD allowance", `3 ply +${p.odAdd3} mm · 5 ply +${p.odAdd5} mm`],
    ["Reel width for UPS", String(p.reelWidth)],
    ["Allowances", `RAPC / cutting size +${p.rapcAdd} · single box +${p.singleBoxAdd} · reel +${p.reelAdd} · cutting with trimming +${p.trimAdd} · NON - CONVENTIONAL +${p.nonConvAdd}`],
    ["Flap Size", "Rounded UP to a whole number: 3 ply Breadth (OD) ÷ 2 · 5 ply ÷ 2 + 1 · DIE CUT 0"],
    ["Box Types", BOX_TYPES.join(" · ")],
    ["Old items", OLD_RULES],
  ];
  return [
    ["Take Up table", takeUp],
    ["RAPC width", `${p.partRapcWidth} (− ${p.partRapcAdd} trim)`],
    ...(tab === "PHP" ? [["Cutting width", `${p.partCutWidth} (− ${p.partRapcAdd} trim)`] as [string, string]] : []),
    ["Ply add in ups", `3 ply +${p.partPlyAdd3} · 5 ply +${p.partPlyAdd5}`],
    ["Ups limit", `max ${p.partMaxUps}${tab === "PHP" ? " (cutting: min 1)" : ""}`],
    ...(tab === "PLATE" ? [["H PLATE", "Ups / RAPC use Breadth (Height is hidden)"] as [string, string]] : []),
    ["Old items", OLD_RULES],
  ];
};

/** Admin editor for the fixed numbers; saves to settings and the formulas use them straight away. */
function FixedNumbersEditor({ onClose }: { onClose: () => void }) {
  const [settings, , , settingsState] = useData<any>("settings", [], { cacheToLocalStorage: false });
  const [draft, setDraft] = useState<NpdParams>(() => JSON.parse(JSON.stringify(getNpdParams())));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const input = "w-28 rounded border-2 border-slate-300 px-2 py-1 text-right text-sm text-black";
  const save = async () => {
    const before = getNpdParams();
    const changes: string[] = [];
    Object.entries(draft.takeUp).forEach(([flute, value]) => { if (before.takeUp[flute] !== value) changes.push(`Take Up ${flute}: ${before.takeUp[flute]} → ${value}`); });
    NPD_PARAM_LABELS.forEach(([key, label]) => { if ((before as any)[key] !== (draft as any)[key]) changes.push(`${label}: ${(before as any)[key]} → ${(draft as any)[key]}`); });
    Object.entries(draft.hsnByBoxType || {}).forEach(([boxType, value]) => { if (String(before.hsnByBoxType?.[boxType] || "") !== String(value || "")) changes.push(`HSN ${boxType}: ${before.hsnByBoxType?.[boxType] || "-"} → ${value || "-"}`); });
    if (!changes.length) { setMessage("Nothing changed."); return; }
    const bad = [...Object.values(draft.takeUp), ...NPD_PARAM_LABELS.map(([key]) => (draft as any)[key])].some((v) => !Number.isFinite(Number(v)));
    if (bad) { setMessage("Every value must be a number."); return; }
    setSaving(true);
    try {
      const response = await fetch("/api/npd-params", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` }, body: JSON.stringify({ params: draft, changes: changes.join("; ") }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || "Could not save.");
      await (settingsState as any)?.refresh?.({ force: true });
      setMessage(`Saved: ${changes.join("; ")}${body?.hsnUpdated ? ` · HSN set on ${body.hsnUpdated} NPD items` : ""}`);
      setTimeout(() => window.location.reload(), 900);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const history = npdParamsHistory(settings[0]?.npdParams);
  const num = (value: string) => (value === "" ? ("" as any) : Number(value));
  return (
    <div className="space-y-3 rounded-xl border-2 border-orange-500 bg-orange-50 p-4">
      <div className="text-sm font-black uppercase text-black">Edit fixed numbers (Admin) – the NPD / PHP / Plate formulas use these straight away</div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {Object.keys(draft.takeUp).map((flute) => (
          <label key={flute} className="flex items-center justify-between gap-2 text-sm font-bold text-black">Take Up {flute}<input className={input} value={String(draft.takeUp[flute])} onChange={(e) => setDraft({ ...draft, takeUp: { ...draft.takeUp, [flute]: num(e.target.value) } })} /></label>
        ))}
        {Object.keys(draft.hsnByBoxType || {}).map((boxType) => (
          <label key={`hsn-${boxType}`} className="flex items-center justify-between gap-2 text-sm font-bold text-black">HSN {boxType}<input className={input} value={String(draft.hsnByBoxType[boxType] || "")} onChange={(e) => setDraft({ ...draft, hsnByBoxType: { ...draft.hsnByBoxType, [boxType]: e.target.value.trim() } })} /></label>
        ))}
        {NPD_PARAM_LABELS.map(([key, label]) => (
          <label key={key} className="flex items-center justify-between gap-2 text-sm font-bold text-black">{label}<input className={input} value={String((draft as any)[key])} onChange={(e) => setDraft({ ...draft, [key]: num(e.target.value) })} /></label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={saving} onClick={save} className="rounded bg-black px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{saving ? "Saving…" : "Save"}</button>
        <button type="button" onClick={() => setDraft(JSON.parse(JSON.stringify(DEFAULT_NPD_PARAMS)))} className="rounded border-2 border-black px-4 py-2 text-sm font-bold">Reset to default values</button>
        <button type="button" onClick={onClose} className="rounded border-2 border-slate-400 px-4 py-2 text-sm font-bold">Cancel</button>
        {message && <span className="text-sm font-bold text-orange-900">{message}</span>}
      </div>
      {history.length > 0 && (
        <div className="max-h-40 overflow-auto text-xs text-black">
          <div className="font-black uppercase">Change history</div>
          {history.slice(0, 30).map((h, i) => <div key={i}>{String(h.at).slice(0, 16).replace("T", " ")} · {h.by}: {h.changes}</div>)}
        </div>
      )}
    </div>
  );
}

// Owner, 26-Dec-2026: write the app's helper names out as plain formulas anyone can read.
const PLAIN_BY_KEY: Record<string, string> = {
  erp: "IF(saved item, keep its ERP, MAX(all NPD ERP, 94960026) + 1)",
  erpItemCode: "IF(saved item, keep its code, MAX(all codes of this series, first code − 1) + 1)  (PHP from 78000007, Plate from 77000014)",
};
export function plainFormula(key: string, text?: string) {
  if (!text) return text;
  if (PLAIN_BY_KEY[key] && /=>|\.map\(|\.filter\(/.test(text)) return PLAIN_BY_KEY[key];
  return text
    .replace(/odOf\(row,\s*(\[[^\]]+\])\)/g, (_m, id) => `SWITCH([Ply], 3, ${id} + 3, 5, ${id} + 5, ${id})`)
    .replace(/^plyOf$/, 'IFS(IN([Flute Type], {"A","B","C","E"}), 3, IN([Flute Type], {"B+C","B+E","B+B"}), 5)')
    // Take Up values are read live from the Parameters Take Up table.
    .replace(/TAKE_UP\(\[Flute Type\]\)/g, () => `IFS(${Object.entries(getNpdParams().takeUp || {}).map(([flute, value]) => `[Flute Type] = "${flute}", ${value}`).join(", ")})  (values from the Take Up table in Parameters)`)
    .replace(/s\(company\(row\)\?\.(\w+)\)/g, (_m, f) => `[Company Id].[${f.replace(/([A-Z])/g, " $1").replace(/^./, (c: string) => c.toUpperCase())}]`)
    .replace(/s\(npdOf\(row\)\?\.itemName OR npdOf\(row\)\?\.name\)/g, "[NPD].[Item Name]")
    .replace(/s\(npdOf\(row\)\?\.(\w+)\)/g, (_m, f) => `[NPD].[${f.replace(/([A-Z])/g, " $1").replace(/^./, (c: string) => c.toUpperCase())}]`)
    .replace(/^\[(.+), \[Category\]\]\.filter\(Boolean\)\.join\(" - "\)$/, (_m, first) => `CONCATENATE(${first}, " - ", [Category])`);
}
function exactRules(tab: Kind, labelByKey: Map<string, string>) {
  const rules = extractFieldRules(NPD_APP_SOURCE, tab === "NPD" ? "npdFields" : "partFields", labelByKey, tab === "NPD" ? "" : tab);
  rules.forEach((rule: any, key: string) => {
    rule.formula = plainFormula(key, rule.formula);
    rule.start = plainFormula(key, rule.start);
  });
  return rules;
}

const SAMPLE: Record<Kind, Record<string, unknown>> = {
  NPD: { erp: "94960060", boxType: "RSC", fluteType: "A", noOfParts: 1, lengthId: 543, breadthId: 258, heightId: 215, psL1: 170, psL1Bf: 22, psF1: 140, psF1Bf: 22, psL2: 170, psL2Bf: 22 },
  PHP: { category: "PHP", fluteType: "B", length: 285, breadth: 213, height: 60, l1: 120, l1Bf: 18, f1: 120, f1Bf: 18, l2: 120, l2Bf: 18, holesOrientationL: 4, holesOrientationW: 3, focOrNonFoc: "FOC" },
  PLATE: { category: "V PLATE", fluteType: "B+C", length: 335, height: 158, l1: 150, l1Bf: 20, f1: 150, f1Bf: 20, l2: 150, l2Bf: 20, f2: 150, f2Bf: 20, l3: 150, l3Bf: 20 },
};

/** Admin: replace a field's formula / show if / required if with an AppSheet-style formula (owner, 12-Dec-2026). */
function FormulaEditor({ tab, exactByKey, onClose, initialKey }: { tab: Kind; exactByKey: Map<string, { formula?: string; showIf?: string; required?: string }>; onClose: () => void; initialKey: string }) {
  const fields: NpdField[] = useMemo(() => (tab === "NPD" ? npdFields({ companies: [], npdItems: [], colours: [] }) : partFields({ kind: tab, npdItems: [], rows: [], categories: [] })), [tab]);
  const editable = fields.filter((f) => f.type !== "custom");
  const [key, setKey] = useState(initialKey);
  const saved = (getNpdParams().formulas || {})[`${tab}.${key}`] || {};
  const exact = exactByKey.get(key) || {};
  const field = fields.find((f) => f.key === key);
  const [text, setText] = useState<{ formula: string; showIf: string; required: string; options: string; hidden: boolean }>({ formula: "", showIf: "", required: "", options: "", hidden: false });
  useEffect(() => {
    setText({ formula: saved.formula || exact.formula || "", showIf: saved.showIf || exact.showIf || "", required: saved.required || exact.required || "", options: saved.options || (Array.isArray(field?.options) ? field!.options.join("\n") : ""), hidden: saved.hidden === "Yes" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tab]);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const sample = useMemo(() => computeNpdRow(fields, SAMPLE[tab] as any), [fields, tab]);
  const check = (src: string) => {
    if (!src.trim()) return { ok: true, value: "(not changed)" };
    try { const value = compileForFields(src, fields)(sample as any); return { ok: true, value: typeof value === "number" ? String(Math.round(value * 1000) / 1000) : String(value) }; }
    catch (error) { return { ok: false, value: (error as Error).message }; }
  };
  const appCode = (src?: string) => /\b(row|s|n|up|npdOf|company)\(|\?\.|=>/.test(String(src || ""));
  const canFormula = Boolean(field?.formula || field?.suggest) && !appCode(exact.formula);
  const checkPart = (part: "formula" | "showIf" | "required") => (text[part].trim() === ((saved as any)[part] || (exact as any)[part] || "").trim() && !(saved as any)[part] ? { ok: true, value: "app formula (not changed)" } : check(text[part]));
  // Fixed dropdown lists can be edited; lists that come from a master (companies, colours, categories) cannot.
  const isFixedList = field?.type === "enum" && Array.isArray(field?.options) && !["customerName", "printingColour1", "printingColour2", "printingColour3", "category", "npdId"].includes(key);
  const results = { formula: canFormula ? checkPart("formula") : { ok: true, value: "" }, showIf: checkPart("showIf"), required: checkPart("required") };
  const persist = async (next: Record<string, any>, changes: string) => {
    setSaving(true);
    try {
      const params = { ...getNpdParams(), formulas: next };
      const response = await fetch("/api/npd-params", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` }, body: JSON.stringify({ params, changes }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || "Could not save.");
      setMessage("Saved. Reloading…");
      setTimeout(() => window.location.reload(), 800);
    } catch (error) { setMessage((error as Error).message); } finally { setSaving(false); }
  };
  const save = () => {
    if (!results.formula.ok || !results.showIf.ok || !results.required.ok) { setMessage("Fix the formula errors first."); return; }
    const entry: Record<string, string> = {};
    if (canFormula && text.formula.trim() && text.formula.trim() !== (exact.formula || "")) entry.formula = text.formula.trim();
    if (text.showIf.trim() && text.showIf.trim() !== (exact.showIf || "")) entry.showIf = text.showIf.trim();
    if (text.required.trim() && text.required.trim() !== (exact.required || "")) entry.required = text.required.trim();
    const appOptions = Array.isArray(field?.options) ? (fields.find((f) => f.key === key) as any)?.adminOverride ? "" : field!.options.join("\n") : "";
    if (isFixedList && text.options.trim() && text.options.trim() !== appOptions.trim() && text.options.trim() !== (saved.options || "").trim()) entry.options = text.options.trim();
    else if (isFixedList && saved.options && text.options.trim() === (saved.options || "").trim()) entry.options = saved.options;
    if (text.hidden) entry.hidden = "Yes";
    const all = { ...(getNpdParams().formulas || {}) };
    if (Object.keys(entry).length) all[`${tab}.${key}`] = entry; else delete all[`${tab}.${key}`];
    void persist(all, `${tab} ${field?.label}: ${Object.keys(entry).length ? Object.entries(entry).map(([part, value]) => `${part} = ${value}`).join(" | ") : "back to app formula"}`);
  };
  const reset = () => { const all = { ...(getNpdParams().formulas || {}) }; delete all[`${tab}.${key}`]; void persist(all, `${tab} ${field?.label}: reset to app formula`); };
  const box = "w-full rounded-lg border-2 border-slate-300 bg-white p-2 font-mono text-xs text-black focus:border-indigo-600 focus:outline-none";
  // Owner, 26-Dec-2026: tidier editor — field header, insert-field helper, status pills, sticky buttons.
  const [focusPart, setFocusPart] = useState<"formula" | "showIf" | "required">("formula");
  const insertField = (label: string) => { if (!label) return; setText((prev) => ({ ...prev, [focusPart]: `${prev[focusPart] || ""}${prev[focusPart] && !/\s$/.test(prev[focusPart]) ? " " : ""}[${label}]` })); };
  const pill = (r: { ok: boolean; value: string }) => (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-black ${!r.ok ? "bg-red-100 text-red-800" : /not changed/.test(r.value) ? "bg-slate-100 text-slate-600" : "bg-emerald-100 text-emerald-800"}`}>
      {!r.ok ? `Error: ${r.value}` : /not changed/.test(r.value) ? "App formula" : `Sample result: ${r.value}`}
    </span>
  );
  const changed = Boolean((getNpdParams().formulas || {})[`${tab}.${key}`]);
  const part = (id: "formula" | "showIf" | "required", title: string, hint: string, rows: number) => (
    <div className="rounded-lg border border-slate-300 bg-white p-3">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2"><div className="text-xs font-black uppercase text-slate-800">{title} <span className="font-semibold normal-case text-slate-500">{hint}</span></div>{pill(results[id])}</div>
      <textarea rows={rows} className={box} value={text[id]} onFocus={() => setFocusPart(id)} onChange={(e) => setText({ ...text, [id]: e.target.value })} />
    </div>
  );
  return (
    <div className="fixed inset-0 z-[130] flex items-start justify-center overflow-auto bg-black/40 p-4" onClick={onClose}>
    <div className="mt-8 flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border-2 border-indigo-600 bg-slate-50 shadow-2xl" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-start justify-between gap-3 border-b border-slate-300 bg-white px-5 py-3">
        <div>
          <div className="text-[11px] font-black uppercase tracking-wide text-indigo-700">{tab} · {String((field as any)?.section || "")}</div>
          <div className="text-lg font-black text-black">Edit Field – {field?.label}{changed ? <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 align-middle text-[11px] font-black text-amber-900">Changed by Admin</span> : null}</div>
        </div>
        <button type="button" style={{ width: "auto" }} onClick={onClose} className="rounded border-2 border-slate-400 px-2 py-0.5 text-sm font-black">✕</button>
      </div>
      <div className="space-y-3 overflow-auto px-5 py-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm font-bold text-black">Field
            <select value={key} onChange={(e) => { setKey(e.target.value); setMessage(""); }} className="rounded-lg border-2 border-slate-300 px-2 py-1">
              {editable.map((f) => <option key={f.key} value={f.key}>{f.label}{(getNpdParams().formulas || {})[`${tab}.${f.key}`] ? "  (changed)" : ""}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm font-bold text-black">Show in Form
            <select value={text.hidden ? "No" : "Yes"} onChange={(e) => setText({ ...text, hidden: e.target.value === "No" })} className={`rounded-lg border-2 px-2 py-1 ${text.hidden ? "border-red-400 bg-red-50" : "border-slate-300"}`}><option>Yes</option><option>No</option></select>
          </label>
        </div>
        {!canFormula && (field?.formula || field?.suggest) && <div className="rounded-lg border border-amber-400 bg-amber-50 p-2 text-xs font-bold text-amber-900">This value is looked up from another list (company / NPD item), so its formula can't be changed here.</div>}
        {canFormula && part("formula", field?.formula ? "Formula" : "Starting value", field?.formula ? "(auto, read only in the form)" : "(can be typed over in the form)", 3)}
        {field?.type === "enum" && (isFixedList
          ? <div className="rounded-lg border border-slate-300 bg-white p-3"><div className="mb-1 text-xs font-black uppercase">Dropdown options <span className="font-semibold normal-case text-slate-500">(one per line)</span></div><textarea rows={5} className={box} value={text.options} onChange={(e) => setText({ ...text, options: e.target.value })} /></div>
          : <div className="rounded-lg border border-slate-300 bg-white p-2 text-xs font-bold text-slate-700">Dropdown list comes from its master list – change it there.</div>)}
        {part("showIf", "Show If", "(blank = always shown)", 2)}
        {part("required", "Required If", "(blank = app rule)", 2)}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-indigo-300 bg-indigo-50 p-2 text-xs">
          <span className="font-black text-indigo-900">Insert field into {focusPart === "formula" ? "Formula" : focusPart === "showIf" ? "Show If" : "Required If"}:</span>
          <select value="" onChange={(e) => insertField(e.target.value)} className="rounded border border-indigo-300 bg-white px-2 py-1 text-xs">
            <option value="">Choose a field…</option>
            {fields.filter((f) => f.type !== "custom").map((f) => <option key={f.key} value={f.label}>{f.label}</option>)}
          </select>
          <span className="text-slate-600">Functions: IF, IFS, AND, OR, ISBLANK, ROUND, CEILING, FLOOR, MIN, MAX, SWITCH, IN</span>
        </div>
        <details className="rounded-lg border border-slate-300 bg-white p-2 text-xs text-slate-700">
          <summary className="cursor-pointer font-bold">Sample item used for the test · current app value: <b>{String((sample as any)[key] ?? "") || "-"}</b></summary>
          <div className="mt-1">{Object.entries(SAMPLE[tab]).map(([k, v]) => `${k} ${v}`).join(" · ")}</div>
        </details>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-slate-300 bg-white px-5 py-3">
        <button type="button" disabled={saving} onClick={save} className="rounded-lg bg-indigo-700 px-5 py-2 text-sm font-black text-white disabled:opacity-50">{saving ? "Saving…" : "Save"}</button>
        <button type="button" disabled={saving || !changed} onClick={reset} className="rounded-lg border-2 border-black px-4 py-2 text-sm font-bold disabled:opacity-40">Reset to app formula</button>
        <button type="button" onClick={onClose} className="rounded-lg border-2 border-slate-400 px-4 py-2 text-sm font-bold">Close</button>
        {message && <span className="text-sm font-bold text-indigo-900">{message}</span>}
      </div>
    </div>
    </div>
  );
}

// Owner, 26-Dec-2026: PDF of the NPD APP formulas only (no AppSheet columns).
async function downloadParametersPdf(tab: Kind, rows: any[]) {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  doc.setFont("helvetica", "bold"); doc.setFontSize(13);
  doc.text(`NPD APP – ${tab} Item Formulas`, 10, 12);
  doc.setFont("helvetica", "normal"); doc.setFontSize(8);
  doc.text(`Downloaded ${new Date().toLocaleString("en-IN")}`, 10, 17);
  autoTable(doc, {
    startY: 21,
    head: [["#", "Section", "Field", "Type", "NPD APP Formula", "Show If", "Required If"]],
    body: rows.map((r, i) => [String(i + 1), r.section || "", r.field || "", r.type || "", r.appFormula || r.rule || "", r.appShowIf || "", r.appRequiredIf || ""]),
    theme: "grid",
    styles: { fontSize: 7, cellPadding: 1.2, lineColor: [0, 0, 0], lineWidth: 0.1, textColor: 0, overflow: "linebreak", valign: "top" },
    headStyles: { fillColor: [194, 65, 12], textColor: 255, fontStyle: "bold" },
    columnStyles: { 0: { cellWidth: 8 }, 1: { cellWidth: 24 }, 2: { cellWidth: 40 }, 3: { cellWidth: 18 }, 4: { cellWidth: 110 }, 5: { cellWidth: 40 }, 6: { cellWidth: 37 } },
  });
  doc.save(`NPD-APP-${tab}-formulas.pdf`);
}

async function downloadParametersExcel(tab: Kind, rows: any[], columns: Array<{ key: string; label: string }>) {
  const XLSX: any = await import("xlsx-js-style");
  const lib = XLSX.default || XLSX;
  const wb = lib.utils.book_new();
  const fixed = [["Parameter", "Value"], ...fixedText(tab, getNpdParams())];
  lib.utils.book_append_sheet(wb, lib.utils.aoa_to_sheet(fixed), "Fixed numbers");
  const aoa = [columns.map((c) => c.label), ...rows.map((row) => columns.map((c) => String(row[c.key] ?? "")))];
  const ws = lib.utils.aoa_to_sheet(aoa);
  ws["!cols"] = columns.map((c) => ({ wch: /formula|if|rule/i.test(c.label) ? 60 : 20 }));
  lib.utils.book_append_sheet(wb, ws, `${tab} parameters`);
  lib.writeFile(wb, `NPD_APP_Parameters_${tab}_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

const typeOf = (field: NpdField) => (field.formula ? "Auto" : field.suggest ? "Starting value (editable)" : field.type === "enum" ? "Dropdown" : field.type === "custom" ? "Child lines" : field.initial ? "Typed (starting value)" : "Typed");

export function NpdAppParameters() {
  const [tab, setTab] = useState<Kind>("NPD");
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";
  const paramsVersion = useNpdParams();
  const [editing, setEditing] = useState(false);
  const [editingFormula, setEditingFormula] = useState("");
  const exactByKey = useMemo(() => {
    const fields = tab === "NPD" ? npdFields({ companies: [], npdItems: [], colours: [] }) : partFields({ kind: tab, npdItems: [], rows: [], categories: [] });
    const map = new Map<string, { formula?: string; showIf?: string; required?: string }>();
    exactRules(tab, new Map(fields.map((f) => [f.key, f.label]))).forEach((rule, key) => map.set(key, { formula: rule.formula || rule.start, showIf: rule.showIf, required: rule.required === "Yes" ? "" : rule.required }));
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, paramsVersion]);
  const rows = useMemo(() => {
    const fields = tab === "NPD" ? npdFields({ companies: [], npdItems: [], colours: [] }) : partFields({ kind: tab, npdItems: [], rows: [], categories: [] });
    // Exact NPD APP formulas, read from the form's own source and written AppSheet-style (owner, 12-Dec-2026).
    const labelByKey = new Map(fields.map((field) => [field.key, field.label]));
    const exact = exactRules(tab, labelByKey);
    const overrides = getNpdParams().formulas || {};
    const rules = tab === "NPD" ? NPD_RULES : PART_RULES(tab);
    const sheetCols = APPSHEET_COLUMNS[tab];
    const used = new Set<string>();
    const findCol = (key: string, label: string) => {
      const wanted = [ALIAS[key], label, key].filter(Boolean).map((v) => norm(v as string));
      return sheetCols.find((col) => !used.has(col[0]) && wanted.includes(norm(col[0])));
    };
    const appRows = fields.map((field, index) => {
      const r = rules[field.key] || {};
      const required = r.required || (typeof field.required === "function" ? "Sometimes" : field.required ? "Yes" : "");
      const col = findCol(field.key, field.label);
      if (col) used.add(col[0]);
      return {
        id: `${tab}-${field.key}`,
        no: index + 1,
        section: field.section || "",
        field: field.label,
        type: typeOf(field),
        rule: r.rule || (field.type === "enum" && Array.isArray(field.options) && field.options.length ? `Pick from list (${field.options.join(", ")})` : ""),
        required,
        shown: r.shown || (field.showIf ? "Sometimes" : "Always"),
        change: r.change || "",
        match: !col ? "Only in NPD APP" : r.change ? "Changed by owner" : "Same",
        appFormula: overrides[`${tab}.${field.key}`]?.formula ? `${overrides[`${tab}.${field.key}`]?.formula}  (changed by Admin)` : exact.get(field.key)?.formula || (exact.get(field.key)?.start ? `${exact.get(field.key)?.start}  (starting value, editable)` : ""),
        appShowIf: overrides[`${tab}.${field.key}`]?.showIf ? `${overrides[`${tab}.${field.key}`]?.showIf}  (changed by Admin)` : exact.get(field.key)?.showIf || "Always",
        appRequiredIf: overrides[`${tab}.${field.key}`]?.required ? `${overrides[`${tab}.${field.key}`]?.required}  (changed by Admin)` : exact.get(field.key)?.required || (field.required === true ? "Yes" : "No"),
        ...appSheetCells(col),
      };
    });
    const sheetOnly = sheetCols.filter((col) => !used.has(col[0])).map((col, index) => ({
      id: `${tab}-as-${col[0]}`, no: appRows.length + index + 1, section: "AppSheet only", field: "", type: "", rule: "", required: "", shown: "", change: "",
      match: "Not in NPD APP form", appFormula: "", appShowIf: "", appRequiredIf: "", ...appSheetCells(col),
    }));
    // Owner, 26-Dec-2026: "AppSheet only" rows removed from the list.
    void sheetOnly;
    return appRows;
  }, [tab, paramsVersion]);
  // Owner, 26-Dec-2026: AppSheet columns removed; Admin edits each field from the Edit button.
  const columns: NpdAppColumn<any>[] = [
    { key: "no", label: "#" },
    { key: "section", label: "Section" },
    { key: "field", label: "Field" },
    { key: "type", label: "Type" },
    { key: "appFormula", label: "Formula" },
    { key: "appShowIf", label: "Show If" },
    { key: "appRequiredIf", label: "Required If" },
    { key: "showInForm", label: "Show in Form", value: (row) => ((getNpdParams().formulas || {})[`${tab}.${String(row.id || "").slice(tab.length + 1)}`]?.hidden === "Yes" ? "No" : "Yes") },
    ...(isAdmin ? [{ key: "editField", label: "Edit", value: () => "", render: (row: any) => (
      <button type="button" onClick={(event) => { event.stopPropagation(); const key = String(row.id || "").slice(tab.length + 1); if (key) setEditingFormula(key); }} className="rounded border-2 border-orange-600 bg-white px-2 py-0.5 text-xs font-black text-orange-700">Edit</button>
    ) } as NpdAppColumn<any>] : []),
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {(["NPD", "PHP", "PLATE"] as Kind[]).map((kind) => (
          <button key={kind} type="button" onClick={() => setTab(kind)} className={`rounded-lg border-2 px-5 py-2 text-sm font-black ${tab === kind ? "border-orange-600 bg-orange-600 text-white" : "border-slate-400 bg-white text-black"}`}>{kind}</button>
        ))}
      </div>
      <div className="rounded-xl border-2 border-slate-300 bg-white p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b-2 border-orange-500 pb-1">
          <h4 className="text-base font-black uppercase text-black">{tab} – fixed numbers</h4>
          <div className="flex gap-2">
            {isAdmin && !editing && <button type="button" onClick={() => setEditing(true)} className="rounded border-2 border-orange-600 px-3 py-1 text-xs font-black text-orange-700">Edit fixed numbers</button>}
            <button type="button" onClick={() => void downloadParametersExcel(tab, rows, columns as any)} className="rounded bg-emerald-700 px-3 py-1 text-xs font-black text-white">Download Excel</button>
            <button type="button" onClick={() => void downloadParametersPdf(tab, rows)} className="rounded bg-red-700 px-3 py-1 text-xs font-black text-white">Download PDF (App formulas)</button>
          </div>
        </div>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-[220px_1fr]">
          {fixedText(tab, getNpdParams()).map(([label, value]) => (
            <React.Fragment key={label}><dt className="font-bold text-black">{label}</dt><dd className="text-black">{value}</dd></React.Fragment>
          ))}
        </dl>
      </div>
      {editing && isAdmin && <FixedNumbersEditor onClose={() => setEditing(false)} />}
      {editingFormula && isAdmin && <FormulaEditor key={`${tab}-${editingFormula}`} tab={tab} initialKey={editingFormula} exactByKey={exactByKey} onClose={() => setEditingFormula("")} />}
      <NpdAppList
        key={tab}
        title={`NPD APP – Parameters (${tab})`}
        rows={rows}
        columns={columns}
        detailColumns={columns}
        searchPlaceholder="Search field or formula…"
        titleOf={(row) => `${row.field}`}
        // Owner 12-Dec-2026: click = details; Admin double-clicks a field row to edit it.
        onRowDoubleClick={isAdmin ? (row: any) => { const key = String(row.id || "").startsWith(`${tab}-as-`) ? "" : String(row.id || "").slice(tab.length + 1); if (key) setEditingFormula(key); } : undefined}
      />
    </div>
  );
}

export default NpdAppParameters;
