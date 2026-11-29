import { test } from "node:test";
import assert from "node:assert/strict";
import { activeTemplateForCompany, buildCoaSourceMap, wholeNumber, coaInvoiceChoices, coaJobInvoiceKey, defaultCoaLayout, resolveCoaSourceContext } from "./coa";

const template = (id: string, companyId: string, extra: Record<string, unknown> = {}) => ({
  id, templateKey: companyId, companyId, companyName: companyId, templateName: id, version: 1, status: "Active",
  layout: { ...defaultCoaLayout(), ...extra },
}) as any;

test("picks own template, then a group template, then COMMON", () => {
  const templates = [
    template("common", "COMMON"),
    template("britannia", "abcd40", { applyToCompanyIds: ["abcd41", "abcd45"] }),
    { ...template("draft", "abcd99"), status: "Draft" },
  ];
  assert.equal(activeTemplateForCompany(templates, "abcd40")?.id, "britannia");
  assert.equal(activeTemplateForCompany(templates, "abcd45")?.id, "britannia");
  assert.equal(activeTemplateForCompany(templates, "abcd99")?.id, "common");
});

test("fills standards from the job and NPD item", () => {
  const production = { id: "p1", transactionNo: "JOB/1", itemId: "i1", flute: "B+C", ply: 5, height: 300, l1: 150, f1: 120, l2: 0, f2: 120, l3: 150 } as any;
  const items = [{ id: "i1", csKgStd: 240, bsKgCm2Std: 9, stackHeight: 8, printingColour1: "RED", printingColour2: "BLUE" }];
  const map = buildCoaSourceMap(resolveCoaSourceContext(production, [], [], [], [], [], [], [], [], [], items), "2026-11-17");
  assert.equal(map["standard.boardThickness"], "Min 6.8 mm");
  assert.equal(map["item.csStandard"], "240");
  assert.equal(map["item.colours"], "RED AND BLUE");
  assert.equal(map["production.layerGsm"], "150 / 120 / 120 / 150");
  assert.equal(map["production.height"], "300");
});

test("fills PHP and BS of PHP from the PHP Item Master linked by box ERP", () => {
  const production = { id: "p2", transactionNo: "JOB/2", itemId: "i2", erpCode: "99970015" } as any;
  const items = [{ id: "i2", erp: "99970015" }];
  const phpItems = [
    { erpItemCode: "75010361", masterItemNameErpCode: "11111111", brustingStrengthReq: "5" },
    { erpItemCode: "75010375", masterItemNameErpCode: "99970015", length: 460, breadth: 265, height: 167, noOfPly: 3, brustingStrengthReq: "6" },
  ];
  const map = buildCoaSourceMap(resolveCoaSourceContext(production, [], [], [], [], [], [], [], [], [], items, [], null, phpItems), "2026-11-22");
  assert.equal(map["item.php"], "ERP 75010375 · 460 x 265 x 167 · 3 Ply");
  assert.equal(map["item.bsPhp"], "6");
  const none = buildCoaSourceMap(resolveCoaSourceContext({ ...production, erpCode: "1" }, [], [], [], [], [], [], [], [], [], [], [], null, phpItems));
  assert.equal(none["item.php"], "");
});

test("a job with two invoices offers each invoice with its own quantity for the job", () => {
  const production = { id: "p9", transactionNo: "JOB/9", itemId: "i9" } as any;
  const invoices = [
    { id: "inv2", invoiceNo: "INV-102", date: "2026-11-26" },
    { id: "inv1", invoiceNo: "INV-101", date: "2026-11-23" },
    { id: "inv3", invoiceNo: "INV-103", date: "2026-11-27", status: "Cancelled" },
  ] as any[];
  const lines = [
    { invoiceId: "inv1", loadingSlipId: "s1", itemId: "i9", qty: 4000 },
    { invoiceId: "inv2", loadingSlipId: "s2", itemId: "i9", qty: 1500 },
    { invoiceId: "inv2", loadingSlipId: "s2", itemId: "i9", qty: 500 },
    { invoiceId: "inv3", loadingSlipId: "s2", itemId: "i9", qty: 900 },
    { invoiceId: "inv1", loadingSlipId: "other-job", itemId: "i9", qty: 7777 },
  ] as any[];
  const loading = [{ slip: { id: "s1" }, itemIds: ["i9"] }, { slip: { id: "s2" }, itemIds: ["i9"] }] as any[];
  const context = resolveCoaSourceContext(production, [], [], [], [], invoices, lines, [], [], [], [], loading, null);
  assert.deepEqual(coaInvoiceChoices(context).map((choice) => [choice.invoiceNo, choice.invoiceQty]), [["INV-101", "4000"], ["INV-102", "2000"]]);
});

test("one COA per job + invoice: same key for the picked invoice, the job alone when there is no invoice", () => {
  assert.equal(coaJobInvoiceKey({ productionId: "p9", invoiceNo: "INV-101", headerData: { invoiceId: "inv1" } }), "p9|inv1");
  assert.equal(coaJobInvoiceKey({ productionId: "p9", invoiceNo: " inv-101 " }), "p9|INV-101");
  assert.equal(coaJobInvoiceKey({ productionId: "p9", invoiceNo: "", headerData: {} }), "p9|");
});

test("box dimensions are whole numbers on the COA", () => {
  const production = { id: "p5", transactionNo: "JOB/5", length: "335.00", breadth: "310.00", height: 275.4 } as any;
  const map = buildCoaSourceMap(resolveCoaSourceContext(production, [], [], [], [], [], [], [], [], []), "2026-11-29");
  assert.equal(map["production.length"], "335");
  assert.equal(map["production.breadth"], "310");
  assert.equal(map["production.height"], "275");
  assert.equal(map["production.boxSizeX"], "335 X 310 X 275");
  assert.equal(wholeNumber(""), "");
});

test("Ply of CFB comes from the NPD item, not the job", () => {
  const production = { id: "p6", transactionNo: "JOB/6", itemId: "i6", ply: 5 } as any;
  const map = buildCoaSourceMap(resolveCoaSourceContext(production, [], [], [], [], [], [], [], [], [], [{ id: "i6", ply: "3.00" }]), "2026-11-29");
  assert.equal(map["item.ply"], "3");
  assert.equal(map["production.ply"], "3");
  assert.equal(map["obs.ply"], "3");
  // NPD item not found: the job's own ply.
  const lone = buildCoaSourceMap(resolveCoaSourceContext(production, [], [], [], [], [], [], [], [], [], []), "2026-11-29");
  assert.equal(lone["item.ply"], "5");
});

test("GSM and external dimensions are whole numbers on the COA", () => {
  const production = { id: "p7", transactionNo: "JOB/7", itemId: "i7", gsm: "595.00", l1: "170.00", f1: "170.00", l2: "170.00" } as any;
  const items = [{ id: "i7", gsmLeastCost: "595.40", lengthOd: "341.00", breadthOd: "316.00", heightOd: "281.00" }];
  const map = buildCoaSourceMap(resolveCoaSourceContext(production, [], [], [], [], [], [], [], [], [], items), "2026-11-29");
  assert.equal(map["production.gsm"], "595");
  assert.equal(map["item.compositeGsm"], "595");
  assert.equal(map["production.layerGsm"], "170 / 170 / 170");
  assert.equal(map["item.boxSizeOd"], "341 X 316 X 281");
});

test("flute and stitching / gluing come from the NPD item", () => {
  const production = { id: "p8", transactionNo: "JOB/8", itemId: "i8", flute: "C" } as any;
  const map = buildCoaSourceMap(resolveCoaSourceContext(production, [], [], [], [], [], [], [], [], [], [{ id: "i8", raw: { fluteType: "B", stitchingGluing: "Glued" } }]), "2026-11-29");
  assert.equal(map["production.flute"], "B");
  assert.equal(map["item.jointType"], "GLUED");
  const noNpdFlute = buildCoaSourceMap(resolveCoaSourceContext(production, [], [], [], [], [], [], [], [], [], [{ id: "i8" }]), "2026-11-29");
  assert.equal(noNpdFlute["production.flute"], "C");
});
