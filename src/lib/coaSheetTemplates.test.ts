import { test } from "node:test";
import assert from "node:assert/strict";
import { coaSheetTemplates } from "./coaSheetTemplates";
import { applyCoaParameterMarks, lockFluteFixedCells, lockMetReadings, buildInitialCellValues, coaColoursText, evaluateCoaAutoRule } from "./coa";

const source: Record<string, string> = {
  jobNo: "J/1", "production.length": "547.00", "production.breadth": "397.00", "production.height": "477.00",
  "production.ply": "3", "production.flute": "A", "item.csStandard": "200", "item.bsStandard": "6", "item.compositeGsm": "525",
};

test("every sheet tab has a template whose rows fit 9 columns", () => {
  const all = coaSheetTemplates();
  assert.equal(Object.keys(all).length, 16);
  for (const [name, layout] of Object.entries(all)) {
    for (const row of [...layout.metadataRows, ...layout.parameterRows, ...layout.footerRows]) {
      const width = row.cells.reduce((sum, cell) => sum + (cell.colSpan || 1), 0);
      assert.equal(width, 9, `${name} row ${row.id} spans ${width}`);
    }
    const ids = [...layout.metadataRows, ...layout.parameterRows, ...layout.footerRows].flatMap((row) => row.cells.map((cell) => cell.id));
    assert.equal(new Set(ids).size, ids.length, `${name} has duplicate cell ids`);
  }
});

test("observations come from readings; nothing is generated", () => {
  const readings = {
    ...source, "pdi.lengthId": "548", "pdi.widthId": "396", "pdi.heightId": "479", "pdi.csAchieved": "236", "printing.csAchieved": "231",
    "pdi.gsmAchieved": "530", "printing.bsAchieved": "6.7", "boardline.moisture": "8", "boardline.typeOfFlute": "A",
    "pdi.printingColorCheck": "OK", "pdi.printingArtworkCheck": "OK",
  };
  const values = buildInitialCellValues(coaSheetTemplates()["Britannia / ITC"], readings);
  assert.deepEqual(["p8-o1", "p8-o2", "p8-o3"].map((id) => values[id].value), ["548", "396", "479"]);
  assert.equal(values["p10-o"].value, "525");                    // composite GSM: same as the NPD standard (editable)
  assert.deepEqual(["p12-o1", "p12-o2", "p12-o3"].map((id) => values[id].value), ["236", "231", ""]);
  assert.equal(values["p17-o1"].value, "8");
  assert.equal(values["p18-o1"].value, "6.7");
  assert.equal(values["p14-o"].value, "A");
  assert.equal(values["p1-o"].value, "AS PER STANDARD");
  // Flutes / 30 cm is fixed by the machine for the item's flute (A = 35); flute height has no reading: left for QC to type.
  assert.equal(values["p15-o"].value, "35"); assert.equal(values["p16-o"].value, "");
  const empty = buildInitialCellValues(coaSheetTemplates()["Britannia / ITC"], source);
  for (const id of ["p8-o1", "p12-o1", "p17-o1", "p18-o1"]) assert.equal(empty[id].value, "", id);
});

test("test-result layout: remark is OK / NOT OK from the check", () => {
  const values = buildInitialCellValues(coaSheetTemplates()["Carlsberg"], { ...source, "pdi.csAchieved": "150", "boardline.moisture": "8" });
  const rowOf = (label: string) => coaSheetTemplates()["Carlsberg"].parameterRows.find((row) => row.cells[0].label === label)!;
  const cs = rowOf("Compression strength");
  assert.equal(values[cs.cells.find((c) => c.id.endsWith("-o"))!.id].value, "150");
  assert.equal(values[cs.cells.find((c) => c.id.endsWith("-r"))!.id].value, "NOT OK"); // 150 < 200
});

test("rules: copy works; generated-number rules give nothing", () => {
  const valueOf = (id: string) => ({ s: "B+C", n: "abc" } as Record<string, string>)[id] || "";
  assert.equal(evaluateCoaAutoRule({ copy: "s" }, valueOf, "x"), "B+C");
  assert.equal(evaluateCoaAutoRule({ byValueOf: "s", decimals: 2, ranges: { "B+C": [7, 7.3] } }, valueOf, "x"), "");
  assert.equal(evaluateCoaAutoRule({ min: 1, max: 2 }, valueOf, "x"), "");
});

// Templates saved from the Template Master use plain ids (s-12, c-13): columns come from the header row.
test("templates built in the Template Master: header columns, template bindings kept", () => {
  const st = (id: string, label: string, colSpan = 1) => ({ id, label, kind: "static", inputType: "text", colSpan }) as any;
  const inp = (id: string, extra: Record<string, unknown> = {}, colSpan = 3) => ({ id, label: "", kind: "input", inputType: "text", colSpan, ...extra }) as any;
  const layout: any = {
    title: "COA", columns: 9, metadataRows: [], footerRows: [],
    parameterRows: [
      { id: "h", cells: [st("s-1", "SL. NO."), st("s-2", "PARAMETERS", 2), st("s-3", "STANDARD", 3), st("s-4", "OBSERVATION", 3)] },
      { id: "r1", cells: [st("s-5", "1"), st("s-6", "COLOUR OF THE CBB", 2), inp("c-7", { defaultValue: "AS PER STANDARD" }), inp("c-8")] },
      { id: "r2", cells: [st("s-9", "2"), st("s-10", "INTERNAL BOX DIMENSION (LXBXH) (MM) (+-3 MM)", 2),
        inp("c-11", { binding: "production.length" }, 1), inp("c-12", { binding: "production.breadth" }, 1), inp("c-13", { binding: "production.height" }, 1),
        inp("c-14", { binding: "pdi.lengthId" }, 1), inp("c-15", { binding: "pdi.widthId" }, 1), inp("c-16", {}, 1)] },
      { id: "r3", cells: [st("s-17", "3"), st("s-18", "FLUTE HEIGHT (MM)", 2), inp("c-19", { defaultValue: "4.6(+-0.1)" }), inp("c-20", { defaultValue: "4.7" })] },
      { id: "r4", cells: [st("s-21", "4"), st("s-22", "PLY OF CFB", 2), inp("c-23", { binding: "production.ply" }), inp("c-24")] },
    ],
  };
  const values = buildInitialCellValues(layout, { ...source, "pdi.lengthId": "548", "pdi.widthId": "396", "pdi.heightId": "479", "pdi.printingColorCheck": "OK" });
  assert.equal(values["c-8"].value, "AS PER STANDARD");          // PDI colour check OK
  assert.deepEqual(["c-14", "c-15", "c-16"].map((id) => values[id].value), ["548", "396", "479"]); // height filled from PDI
  assert.equal(values["c-20"].value, "");                         // fixed "4.7" removed: typed by QC
  assert.equal(values["c-24"].value, "3");                        // ply = standard (NPD ply)
});

test("a reading saved as 0 counts as not measured", () => {
  const values = buildInitialCellValues(coaSheetTemplates()["Britannia / ITC"], { ...source, "boardline.moisture": "0.00", "pdi.csAchieved": "00", "printing.csAchieved": "231" });
  assert.equal(values["p17-o1"].value, "");
  assert.deepEqual(["p12-o1", "p12-o2"].map((id) => values[id].value), ["", "231"]);
});

test("joint width and flap gap come from the PDI (mm); a 0 mm flap gap is kept", () => {
  const values = buildInitialCellValues(coaSheetTemplates()["COMMON COA"], { ...source, "pdi.jointWidthMm": "30", "pdi.flapGapMm": "0" });
  const rows = coaSheetTemplates()["COMMON COA"].parameterRows;
  const obsOf = (label: string) => values[rows.find((row) => row.cells[1]?.label === label)!.cells.find((cell) => /-o\d?$/.test(cell.id))!.id].value;
  assert.equal(obsOf("Manufacturing Joint Width"), "30");
  assert.equal(obsOf("Gap between closing Flap"), "0");
});

test("Colour of Printing: standard = NPD colours, observation = the same value, PDI has no role", () => {
  const st = (id: string, label: string, colSpan = 1) => ({ id, label, kind: "static", inputType: "text", colSpan }) as any;
  const inp = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: "", kind: "input", inputType: "text", colSpan: 3, ...extra }) as any;
  // The template cells carry a typed standard and a PDI source: both are ignored for this parameter.
  const layout: any = { title: "COA", columns: 9, metadataRows: [], footerRows: [], parameterRows: [
    { id: "h", cells: [st("s-1", "SL. NO."), st("s-2", "PARAMETERS", 2), st("s-3", "STANDARD", 3), st("s-4", "OBSERVATION", 3)] },
    { id: "r", cells: [st("s-5", "1"), st("s-6", "COLOUR OF PRINTING", 2), inp("c-7", { defaultValue: "AS PER STANDARD" }), inp("c-8", { binding: "pdi.printingColorCheck" })] },
  ] };
  for (const check of ["OK", "NOT OK", ""]) {
    const values = buildInitialCellValues(layout, { "item.colours": "GREEN AND BLACK", "pdi.printingColorCheck": check });
    assert.equal(values["c-7"].value, "GREEN AND BLACK");
    assert.equal(values["c-8"].value, "GREEN AND BLACK");
  }
  // Item without a printing colour: both blank.
  const blank = buildInitialCellValues(layout, { "item.colours": "", "pdi.printingColorCheck": "OK" });
  assert.equal(blank["c-7"].value, "");
  assert.equal(blank["c-8"].value, "");
  // New COA: both cells locked and bold; the label cell is untouched.
  const marked = applyCoaParameterMarks(layout).parameterRows[1].cells;
  assert.deepEqual(marked.map((cell: any) => [Boolean(cell.locked), Boolean(cell.bold)]), [[false, false], [false, false], [true, true], [true, true]]);
});

test("printing colours text: capitals, joined with AND, blanks skipped", () => {
  assert.equal(coaColoursText(["Red", ""]), "RED");
  assert.equal(coaColoursText(["Red", "blue"]), "RED AND BLUE");
  assert.equal(coaColoursText(["Red", "Blue", "Black"]), "RED, BLUE AND BLACK");
  assert.equal(coaColoursText(["", null, "-", "NA"]), "");
  assert.equal(coaColoursText([" pantone  485 c ", "Pantone 485 C"]), "PANTONE 485 C");
});

test("Compression Strength: a PDI reading that meets the standard is locked, one below it stays editable", () => {
  const st = (id: string, label: string, colSpan = 1) => ({ id, label, kind: "static", inputType: "text", colSpan }) as any;
  const inp = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: "", kind: "input", inputType: "text", colSpan: 3, ...extra }) as any;
  const layout: any = { title: "COA", columns: 9, metadataRows: [], footerRows: [], parameterRows: [
    { id: "h", cells: [st("s-1", "SL. NO."), st("s-2", "PARAMETERS", 2), st("s-3", "STANDARD", 3), st("s-4", "OBSERVATION", 3)] },
    { id: "r", cells: [st("s-5", "1"), st("s-6", "COMPRESSION STRENGTH (KGF)", 2), inp("c-7", { binding: "item.csStandard" }), inp("c-8")] },
  ] };
  const lockedFor = (reading: string) => {
    const values = buildInitialCellValues(layout, { "item.csStandard": "245", "pdi.csAchieved": reading });
    return [values["c-8"].value, Boolean(lockMetReadings(layout, values).parameterRows[1].cells[3].locked)];
  };
  assert.deepEqual(lockedFor("345"), ["345", true]);   // above the standard: shown, locked
  assert.deepEqual(lockedFor("245"), ["245", true]);   // equal: locked
  assert.deepEqual(lockedFor("230"), ["230", false]);  // below: shown, editable
  assert.deepEqual(lockedFor(""), ["", false]);        // no reading: editable
});

test("External Dimension: standard = NPD outer size, observation = the same value", () => {
  const st = (id: string, label: string, colSpan = 1) => ({ id, label, kind: "static", inputType: "text", colSpan }) as any;
  const inp = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: "", kind: "input", inputType: "text", colSpan: 3, ...extra }) as any;
  const layout: any = { title: "COA", columns: 9, metadataRows: [], footerRows: [], parameterRows: [
    { id: "h", cells: [st("s-1", "SL. NO."), st("s-2", "PARAMETERS", 2), st("s-3", "STANDARD", 3), st("s-4", "OBSERVATION", 3)] },
    { id: "r", cells: [st("s-5", "1"), st("s-6", "EXTERNAL DIMENSION (L*W*H)", 2), inp("c-7"), inp("c-8")] },
  ] };
  const values = buildInitialCellValues(layout, { "item.boxSizeOd": "341 X 316 X 281" });
  assert.equal(values["c-7"].value, "341 X 316 X 281");
  assert.equal(values["c-8"].value, "341 X 316 X 281");
});

test("Type of Flute and Staple / Glued: standard from NPD, observation the same; glued falls back to the template wording", () => {
  const st = (id: string, label: string, colSpan = 1) => ({ id, label, kind: "static", inputType: "text", colSpan }) as any;
  const inp = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: "", kind: "input", inputType: "text", colSpan: 3, ...extra }) as any;
  const layout: any = { title: "COA", columns: 9, metadataRows: [], footerRows: [], parameterRows: [
    { id: "h", cells: [st("s-1", "SL. NO."), st("s-2", "PARAMETERS", 2), st("s-3", "STANDARD", 3), st("s-4", "OBSERVATION", 3)] },
    { id: "r1", cells: [st("s-5", "1"), st("s-6", "TYPE OF FLUTE", 2), inp("c-7", { binding: "production.flute" }), inp("c-8", { binding: "boardline.typeOfFlute" })] },
    { id: "r2", cells: [st("s-9", "2"), st("s-10", "STAPLE/GLUED", 2), inp("c-11", { defaultValue: "GLUED" }), inp("c-12")] },
  ] };
  const withNpd = buildInitialCellValues(layout, { "production.flute": "B", "boardline.typeOfFlute": "C", "item.jointType": "STITCHED" });
  assert.deepEqual(["c-7", "c-8", "c-11", "c-12"].map((id) => withNpd[id].value), ["B", "B", "STITCHED", "STITCHED"]);
  const noJoint = buildInitialCellValues(layout, { "production.flute": "B", "item.jointType": "" });
  assert.deepEqual(["c-11", "c-12"].map((id) => noJoint[id].value), ["GLUED", "GLUED"]);
});

test("BS of CFB: a reading that meets the standard is locked, one below it stays editable", () => {
  const st = (id: string, label: string, colSpan = 1) => ({ id, label, kind: "static", inputType: "text", colSpan }) as any;
  const inp = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: "", kind: "input", inputType: "text", colSpan: 3, ...extra }) as any;
  const layout: any = { title: "COA", columns: 9, metadataRows: [], footerRows: [], parameterRows: [
    { id: "h", cells: [st("s-1", "SL. NO."), st("s-2", "PARAMETERS", 2), st("s-3", "STANDARD", 3), st("s-4", "OBSERVATION", 3)] },
    { id: "r", cells: [st("s-5", "1"), st("s-6", "BS OF CFB (KG/CM2)", 2), inp("c-7", { binding: "item.bsStandard" }), inp("c-8")] },
  ] };
  const lockedFor = (reading: string) => { const values = buildInitialCellValues(layout, { "item.bsStandard": "9", "printing.bsAchieved": reading }); return Boolean(lockMetReadings(layout, values).parameterRows[1].cells[3].locked); };
  assert.equal(lockedFor("9.6"), true);
  assert.equal(lockedFor("8.4"), false);
});

test("Number of flutes: fixed by the NPD flute (A 30-36 / 35, C 35-42 / 40); other flutes keep the template and are typed", () => {
  const st = (id: string, label: string, colSpan = 1) => ({ id, label, kind: "static", inputType: "text", colSpan }) as any;
  const inp = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: "", kind: "input", inputType: "text", colSpan: 3, ...extra }) as any;
  const layout: any = { title: "COA", columns: 9, metadataRows: [], footerRows: [], parameterRows: [
    { id: "h", cells: [st("s-1", "SL. NO."), st("s-2", "PARAMETERS", 2), st("s-3", "STANDARD", 3), st("s-4", "OBSERVATION", 3)] },
    { id: "r", cells: [st("s-5", "1"), st("s-6", "NUMBER OF FLUTES / 30CM (BROAD FLUTE/NARRO FLUTE)", 2), inp("c-7", { defaultValue: "35 (+-3)" }), inp("c-8")] },
  ] };
  const forFlute = (flute: string) => {
    const values = buildInitialCellValues(layout, { "production.flute": flute });
    const cells = lockFluteFixedCells(layout, flute).parameterRows[1].cells;
    return [values["c-7"].value, values["c-8"].value, Boolean(cells[2].locked), Boolean(cells[3].locked)];
  };
  assert.deepEqual(forFlute("A"), ["30-36", "35", true, true]);
  assert.deepEqual(forFlute("C"), ["35-42", "40", true, true]);
  assert.deepEqual(forFlute("B"), ["35 (+-3)", "", false, false]);
});

test("Board Thickness: Boardline QC reading, else the Printing QC reading; standard by flute", () => {
  const st = (id: string, label: string, colSpan = 1) => ({ id, label, kind: "static", inputType: "text", colSpan }) as any;
  const inp = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: "", kind: "input", inputType: "text", colSpan: 3, ...extra }) as any;
  const layout: any = { title: "COA", columns: 9, metadataRows: [], footerRows: [], parameterRows: [
    { id: "h", cells: [st("s-1", "SL. NO."), st("s-2", "PARAMETERS", 2), st("s-3", "STANDARD", 3), st("s-4", "OBSERVATION", 3)] },
    { id: "r", cells: [st("s-5", "1"), st("s-6", "BOARD THICKNESS", 2), inp("c-7"), inp("c-8")] },
  ] };
  const obs = (extra: Record<string, string>) => { const v = buildInitialCellValues(layout, { "production.flute": "B+C", ...extra }); return [v["c-7"].value, v["c-8"].value]; };
  assert.deepEqual(obs({ "boardline.boardThickness": "6.9", "printing.boardThickness": "7.1" }), ["Min 6.8 mm", "6.9"]);
  assert.deepEqual(obs({ "boardline.boardThickness": "", "printing.boardThickness": "7.1" }), ["Min 6.8 mm", "7.1"]);
  assert.deepEqual(obs({}), ["Min 6.8 mm", ""]);
  assert.equal(buildInitialCellValues(layout, { "production.flute": "B+A" })["c-7"].value, "Min 7.6 mm");
});

test("Flute Height and Flute %: standard by the NPD flute; height from the thickness readings, % the same as standard", () => {
  const st = (id: string, label: string, colSpan = 1) => ({ id, label, kind: "static", inputType: "text", colSpan }) as any;
  const inp = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: "", kind: "input", inputType: "text", colSpan: 3, ...extra }) as any;
  const layout: any = { title: "COA", columns: 9, metadataRows: [], footerRows: [], parameterRows: [
    { id: "h", cells: [st("s-1", "SL. NO."), st("s-2", "PARAMETERS", 2), st("s-3", "STANDARD", 3), st("s-4", "OBSERVATION", 3)] },
    { id: "r1", cells: [st("s-5", "1"), st("s-6", "FLUTE HEIGHT (MM)", 2), inp("c-7", { defaultValue: "4.6(+-0.1)" }), inp("c-8")] },
    { id: "r2", cells: [st("s-9", "2"), st("s-10", "FLUTE %", 2), inp("c-11", { defaultValue: "50" }), inp("c-12")] },
  ] };
  const run = (source: Record<string, string>) => {
    const values = buildInitialCellValues(layout, source);
    const cells = lockFluteFixedCells(lockMetReadings(layout, values), source["production.flute"]).parameterRows;
    return { std: values["c-7"].value, obs: values["c-8"].value, obsLocked: Boolean(cells[1].cells[3].locked), pct: [values["c-11"].value, values["c-12"].value], pctLocked: Boolean(cells[2].cells[3].locked) };
  };
  // All readings meet the minimum: the first is shown and frozen.
  assert.deepEqual(run({ "production.flute": "B+C", "boardline.boardThickness": "6.9", "printing.boardThickness": "7.0", "printing.boardThicknessBefore": "7.2" }), { std: "Min 6.8 mm", obs: "6.9", obsLocked: true, pct: ["50", "50"], pctLocked: false });
  // One reading is below the minimum: the lowest is shown and stays editable.
  const low = run({ "production.flute": "B+A", "boardline.boardThickness": "7.7", "printing.boardThickness": "7.3", "printing.boardThicknessBefore": "7.5" });
  assert.deepEqual([low.std, low.obs, low.obsLocked], ["Min 7.6 mm", "7.3", false]);
  // No reading: blank, typed by QC.
  assert.deepEqual([run({ "production.flute": "C" }).obs, run({ "production.flute": "C" }).obsLocked], ["", false]);
  // Flute %: by flute, observation the same, both frozen.
  assert.deepEqual([run({ "production.flute": "C" }).pct, run({ "production.flute": "C" }).pctLocked], [["42%", "42%"], true]);
  assert.deepEqual(run({ "production.flute": "B" }).pct, ["35%", "35%"]);
});

test("Composite GSM: standard from NPD, observation is the PDI GSM Achieved and stays editable", () => {
  const st = (id: string, label: string, colSpan = 1) => ({ id, label, kind: "static", inputType: "text", colSpan }) as any;
  const inp = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: "", kind: "input", inputType: "text", colSpan: 3, ...extra }) as any;
  const layout: any = { title: "COA", columns: 9, metadataRows: [], footerRows: [], parameterRows: [
    { id: "h", cells: [st("s-1", "SL. NO."), st("s-2", "PARAMETERS", 2), st("s-3", "STANDARD", 3), st("s-4", "OBSERVATION", 3)] },
    { id: "r", cells: [st("s-5", "1"), st("s-6", "COMPOSITE GSM (+- 3%) (g)", 2), inp("c-7", { binding: "item.compositeGsm" }), inp("c-8", { binding: "pdi.gsmAchieved" })] },
  ] };
  const values = buildInitialCellValues(layout, { "item.compositeGsm": "595", "pdi.gsmAchieved": "602" });
  assert.deepEqual([values["c-7"].value, values["c-8"].value], ["595", "602"]);
  const unbound: any = { ...layout, parameterRows: [layout.parameterRows[0], { id: "r", cells: [st("s-5", "1"), st("s-6", "COMPOSITE GSM (+- 3%) (g)", 2), inp("c-7", { binding: "item.compositeGsm" }), inp("c-8")] }] };
  assert.equal(buildInitialCellValues(unbound, { "item.compositeGsm": "595", "boardline.bgsmAchieved": "607", "pdi.gsmAchieved": "602" })["c-8"].value, "607");
  assert.equal(buildInitialCellValues(unbound, { "item.compositeGsm": "595", "pdi.gsmAchieved": "602" })["c-8"].value, "602");
  assert.equal(buildInitialCellValues(layout, { "item.compositeGsm": "595", "boardline.bgsmAchieved": "607", "pdi.gsmAchieved": "602" })["c-8"].value, "607");
  const noPdi = buildInitialCellValues(layout, { "item.compositeGsm": "595" });
  assert.deepEqual([noPdi["c-7"].value, noPdi["c-8"].value], ["595", ""]);
  const cells = applyCoaParameterMarks(layout).parameterRows[1].cells;
  assert.deepEqual([Boolean(cells[2].locked), Boolean(cells[3].locked)], [true, false]);
});

test("Individual Layer GSM: standard from NPD, observation starts as the standard and stays editable", () => {
  const st = (id: string, label: string, colSpan = 1) => ({ id, label, kind: "static", inputType: "text", colSpan }) as any;
  const inp = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: "", kind: "input", inputType: "text", colSpan: 3, ...extra }) as any;
  const layout: any = { title: "COA", columns: 9, metadataRows: [], footerRows: [], parameterRows: [
    { id: "h", cells: [st("s-1", "SL. NO."), st("s-2", "PARAMETERS", 2), st("s-3", "STANDARD", 3), st("s-4", "OBSERVATION", 3)] },
    { id: "r", cells: [st("s-5", "1"), st("s-6", "INDIVIDUAL LAYER GSM (Gm)", 2), inp("c-7", { defaultValue: "ALL 150" }), inp("c-8")] },
  ] };
  const values = buildInitialCellValues(layout, { "production.layerGsm": "170 / 170 / 170" });
  assert.deepEqual([values["c-7"].value, values["c-8"].value], ["170 / 170 / 170", "170 / 170 / 170"]);
  const cells = applyCoaParameterMarks(layout).parameterRows[1].cells;
  assert.deepEqual([Boolean(cells[2].locked), Boolean(cells[3].locked)], [true, false]);
});
