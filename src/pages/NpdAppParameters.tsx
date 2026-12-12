import React, { useMemo, useState } from "react";
import { NpdAppList, type NpdAppColumn } from "../components/NpdAppList";
import type { NpdField } from "../components/NpdAppForm";
import { BOX_TYPES, TAKE_UP, npdFields, partFields } from "./NpdApp";
import NPD_APP_SOURCE from "./NpdApp.tsx?raw";
import { extractFieldRules } from "../lib/npdAppFormulaText";
import { APPSHEET_COLUMNS, APPSHEET_READ_DATE, type AppSheetColumn } from "./npdAppSheetColumns";

// AppSheet column matched to each app field (owner, 11-Dec-2026: show AppSheet formula / show / editable /
// required / initial value / display name beside each field). Match is by name; ALIAS covers renamed ones.
const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
const ALIAS: Record<string, string> = {
  boxType: "BOX TYPE", customerName: "Company Id", erp: "ERP", lengthId: "Length (ID)", breadthId: "Breadth (ID)",
  calculatedWeightPerBox: "Calculated Weight per Box", printingColour1: "Color Id 1", printingColour2: "Color Id 2", plainBox: "PLAIN BOX",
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
  flapSize: { rule: "3 ply: Breadth OD ÷ 2; 5 ply: Breadth OD ÷ 2 + 1; DIE CUT: 0. Exact (can end in .5); RAPC single box, Reel stay whole numbers; Weight rounded to nearest", change: "Owner 11-Dec: exact flap, as the sheet (686 of 869 rows match)" },
  takeUpFactor: { rule: "From the Take Up table by Flute Type" },
  calculatedBGsm: { rule: "PS-L1 + PS F1 × Take Up + PS L2 + PS F2 × Take Up + PS L3. Whole number" },
  bsKgCm2Calculated: { rule: "Starts at L1×BF/1000 + F1×BF/2000 + L2×BF/1000 + F2×BF/2000 + L3×BF/1000 (PS papers); can be typed over" },
  calculatedWeightPerBox: { rule: "RSC: 2 × (Length OD + Breadth OD + 40) × (2 × Flap + Height OD + 16) × Calculated B GSM ÷ 1,000,000. DIE CUT: Length OD × Breadth OD × GSM ÷ (1,000,000 × Die Cut Ups). Whole number" },
  plainBox: { shown: "Only when no Printing Colour is chosen" },
  printingBlockItemName: { rule: "Item Name + \" Printing Block\"" },
  boxesPerSheetDieCut: { shown: "Only for DIE CUT" },
  manualRapc: { required: "Yes for 2 PLY ROLL", shown: "Only for 2 PLY ROLL" },
  rapcForSingleBox: { rule: "RSC: 2 × Flap + 16 + Height OD; ONE SIDE FLAP: Flap + Height OD + 16; NON - CONVENTIONAL: 2 × (Length OD + Breadth OD) + 66; DIE CUT: blank", change: "Owner 10-Dec: blank for DIE CUT" },
  ups: { rule: "Starts at 2230 ÷ RAPC for single box (rounded down); can be typed over. Blank for DIE CUT", change: "Editable, as AppSheet's initial value" },
  rapc: { rule: "RSC / DIE CUT: (Length OD + Breadth OD) × 2 + 40; ONE SIDE FLAP: (Flap + Height OD) × UPS + 16; NON - CONVENTIONAL: ((Length OD + Breadth OD) × 2 + 50) × UPS + 16; 2 PLY ROLL: Manual RAPC" },
  cuttingWithTrimming: { rule: "ONE SIDE FLAP: (Length ID + 10) × UPS + 16; no Breadth: Length ID; 1 part: (Length ID + Breadth ID) × 2 + Id to Od 2 + 40; 2 parts: Length ID + Breadth ID + Id to Od 2 + 40; DIE CUT: blank", change: "Owner 10-Dec: blank for DIE CUT" },
  cuttingSize: { rule: "NON - CONVENTIONAL: 2 × Flap + Height OD + 20; RSC / DIE CUT / ONE SIDE FLAP: (Length OD + Breadth OD) × 2 + 40" },
  reelSize: { rule: "(2 × Flap + Height OD) × UPS + 16. Blank for DIE CUT", change: "Owner 10-Dec: blank for DIE CUT" },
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

const FIXED: Record<Kind, Array<[string, string]>> = {
  NPD: [
    ["Take Up table", Object.entries(TAKE_UP).map(([flute, value]) => `${flute} ${value}`).join(" · ")],
    ["Id to Od 2", "3 ply 40 · 5 ply 50"],
    ["OD allowance", "3 ply +3 mm · 5 ply +5 mm"],
    ["Reel width for UPS", "2230"],
    ["Allowances", "RAPC +40 · single box +16 · reel +16 · cutting with trimming +40 · NON - CONVENTIONAL +50"],
    ["Box Types", BOX_TYPES.join(" · ")],
  ],
  PHP: [
    ["Take Up table", Object.entries(TAKE_UP).filter(([flute]) => flute !== "B+B").map(([flute, value]) => `${flute} ${value}`).join(" · ")],
    ["RAPC width", "2100 (− 16 trim)"],
    ["Cutting width", "1200 (− 16 trim)"],
    ["Ply add in ups", "3 ply +1 · 5 ply +3"],
    ["Ups limit", "max 5 (cutting: min 1)"],
  ],
  PLATE: [
    ["Take Up table", Object.entries(TAKE_UP).filter(([flute]) => flute !== "B+B").map(([flute, value]) => `${flute} ${value}`).join(" · ")],
    ["RAPC width", "2100 (− 16 trim)"],
    ["Ply add in ups", "3 ply +1 · 5 ply +3"],
    ["Ups limit", "max 5"],
    ["H PLATE", "Ups / RAPC use Breadth (Height is hidden)"],
  ],
};

const typeOf = (field: NpdField) => (field.formula ? "Auto" : field.suggest ? "Starting value (editable)" : field.type === "enum" ? "Dropdown" : field.type === "custom" ? "Child lines" : field.initial ? "Typed (starting value)" : "Typed");

export function NpdAppParameters() {
  const [tab, setTab] = useState<Kind>("NPD");
  const rows = useMemo(() => {
    const fields = tab === "NPD" ? npdFields({ companies: [], npdItems: [], colours: [] }) : partFields({ kind: tab, npdItems: [], rows: [], categories: [] });
    // Exact NPD APP formulas, read from the form's own source and written AppSheet-style (owner, 12-Dec-2026).
    const labelByKey = new Map(fields.map((field) => [field.key, field.label]));
    const exact = extractFieldRules(NPD_APP_SOURCE, tab === "NPD" ? "npdFields" : "partFields", labelByKey, tab === "NPD" ? "" : tab);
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
        appFormula: exact.get(field.key)?.formula || (exact.get(field.key)?.start ? `${exact.get(field.key)?.start}  (starting value, editable)` : ""),
        appShowIf: exact.get(field.key)?.showIf || "Always",
        appRequiredIf: exact.get(field.key)?.required || (field.required === true ? "Yes" : "No"),
        ...appSheetCells(col),
      };
    });
    const sheetOnly = sheetCols.filter((col) => !used.has(col[0])).map((col, index) => ({
      id: `${tab}-as-${col[0]}`, no: appRows.length + index + 1, section: "AppSheet only", field: "", type: "", rule: "", required: "", shown: "", change: "",
      match: "Not in NPD APP form", appFormula: "", appShowIf: "", appRequiredIf: "", ...appSheetCells(col),
    }));
    return [...appRows, ...sheetOnly];
  }, [tab]);
  const columns: NpdAppColumn<any>[] = [
    { key: "no", label: "#" },
    { key: "section", label: "Section" },
    { key: "field", label: "Field" },
    { key: "type", label: "Type" },
    { key: "rule", label: "Formula / rule" },
    { key: "required", label: "Required" },
    { key: "shown", label: "Shown when" },
    { key: "change", label: "Change from AppSheet" },
    { key: "match", label: "Match?" },
    { key: "asName", label: "AppSheet column" },
    { key: "asDisplay", label: "AppSheet Display Name" },
    { key: "asType", label: "AppSheet Type" },
    { key: "appFormula", label: "NPD APP Formula (exact)" },
    { key: "asFormula", label: "AppSheet App Formula" },
    { key: "appShowIf", label: "NPD APP Show If" },
    { key: "asInitial", label: "AppSheet Initial Value" },
    { key: "asShow", label: "AppSheet Show If" },
    { key: "asEdit", label: "AppSheet Editable If" },
    { key: "asRequired", label: "AppSheet Required If" },
    { key: "appRequiredIf", label: "NPD APP Required If" },
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {(["NPD", "PHP", "PLATE"] as Kind[]).map((kind) => (
          <button key={kind} type="button" onClick={() => setTab(kind)} className={`rounded-lg border-2 px-5 py-2 text-sm font-black ${tab === kind ? "border-orange-600 bg-orange-600 text-white" : "border-slate-400 bg-white text-black"}`}>{kind}</button>
        ))}
      </div>
      <div className="rounded-xl border-2 border-slate-300 bg-white p-4">
        <h4 className="mb-2 border-b-2 border-orange-500 pb-1 text-base font-black uppercase text-black">{tab} – fixed numbers</h4>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-[220px_1fr]">
          {FIXED[tab].map(([label, value]) => (
            <React.Fragment key={label}><dt className="font-bold text-black">{label}</dt><dd className="text-black">{value}</dd></React.Fragment>
          ))}
        </dl>
      </div>
      <NpdAppList
        key={tab}
        title={`NPD APP – Parameters (${tab})`}
        rows={rows}
        columns={columns}
        detailColumns={columns}
        searchPlaceholder={`Search field, rule or AppSheet column (AppSheet read ${APPSHEET_READ_DATE})…`}
        titleOf={(row) => `${row.field}`}
      />
    </div>
  );
}

export default NpdAppParameters;
