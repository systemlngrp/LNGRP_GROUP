// Owner, 21-Dec-2026: New Spec card laid out exactly like the "NEW SPEC SHEET" tab of the Google Sheet
// (same 13 columns A–M, merged boxes, colours and relative font sizes).
import { specialRemarksBg } from "../lib/specRemarksColor";
import React from "react";
import { computeSpec, type SpecParams } from "../lib/specFormulas";

type Row = Record<string, any>;
const txt = (v: unknown) => String(v ?? "").trim();
const pick = (row: Row | null | undefined, ...keys: string[]) => {
  for (const k of keys) { const v = row?.[k]; if (v !== null && v !== undefined && String(v).trim() !== "") return txt(v); }
  return "";
};
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : NaN; };
const fmt = (n: number, d = 3) => (Number.isFinite(n) ? n.toFixed(d).replace(/\.?0+$/, "") : "");

// Column widths of A..M in the sheet (pixels).
const COLS = [100, 169, 100, 35, 111, 75, 44, 117, 160, 139, 106, 88, 119];
// Row heights of rows 1..44 in the sheet (pixels), scaled down below.
const ROWS = [200, 54, 35, 21, 21, 21, 53, 49, 21, 21, 53, 38, 31, 39, 37, 33, 21, 21, 21, 21, 21, 12, 21, 48, 37, 36, 21, 37, 50, 21, 41, 21, 40, 34, 34, 21, 33, 46, 21, 21, 21, 54, 63, 43];

type C = { r: number; c: number; rs?: number; cs?: number; t?: React.ReactNode; bg?: string; fg?: string; fs?: number; al?: "left" | "center" | "right"; fill?: boolean };

// Owner, 24-Dec-2026: printing colour cells take the colour itself (blank -> white).
const COLOUR_HEX: Record<string, string> = { red: "#e00000", blue: "#1f4fd8", "dark blue": "#0b2d8a", "royal blue": "#2747c9", "sky blue": "#5ec2f2", "light blue": "#9fd3f5", navy: "#0b1f5c", green: "#1e9b3c", "dark green": "#0d5c22", "light green": "#8fd18f", black: "#000000", white: "#ffffff", yellow: "#ffeb00", orange: "#ff8a00", brown: "#7a4a14", maroon: "#7a0f1c", pink: "#ff7fb4", magenta: "#d6007e", purple: "#7b2fa8", violet: "#7f3fbf", grey: "#8a8a8a", gray: "#8a8a8a", golden: "#d4a017", gold: "#d4a017", silver: "#c0c0c0", cyan: "#00b7d8" };
const colourBg = (name: unknown) => { const key = String(name ?? "").trim().toLowerCase(); if (!key) return "#ffffff"; if (COLOUR_HEX[key]) return COLOUR_HEX[key]; const word = Object.keys(COLOUR_HEX).sort((a, b) => b.length - a.length).find((k) => key.includes(k)); return word ? COLOUR_HEX[word] : "#ffffff"; };
const colourFg = (name: unknown) => { const hex = colourBg(name).slice(1); const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)); return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#000000" : "#ffffff"; };
export function SheetSpecCard({ canPrint = true, phpRemark, onPhpRemarkChange, onPhpRemarkSave, qtyPerBundle, onQtyPerBundleChange, onQtyPerBundleSave, npd, php, plate, phps, plates, flapGap, onFlapGapChange, preparedBy, captureRef, fileNo, sampleNo, specialRemarks, onRemarksChange, onRemarksSave, remarksStatus, approvedBy, logoUrl, params }: { canPrint?: boolean; phpRemark?: string; onPhpRemarkChange?: (v: string) => void; onPhpRemarkSave?: () => void; qtyPerBundle?: string; onQtyPerBundleChange?: (v: string) => void; onQtyPerBundleSave?: () => void; params?: SpecParams; phps?: Row[]; plates?: Row[]; flapGap?: string; onFlapGapChange?: (v: string) => void; preparedBy?: string; captureRef?: React.Ref<HTMLDivElement>; npd: Row; php?: Row | null; plate?: Row | null; fileNo: string; sampleNo: string; specialRemarks: string; onRemarksChange: (v: string) => void; onRemarksSave: () => void; remarksStatus?: string; approvedBy: string; logoUrl?: string }) {
  const erp = pick(npd, "erp");
  const linkCell = (label: string, url: string) => url ? <a href={url} target="_blank" rel="noreferrer" data-pdf-link={url} className="text-blue-700 underline">{label}</a> : <span className="text-slate-400">{label}: -</span>;
  const k = computeSpec({ ...npd, flapGap: flapGap ?? "" }, params);
  const r0 = (x: number) => (x ? fmt(x, 1) : "");
  const reelMm = num(pick(npd, "reelSize", "deckleSize"));
  const reelCm = Number.isFinite(reelMm) && reelMm ? reelMm / 10 : NaN;
  const rate = num(pick(npd, "rate"));
  const boxWt = num(pick(npd, "calculatedWeightPerBox", "standardWeightGms"));
  const ups = num(pick(npd, "ups", "noOfUps"));
  const c1 = pick(npd, "printingColour1"), c2raw = pick(npd, "printingColour2"), c3 = pick(npd, "printingColour3");
  const c2 = c2raw && c3 ? `${c2raw} / ${c3}` : c2raw || c3;
  const plateList = (plates && plates.length ? plates : plate ? [plate] : []) as Row[];
  const phpList = (phps && phps.length ? phps : php ? [php] : []) as Row[];
  const slots: Array<{ label: string; p: Row | null }> = ["V PLATE", "H PLATE", "Z PLATE", "U PLATE", "C PLATE", "GAP FILLER", "2 PLY LINER"].map((label) => ({ label, p: null }));
  // Owner, 26-Dec-2026: plate type comes from Type of Plate, else the Plate item's Category (V PLATE, H PLATE…).
  const typeOf = (p: Row) => (pick(p, "typeOfPlate") || pick(p, "category")).toUpperCase();
  const extra: Row[] = [];
  for (const p of plateList) {
    const t = typeOf(p);
    const slot = t ? slots.find((x) => !x.p && (x.label === t || x.label.startsWith(t.split(" ")[0] + " ") || x.label === t + " PLATE")) : undefined;
    if (slot) slot.p = p; else extra.push(p);
  }
  for (const p of extra) { const slot = slots.find((x) => !x.p); if (slot) { slot.p = p; slot.label = typeOf(p) || "PLATE"; } else slots.push({ label: typeOf(p) || "PLATE", p }); }
  const creaserPlate = (name: string) => plateList.find((p) => typeOf(p).startsWith(name)) || null;
  const issueDate = new Date().toLocaleDateString("en-GB");

  const L = "#d9d1e9"; // label lilac
  const cells: C[] = [
    // Header
    { r: 1, c: 0, t: "FILE NO.-", bg: "#fff1cc", fs: 27 },
    { r: 1, c: 1, t: fileNo || "-", bg: "#d9ead3", fg: "#0000ff", fs: 32 },
    { r: 1, c: 2, cs: 6, t: <div className="flex h-full flex-col items-center justify-center gap-1"><img src="/spec/logo.jpg" alt="Laxmi Narayan" style={{ maxHeight: 92 }} className="object-contain" /><span>LAXMINARAYAN CORRUGATED BOARDS LLP.</span></div>, fs: 15 },
    { r: 1, c: 8, t: "Special Remarks", bg: "#fff1cc", fs: 18 },
    { r: 1, c: 9, cs: 4, t: <div className="flex h-full w-full flex-col gap-1"><textarea data-pdf-fs="22" value={specialRemarks} onChange={(e) => onRemarksChange(e.target.value)} placeholder="Type special remarks" className="min-h-20 w-full flex-1 resize-y rounded border border-slate-500 bg-transparent p-1 text-[22px] font-bold leading-tight text-black placeholder:text-slate-600" /><div data-no-pdf="1" className="flex items-center justify-end gap-2 text-xs"><span className="font-semibold text-slate-600">{remarksStatus}</span><button type="button" onClick={onRemarksSave} className="rounded bg-cyan-700 px-3 py-1 font-bold text-white">Save</button></div></div>, bg: specialRemarksBg(specialRemarks), fs: 14 },
    { r: 2, c: 0, cs: 2, t: <span>Sample No.- <span style={{ color: "#0000ff" }}>{sampleNo || ""}</span></span>, bg: "#fff1cc", fs: 18, al: "left" },
    { r: 2, c: 2, cs: 3, t: "ERP-", fs: 30 },
    { r: 2, c: 5, cs: 3, t: erp, fg: "#3c4043", fs: 30 },
    { r: 2, c: 8, t: "ISSUE DATE :", bg: "#fff1cc", fs: 15 },
    { r: 2, c: 9, cs: 4, t: issueDate, bg: "#fff1cc", fs: 18 },
    { r: 3, c: 0, cs: 2, t: "Item Status", bg: "#fff1cc", fs: 15 },
    { r: 3, c: 2, t: pick(npd, "status", "active") || "Active", bg: "#00ff00", fs: 16 },
    // Owner, 24-Dec-2026: Item Status label + Print Artwork (NPD url) and Print Spec Card (NPD artworkUpload) buttons.
    { r: 3, c: 3, cs: 5, t: (() => {
      const link = (v: string) => (/^https?:\/\//i.test(v) ? v : "");
      const art = link(pick(npd, "url")), card = link(pick(npd, "artworkUpload", "artwork"));
      const b = (label: string, href: string) => !canPrint
        ? <span className="rounded bg-slate-300 px-3 py-1 text-slate-600" style={{ fontSize: 13 }} title="No permission to download or print specs">{label}</span>
        : href
        ? <a href={href} target="_blank" rel="noreferrer" data-pdf-link={href} className="rounded bg-indigo-700 px-3 py-1 text-white no-underline" style={{ fontSize: 13 }}>{label}</a>
        : <span className="rounded bg-slate-300 px-3 py-1 text-slate-600" style={{ fontSize: 13 }}>{label} – not added</span>;
      return <div className="flex w-full items-center justify-center gap-3">{b("Print Artwork", art)}{b("Print Spec Card", card)}</div>;
    })(), fs: 13 },
    { r: 3, c: 8, cs: 4, t: "Rev.No/Date - 01/25.02.26", fs: 14, al: "right" },
    { r: 3, c: 12, t: "" },
    { r: 4, c: 0, cs: 13, t: "", bg: "#000000" },
    { r: 5, c: 0, cs: 13, t: "SPECIFICATION SHEET - CFB", bg: "#ffff00", fs: 30 },
    // Specification
    { r: 6, c: 0, cs: 2, t: "ITEM NAME", bg: L, fs: 15 }, { r: 6, c: 2, cs: 5, t: pick(npd, "itemName", "name"), fs: 16 }, { r: 6, c: 7, t: "PARTY NAME", bg: L, fs: 15 }, { r: 6, c: 8, cs: 5, t: pick(npd, "customerName", "customer"), fs: 20 },
    { r: 7, c: 0, cs: 2, t: "BOX DIMENSION (ID)", bg: L, fs: 15 }, { r: 7, c: 2, t: pick(npd, "lengthId"), fs: 30 }, { r: 7, c: 3, cs: 2, t: pick(npd, "breadthId"), fs: 30 }, { r: 7, c: 5, cs: 2, t: pick(npd, "heightId"), fs: 30 },
    { r: 7, c: 7, t: "REEL DECKLE SIZE (Inch)", bg: L, fs: 15 }, { r: 7, c: 8, t: fmt(k.reelInch, 2), fs: 30 }, { r: 7, c: 9, cs: 3, t: "REEL DECKLE SIZE (CM)", bg: "#00ff00", fs: 18 }, { r: 7, c: 12, t: fmt(k.reelCm, 1), bg: "#00ff00", fs: 30 },
    { r: 8, c: 0, cs: 2, t: "ROTARY DIMENSION (OD)", bg: L, fs: 15 }, { r: 8, c: 2, t: r0(k.lo), fs: 30 }, { r: 8, c: 3, cs: 2, t: r0(k.bo), fs: 30 }, { r: 8, c: 5, cs: 2, t: r0(k.ho), fs: 30 },
    { r: 8, c: 7, t: "CUTTING LENGTH", bg: L, fs: 15 }, { r: 8, c: 8, cs: 3, t: r0(k.cutting), fs: 30 }, { r: 8, c: 11, t: "Required Box Wt.", bg: "#f4cccc", fs: 12 }, { r: 8, c: 12, t: k.reqBoxWt.toFixed(3), bg: "#f4cccc", fs: 25 },
    { r: 9, c: 0, cs: 2, t: "NO.OF PLY", bg: L, fs: 15 }, { r: 9, c: 2, cs: 5, t: pick(npd, "ply"), fs: 18 }, { r: 9, c: 7, t: "FLUTING %", bg: L, fs: 15 }, { r: 9, c: 8, t: "B-37%", fs: 12 }, { r: 9, c: 9, t: "A-45%", fs: 12 },
    { r: 9, c: 10, t: Number.isFinite(rate) && k.sheetWt ? (rate / k.sheetWt / 100).toFixed(3) : "", fs: 10 }, { r: 9, c: 11, t: "Cal. Sheet Weight", bg: "#f4cccc", fs: 12 }, { r: 9, c: 12, t: k.sheetWt.toFixed(3), bg: "#f4cccc", fs: 13 },
    { r: 10, c: 0, cs: 2, t: "FLAP", bg: L, fs: 15 }, { r: 10, c: 2, cs: 5, t: k.flap ? String(Math.round(k.flap)) : "", fs: 25 }, { r: 10, c: 7, t: "CREASING TYPE (M/F)", bg: L, fs: 15 }, { r: 10, c: 8, t: pick(npd, "creasingType") || "M/F", fs: 12 },
    { r: 10, c: 9, t: "Glue / Stitch", bg: L, fs: 12 }, { r: 10, c: 10, t: pick(npd, "stitchingGluing"), bg: "#00ffff", fs: 13 }, { r: 10, c: 11, t: "Cal. Box Weight", bg: "#f4cccc", fs: 12 }, { r: 10, c: 12, t: k.boxWt.toFixed(3), bg: "#f4cccc", fs: 13 },
    { r: 11, c: 0, cs: 2, t: "TRIMMING", bg: L, fs: 15 }, { r: 11, c: 2, cs: 5, t: String(params?.trimming ?? 18), fs: 25 }, { r: 11, c: 7, t: "PRINTING COLOUR", bg: L, fs: 15 }, { r: 11, c: 8, t: c1, bg: colourBg(c1), fg: colourFg(c1), fs: 15 }, { r: 11, c: 9, t: c2, bg: colourBg(c2), fg: colourFg(c2), fs: 15 },
    { r: 11, c: 10, cs: 2, t: "NO.OF COLOUR", bg: "#ead1dc", fs: 15 }, { r: 11, c: 12, t: c3 && c2raw ? "3" : c2 ? "2" : c1 ? "1" : "", fs: 19 },
    { r: 12, c: 0, cs: 2, t: "REQUIRED BS", bg: L, fs: 15 }, { r: 12, c: 2, cs: 2, t: pick(npd, "bsKgCm2Std"), fs: 14 }, { r: 12, c: 4, t: "Cal. BS", bg: L, fs: 14 }, { r: 12, c: 5, cs: 2, t: fmt(k.calBs, 2), fs: 14 },
    { r: 12, c: 7, rs: 2, t: "FLUTE", bg: L, fs: 15 }, { r: 12, c: 8, rs: 2, cs: 3, t: pick(npd, "fluteType", "flute"), fs: 36 }, { r: 12, c: 11, rs: 2, t: "Box Type", bg: "#cee1f3", fs: 18 }, { r: 12, c: 12, rs: 2, t: pick(npd, "boxType") || "RSC", bg: "#cee1f3", fs: 19 },
    { r: 13, c: 0, cs: 2, t: "REQUIRED BOARD GSM", bg: L, fs: 15 }, { r: 13, c: 2, cs: 2, t: pick(npd, "standardBGsm"), fs: 14 }, { r: 13, c: 4, t: "Cal. BGSM", bg: L, fs: 14 }, { r: 13, c: 5, cs: 2, t: fmt(k.calBgsm, 1), fs: 18 },
    { r: 14, c: 0, cs: 2, t: "REQUIRED CS", bg: L, fs: 15 }, { r: 14, c: 2, cs: 2, t: pick(npd, "csKgStd"), fs: 25 }, { r: 14, c: 4, t: "TARGET CS", bg: L, fs: 14 }, { r: 14, c: 5, cs: 2, t: fmt(k.targetCs, 1), bg: "#00ff00", fs: 25 },
    { r: 14, c: 7, cs: 2, t: "QTY.PER BUNDLE", bg: L, fs: 12 }, { r: 14, c: 9, t: <input value={qtyPerBundle ?? ""} onChange={(e) => onQtyPerBundleChange?.(e.target.value)} onBlur={() => onQtyPerBundleSave?.()} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onQtyPerBundleSave?.(); } }} placeholder="Enter qty" inputMode="numeric" title="Press Enter to save" className="w-full bg-transparent text-center font-bold outline-none" />, bg: "#ead1dc", fs: 14 }, { r: 14, c: 10, cs: 2, t: "STACK HEIGHT", bg: "#9fc5e7", fs: 14 }, { r: 14, c: 12, t: pick(npd, "stackHeight"), bg: "#ffff00", fs: 14 },
    { r: 15, c: 0, cs: 10, t: "", bg: "#134f5c" }, { r: 15, c: 10, cs: 2, t: "NO OF UPS", bg: L, fs: 20 }, { r: 15, c: 12, t: Number.isFinite(ups) ? String(ups) : "", fs: 20 },
    { r: 16, c: 0, cs: 2, t: "LAYERS", bg: "#c9daf7", fs: 18 }, { r: 16, c: 2, cs: 2, t: "GSM", bg: "#c9daf7", fs: 18 }, { r: 16, c: 4, cs: 3, t: "BF", bg: "#c9daf7", fs: 18 },
    // Owner, 24-Dec-2026: the 5 UPS columns share the full width beside BF (no blank column).
    { r: 16, c: 7, cs: 6, t: <div style={{ display: "flex", width: "100%" }}>{[1, 2, 3, 4, 5].map((u) => <div key={u} style={{ flex: "1 1 0", display: "flex", alignItems: "center", justifyContent: "center", background: "#cee1f3", borderLeft: u > 1 ? "1px solid #000" : "none" }}>{u} UPS</div>)}</div>, bg: "#cee1f3", fs: 18, fill: true } as C,
    ...([["Top Layer", "psL1", "psL1Bf"], ["Fluting 1", "psF1", "psF1Bf"], ["Backing 1", "psL2", "psL2Bf"], ["Fluting 2", "psF2", "psF2Bf"], ["Backing 2", "psL3", "psL3Bf"]] as const).flatMap(([label, g, b], i) => [
      { r: 17 + i, c: 0, cs: 2, t: label, fs: 14 }, { r: 17 + i, c: 2, cs: 2, t: pick(npd, g) || "0", fs: 18 }, { r: 17 + i, c: 4, cs: 3, t: pick(npd, b) || "0", fs: 18 },
    ] as C[]),
    // Owner, 24-Dec-2026: teal helper column removed; BF spans its place.
    { r: 17, rs: 5, c: 7, cs: 6, t: <div style={{ display: "flex", width: "100%" }}>{[1, 2, 3, 4, 5].map((u) => <div key={u} style={{ flex: "1 1 0", display: "flex", alignItems: "center", justifyContent: "center", borderLeft: u > 1 ? "1px solid #000" : "none" }}>{u === ups ? <span style={{ display: "inline-block", width: 56, height: 56, background: "#000" }} /> : null}</div>)}</div>, fs: 12, fill: true } as C,
    { r: 22, c: 0, cs: 13, t: "", bg: "#000000" },
    // PHP / Plate
    { r: 23, c: 0, cs: 2, t: "PHP", bg: "#ffff00", fs: 24 }, { r: 23, c: 2, cs: 2, t: phpList.map((x) => pick(x, "erpItemCode", "erp")).filter(Boolean).join(", "), bg: "#ffff00", fs: 18 }, { r: 23, c: 4, cs: 9, t: "PLATE", bg: "#7f6000", fg: "#ffffff", fs: 24 },
    { r: 24, c: 0, t: "LENGTH", bg: "#a2c4c9", fs: 20 }, { r: 24, c: 1, t: "WIDTH", bg: "#a2c4c9", fs: 20 }, { r: 24, c: 2, cs: 2, t: "HEIGHT", bg: "#a2c4c9", fs: 20 },
    ...(["PLATE TYPE", "ERP", "LENGTH", "WIDTH", "PLY", "FLUTE", "BS", "QTY/BOX"] as const).map((h, i) => ({ r: 24, c: i === 0 ? 4 : i === 1 ? 5 : i + 5, cs: i === 1 ? 2 : 1, t: h, bg: "#f1c131", fs: i < 2 ? 14 : 20 }) as C),
    { r: 25, rs: 2, c: 0, t: pick(phpList[0], "length"), fs: 20 }, { r: 25, rs: 2, c: 1, t: pick(phpList[0], "breadth", "width"), fs: 20 }, { r: 25, rs: 2, c: 2, cs: 2, t: pick(phpList[0], "height"), fs: 20 },
    ...slots.slice(0, 7).map(({ label, p: pl }, i) => {
      const r = 25 + i;
      return [
        { r, c: 4, t: label, bg: "#ffd966", fs: 15 },
        { r, c: 5, cs: 2, t: pick(pl, "erpItemCode", "erp"), bg: "#d9d9d9", fs: 20 },
        ...[pick(pl, "length"), pick(pl, "breadth", "width", "height"), pick(pl, "noOfPly"), pick(pl, "fluteType"), pick(pl, "brustingStrengthReq"), pick(pl, "numberOfSetsPerBox")].map((v, j) => ({ r, c: 7 + j, t: v, fs: 15 }) as C),
      ] as C[];
    }).flat(),
    // Owner, 26-Dec-2026: PHP ERP moved to the yellow cell beside "PHP"; this row stays as a plain band.
    { r: 27, c: 0, cs: 4, t: "", bg: "#76a5ae", fs: 20 },
    { r: 28, c: 0, cs: 2, t: "NO.OF PLY", bg: "#a2c4c9", fs: 18 }, { r: 28, c: 2, cs: 2, t: pick(phpList[0], "noOfPly"), fs: 18 },
    { r: 29, c: 0, cs: 2, t: "BS(BURSTING STRENGTH)", bg: "#a2c4c9", fs: 18 }, { r: 29, c: 2, cs: 2, t: phpList.length ? pick(npd, "bsKgCm2Std") : "", fs: 18 },
    { r: 30, rs: 2, c: 0, cs: 2, t: "HOLES (LENGTH WISE)", bg: "#a2c4c9", fs: 18 }, { r: 30, rs: 2, c: 2, cs: 2, t: pick(phpList[0], "holesOrientationL", "numberOfHolesInPhp"), fs: 18 },
    { r: 32, c: 0, cs: 2, t: "HOLES (WIDTH WISE)", bg: "#a2c4c9", fs: 18 }, { r: 32, c: 2, cs: 2, t: pick(phpList[0], "holesOrientationW"), fs: 18 }, { r: 32, c: 4, cs: 9, t: "CREASER", bg: "#d4a6bd", fs: 20 },
    { r: 33, c: 0, cs: 2, t: "QTY/BOX", bg: "#a2c4c9", fs: 18 }, { r: 33, c: 2, cs: 2, t: pick(phpList[0], "numberOfSetsPerBox"), fs: 18 },
    { r: 33, c: 4, cs: 3, t: "CREASING POINT", bg: "#ead1dc", fs: 20 }, { r: 33, c: 7, cs: 2, t: "Z PLATE", bg: "#ead1dc", fs: 20 }, { r: 33, c: 9, cs: 2, t: "U PLATE", bg: "#ead1dc", fs: 20 }, { r: 33, c: 11, cs: 2, t: "O PLATE", bg: "#ead1dc", fs: 20 },
    ...([["FLUTE TYPE", pick(phpList[0], "fluteType"), "1st CREASING AT", "creasor1"], ["FLUTE DIRECTION", phpList.length ? "VERTICAL" : "", "2nd CREASING AT", "creasor2"], ["REMARKS", "__PHP_REMARK__", "3rd CREASING AT", "creasor3"]] as const).flatMap(([l, v, cl, ck], i) => [
      { r: 34 + i, c: 0, cs: 2, t: l, bg: "#a2c4c9", fs: 18 }, { r: 34 + i, c: 2, cs: 2, t: v === "__PHP_REMARK__" ? <input value={phpRemark ?? ""} onChange={(e) => onPhpRemarkChange?.(e.target.value)} onBlur={() => onPhpRemarkSave?.()} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onPhpRemarkSave?.(); } }} placeholder="Remark" title="Press Enter to save" className="w-full bg-transparent text-center font-bold outline-none" /> : v, fs: 18 }, { r: 34 + i, c: 4, cs: 3, t: cl, bg: "#ead1dc", fs: 20 },
      ...[0, 1, 2].map((k) => ({ r: 34 + i, c: 7 + k * 2, cs: 2, t: pick(creaserPlate(["Z", "U", "O"][k]), ck), fs: 18 }) as C),
    ] as C[]),
    { r: 37, c: 0, cs: 13, t: "PHP DIAGRAM", fs: 20 },
    { r: 38, c: 0, cs: 13, t: "" },
    // Footer
    { r: 39, c: 0, cs: 2, t: "REMARK", fs: 27 }, { r: 39, c: 2, cs: 9, t: <span className="whitespace-pre-wrap">{pick(npd, "remarks", "remark")}</span>, fs: 15, al: "left" }, { r: 39, c: 11, t: "FLAP GAP", bg: "#ffff00", fg: "#0000ff", fs: 14 }, { r: 39, c: 12, t: <input value={flapGap ?? ""} onChange={(e) => onFlapGapChange?.(e.target.value)} placeholder="0" inputMode="decimal" className="w-full bg-transparent text-center font-bold outline-none" />, bg: "#00ffff", fg: "#0000ff", fs: 18 },
    { r: 40, c: 0, cs: 2, t: "Revision", fs: 18 }, { r: 40, rs: 2, c: 2, cs: 5, t: "Description of revision", fs: 20 }, { r: 40, rs: 2, c: 7, cs: 6, t: "Reason for Revision", fs: 20 },
    { r: 41, c: 0, t: "No.", fs: 18 }, { r: 41, c: 1, t: "Date", fs: 18 },
    { r: 42, c: 0, t: "4", fs: 15 }, { r: 42, c: 1, t: "25/02/2026", fs: 15 }, { r: 42, c: 2, cs: 5, t: "Auto calculated sheet weight, BS, B.Gsm added", fs: 15, al: "left" }, { r: 42, c: 7, cs: 6, t: "For better accuracy.", fs: 15 },
    // Owner, 24-Dec-2026: Prepared By = who created the NPD item; if nobody is recorded, Atwar Rahman (with his signature).
    { r: 43, c: 0, cs: 2, t: (() => { const creator = pick(npd, "createdBy", "preparedBy") || preparedBy || ""; return creator ? <span style={{ fontSize: 16 }}>{creator}</span> : <div className="flex flex-col items-center"><img src="/spec/sign-prepared.jpg" alt="Atwar Rahman" title="Atwar Rahman" style={{ maxHeight: 40 }} className="object-contain" /><span style={{ fontSize: 11 }}>Atwar Rahman</span></div>; })() },
    { r: 43, c: 2, cs: 5, t: <img src="/spec/master-copy.jpg" alt="Master copy" style={{ maxHeight: 44 }} className="object-contain" /> },
    { r: 43, c: 7, cs: 6, t: <img src="/spec/sign-approved.jpg" alt="Pinaki Ghosh" title="Pinaki Ghosh" style={{ maxHeight: 44 }} className="object-contain" /> },
    { r: 44, c: 0, cs: 2, t: "PREPARED BY", fs: 20 }, { r: 44, c: 2, cs: 5, t: "" }, { r: 44, c: 7, cs: 6, t: "APPROVED BY", fg: "#37761c", fs: 20 },
  ];

  const scale = 0.85; // sheet pt → screen px
  return (
    <div className="overflow-x-auto rounded border-2 border-black bg-white">
      <div ref={captureRef} className="grid min-w-[1200px] bg-white" style={{ gridTemplateColumns: COLS.map((w) => `${w}fr`).join(" "), gridTemplateRows: ROWS.map((h, i) => `minmax(${i === 0 ? 130 : Math.max(i === 3 || i === 21 || i === 37 ? 10 : 22, Math.round(h * 0.75))}px, auto)`).join(" ") }}>
        {cells.map((cell, i) => (
          <div key={i} className={`flex items-center overflow-hidden border border-black font-bold leading-tight ${cell.fill ? "p-0" : "px-2 py-1.5"}`}
            style={{ gridRow: `${cell.r} / span ${cell.rs || 1}`, gridColumn: `${cell.c + 1} / span ${cell.cs || 1}`, background: cell.bg || "#ffffff", color: cell.fg || "#000000", fontSize: `${Math.round((cell.fs || 12) * scale)}px`, justifyContent: cell.al === "left" ? "flex-start" : cell.al === "right" ? "flex-end" : "center", textAlign: cell.al || "center" }}>
            {cell.fill ? <div style={{ display: "flex", alignSelf: "stretch", width: "100%" }}>{cell.t}</div> : <span className="break-words">{cell.t}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
