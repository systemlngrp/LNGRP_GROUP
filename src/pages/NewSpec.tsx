import React, { useEffect, useMemo, useRef, useState } from "react";
import { Download, Printer, Search } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { useData } from "../hooks/useData";
import { useNpdItemsWithoutStock } from "../hooks/useNpdItems";
import { Select } from "../components/Select";
import { findLinkedItemByErp } from "../lib/linkedLoading";
import { buildNpdCardPdf, getNpdCardPdfFileName } from "../lib/npdCardPdf";
import { SheetSpecCard } from "../components/SheetSpecCard";
import { loadSpecParams, type SpecParams } from "../lib/specFormulas";
import { normalizeOrderCatalogItem } from "../lib/orderItems";
import { resolveNpdFileNo } from "../lib/npdFileNo";
import { npdMissingFields } from "../lib/npdIncomplete";
import { useNpdOverlay, withNpdOverlay } from "../lib/npdOverlay";
import { hasSpecialPermission, PERMISSION_SPEC_DOWNLOAD } from "../lib/specialPermissions";
import type { QcUpdateRecord, Setting, SpecialRemarkRecord } from "../types";

type Row = Record<string, any>;
const text = (value: unknown) => String(value ?? "").trim();
const value = (row: Row | null | undefined, ...keys: string[]) => {
  for (const key of keys) if (row?.[key] !== null && row?.[key] !== undefined && row?.[key] !== "") return text(row[key]);
  return "-";
};
const dim = (row: Row, ...keys: string[]) => keys.map((key) => value(row, key)).join(" x ");

function Cell({ label, children, className = "" }: { label?: string; children: React.ReactNode; className?: string }) {
  return <div className={`min-h-14 border border-black px-2 py-2 ${className}`}><div className="text-[10px] font-black uppercase leading-tight text-slate-600">{label}</div><div className="mt-1 break-words text-sm font-bold leading-tight text-black">{children}</div></div>;
}
function LinkValue({ value: linkValue }: { value: string }) {
  if (!linkValue || linkValue === "-") return <span>-</span>;
  return <a href={linkValue} target="_blank" rel="noreferrer" className="break-all text-blue-700 underline">{linkValue}</a>;
}
function Bar({ children, className = "bg-yellow-300 text-black" }: { children: React.ReactNode; className?: string }) {
  return <div className={`border border-black px-3 py-2 text-center text-sm font-black uppercase ${className}`}>{children}</div>;
}
function Table({ headers, rows, headerClass = "bg-slate-200" }: { headers: string[]; rows: string[][]; headerClass?: string }) {
  return <div className="overflow-x-auto"><table className="w-full min-w-[700px] border-collapse text-xs"><thead className={headerClass}><tr>{headers.map((header) => <th key={header} className="border border-black px-2 py-2 text-center font-black uppercase">{header}</th>)}</tr></thead><tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((item, cellIndex) => <td key={cellIndex} className="border border-black px-2 py-2 text-center font-bold">{item || "-"}</td>)}</tr>)}</tbody></table></div>;
}

// Item details come from the NPD list without the stock calculation (same
// rows and order as before; the spec card uses no stock figures).
export function NewSpec() {
  const { user, loading: authLoading } = useAuth();
  const npdItemsRaw = useNpdItemsWithoutStock();
  // Owner, 26-Dec-2026: nick name + uploaded Artwork / Spec Card links from the app overlay.
  const npdOverlay = useNpdOverlay();
  const npdItems = useMemo(() => (npdItemsRaw as any[]).map((item) => withNpdOverlay(item, npdOverlay)), [npdItemsRaw, npdOverlay]);
  const [rateTable, setRateTable] = useState(false);
  const { user: specUser } = useAuth();
  const canPrint = specUser?.role === "Admin" || hasSpecialPermission(specUser as any, PERMISSION_SPEC_DOWNLOAD);
  const [phpRows] = useData<any>("php_item_master", []);
  const [plateRows] = useData<any>("plate_item_master", []);
  const [qcUpdates] = useData<QcUpdateRecord>("qc_update_records", [], { firmScope: "all" });
  const [specialRemarkRecords, , , remarkApi] = useData<SpecialRemarkRecord>("special_remark_records", [], { firmScope: "all" });
  const [sampleNo, setSampleNo] = useState("");
  const [flapGap, setFlapGap] = useState("");
  const [pendingAutoPdf, setPendingAutoPdf] = useState(false);
  const [phpList, setPhpList] = useState<Row[]>([]);
  const [plateList, setPlateList] = useState<Row[]>([]);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [specParams, setSpecParams] = useState<SpecParams | undefined>();
  useEffect(() => { void loadSpecParams().then((r) => setSpecParams(r.params)); }, []);
  const [remarkStatus, setRemarkStatus] = useState("");
  const [settings] = useData<Setting>("settings", []);
  const [erp, setErp] = useState("");
  const [status, setStatus] = useState<"idle" | "generating">("idle");
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState<Row | null>(null);
  const [phpRow, setPhpRow] = useState<Row | null>(null);
  const [plateRow, setPlateRow] = useState<Row | null>(null);
  const [fileNo, setFileNo] = useState("");
  const [specialRemarks, setSpecialRemarks] = useState("");
  // Owner, 24-Dec-2026: QTY. PER BUNDLE is typed on the card, saved per ERP on Enter / leaving the box;
  // Download and Print stay disabled while it is blank.
  const [qtyPerBundle, setQtyPerBundle] = useState("");
  const [phpRemark, setPhpRemark] = useState("");
  const [qtyStatus, setQtyStatus] = useState("");
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [downloadName, setDownloadName] = useState("NPD_Card.pdf");
  const downloadUrlRef = useRef<string | null>(null);
  const approvedBy = [user?.name, user?.userId, user?.email].map(text).find(Boolean) || "System User";
  const queryErp = useMemo(() => {
    const direct = new URLSearchParams(window.location.search).get("erp");
    if (direct) return direct.trim();
    const hashQuery = window.location.hash.includes("?") ? window.location.hash.slice(window.location.hash.indexOf("?") + 1) : "";
    return new URLSearchParams(hashQuery).get("erp")?.trim() || "";
  }, []);
  const autoRequestedRef = useRef(false);
  const phpItems = useMemo(() => phpRows.map((row: any) => normalizeOrderCatalogItem(row, "PHP")).filter(Boolean), [phpRows]);
  const plateItems = useMemo(() => plateRows.map((row: any) => normalizeOrderCatalogItem(row, "PLATE")).filter(Boolean), [plateRows]);
  const erpOptions = useMemo(() => npdItems
    .map((item) => {
      const erpCode = text(item.erp);
      const itemName = text(item.name);
      const customer = text(item.customer);
      return {
        value: erpCode,
        label: `${erpCode} - ${itemName || "Unnamed item"}`,
        searchText: `${erpCode} ${itemName} ${customer} ${String((item as any).nickName || "")}`,
      };
    })
    .filter((option) => option.value)
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })), [npdItems]);

  useEffect(() => () => { if (downloadUrlRef.current) URL.revokeObjectURL(downloadUrlRef.current); }, []);

  const showSpec = async (requestedErp = erp, autoDownload = false) => {
    const normalizedErp = requestedErp.trim();
    if (!normalizedErp) return setMessage("Enter an ERP code to show the specification.");
    const item = npdItems.find((row) => text(row.erp).toLowerCase() === normalizedErp.toLowerCase());
    if (!item) return setMessage(`ERP ${normalizedErp} was not found in the item master.`);
    setMessage(""); setStatus("generating");
    try {
      const npdRow = item as unknown as Row;
      const nextPhp = (findLinkedItemByErp(phpItems as any, normalizedErp)?.raw || null) as Row | null;
      const nextPlate = (findLinkedItemByErp(plateItems as any, normalizedErp)?.raw || null) as Row | null;
      const master8 = (v: unknown) => String(v ?? "").match(/\d{8}/)?.[0] || "";
      const linked = (rows: any[]) => rows.filter((r) => master8(r.masterItemNameErpCode) === normalizedErp || text(r.masterErp) === normalizedErp);
      const allPhp = linked(phpRows); const allPlate = linked(plateRows);
      setPhpList(allPhp.length ? allPhp : nextPhp ? [nextPhp] : []);
      // Owner, 24-Dec-2026: one row per plate ERP — the Google Sheets copy (matches the NPD sheet) wins over the PHP-analysis copy.
      const plateRank = (row: any) => (String(row?.syncSource || "") === "google_sheets" ? 0 : 1);
      const uniquePlates = [...allPlate].sort((a: any, b: any) => plateRank(a) - plateRank(b)).filter((row: any, index, list) => { const key = String(row?.erpItemCode || row?.erp || row?.id || ""); return !key || list.findIndex((other: any) => String(other?.erpItemCode || other?.erp || other?.id || "") === key) === index; });
      setPlateList(uniquePlates.length ? uniquePlates : nextPlate ? [nextPlate] : []);
      setFlapGap("");
      const qc = [...qcUpdates].filter((r: any) => (text(r.npdId) && text(r.npdId) === text(npdRow.id)) || text(r.erpNo).toLowerCase() === normalizedErp.toLowerCase())
        .sort((a: any, b: any) => text(b.updateTimestamp || b.updatedAt).localeCompare(text(a.updateTimestamp || a.updatedAt)))[0] as any;
      const zone = text(qc?.zoneNo);
      const nextFileNo = [text(qc?.fileNo) || resolveNpdFileNo(npdRow, qcUpdates), text(qc?.indexNo)].filter(Boolean).join(" - ");
      setSampleNo([zone, text(qc?.sampleNo)].filter(Boolean).join(" - "));
      setRemarkStatus("");
      const normalizedErpKey = normalizedErp.toLowerCase();
      const nextSpecialRemark = [...specialRemarkRecords]
        .filter((record) => text(record.erpCode).toLowerCase() === normalizedErpKey)
        .sort((a, b) => text(b.updateTimestamp || b.updateDate).localeCompare(text(a.updateTimestamp || a.updateDate)))[0]?.specialRemarks?.trim() || "";
      // Owner, 02-Jan-2027: show the card at once; the NPD card PDF (fallback download) is made in the background.
      setDownloadName(getNpdCardPdfFileName(npdRow));
      void buildNpdCardPdf({ npdRow, phpRow: nextPhp, plateRow: nextPlate, qcFileNo: nextFileNo, specialRemarks: nextSpecialRemark, setting: settings[0] || null, approvedBy }).then((doc) => {
        const nextUrl = URL.createObjectURL(doc.output("blob"));
        if (downloadUrlRef.current) URL.revokeObjectURL(downloadUrlRef.current);
        downloadUrlRef.current = nextUrl;
        setDownloadUrl(nextUrl);
      }).catch((error) => console.error("NPD card PDF:", error));
      setSelected(npdRow); setPhpRow(nextPhp); setPlateRow(nextPlate); setFileNo(nextFileNo); setSpecialRemarks(nextSpecialRemark);
      if (autoDownload) setPendingAutoPdf(true);
    } catch (error) {
      console.error("Failed to generate specification PDF:", error);
      setMessage("Unable to generate the specification PDF. Please try again.");
    } finally { setStatus("idle"); }
  };

  useEffect(() => {
    if (authLoading || autoRequestedRef.current || !queryErp || !npdItems.length) return;
    autoRequestedRef.current = true;
    const match = npdItems.find((row) => text(row.erp).toLowerCase() === queryErp.toLowerCase());
    if (!match) {
      setErp(queryErp);
      setMessage(`ERP ${queryErp} was not found in the item master.`);
      return;
    }
    const matchedErp = text(match.erp);
    setErp(matchedErp);
    void showSpec(matchedErp, true);
  }, [authLoading, npdItems, queryErp]);

  useEffect(() => {
    if (!pendingAutoPdf || !selected) return;
    setPendingAutoPdf(false);
    const t = window.setTimeout(() => void downloadSpec(), 600);
    return () => window.clearTimeout(t);
  }, [pendingAutoPdf, selected]);
  useEffect(() => {
    const erpCode = text((selected as any)?.erp);
    setQtyPerBundle(""); setPhpRemark(""); setQtyStatus("");
    if (!erpCode) return;
    let alive = true;
    fetch(`/api/spec-rate?erp=${encodeURIComponent(erpCode)}`, { headers: { Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => { if (alive) { setQtyPerBundle(String(body?.qtyPerBundle || (selected as any)?.qtyPerBundle || "")); setPhpRemark(String(body?.phpRemark || "")); } });
    return () => { alive = false; };
  }, [selected]);
  const saveQtyPerBundle = async () => {
    const erpCode = text((selected as any)?.erp);
    if (!erpCode) return;
    setQtyStatus("Saving...");
    const r = await fetch("/api/spec-rate", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` }, body: JSON.stringify({ erp: erpCode, qtyPerBundle: qtyPerBundle.trim() }) });
    setQtyStatus(r.ok ? "Qty per bundle saved" : "Qty per bundle not saved");
  };
  const savePhpRemark = async () => {
    const erpCode = text((selected as any)?.erp);
    if (!erpCode) return;
    const r = await fetch("/api/spec-rate", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` }, body: JSON.stringify({ erp: erpCode, phpRemark: phpRemark.trim() }) });
    setQtyStatus(r.ok ? "PHP remark saved" : "PHP remark not saved");
  };
  const qtyMissing = !qtyPerBundle.trim();
  // Owner, 02-Jan-2027: Print / Download work at once — the spec PDF is made in the background whenever the
  // card changes, and the buttons use the ready copy. Special Remarks print at 22px on sky blue, fitted to the box.
  const pdfCacheRef = useRef<{ key: string; blob: Blob; url: string; printUrl: string } | null>(null);
  const pdfKey = `${(selected as any)?.id || ""}|${specialRemarks}|${qtyPerBundle}|${flapGap}|${phpRemark}|${(phpRow as any)?.id || ""}|${(plateRow as any)?.id || ""}|${fileNo}|${sampleNo}`;
  const buildSpecPdf = async () => {
    const el = cardRef.current;
    if (!el) return null;
    const [{ default: html2canvas }, { default: JsPDF }] = await Promise.all([import("html2canvas-pro"), import("jspdf")]);
      const canvas = await html2canvas(el, {
        scale: 2, useCORS: true, backgroundColor: "#ffffff", width: el.scrollWidth, height: el.scrollHeight, windowWidth: Math.max(1200, el.scrollWidth),
        ignoreElements: (node) => (node as HTMLElement).dataset?.noPdf === "1",
        onclone: (doc) => {
          // Typed values (remarks, flap gap) print as plain text, wrapped like the card.
          doc.querySelectorAll("textarea, input").forEach((node) => {
            const f = node as HTMLInputElement;
            const div = doc.createElement("div");
            div.textContent = f.value;
            const fs = (f as HTMLElement).dataset?.pdfFs;
            const bg = (f as HTMLElement).dataset?.pdfBg;
            div.style.cssText = fs
              ? `white-space:pre-wrap;word-break:break-word;width:100%;height:100%;min-height:100%;display:flex;align-items:center;justify-content:center;text-align:center;font-weight:700;font-size:${fs}px;line-height:1.2;padding:4px 6px;box-sizing:border-box;${bg ? `background:${bg};border-radius:4px;` : ""}`
              : "white-space:pre-wrap;word-break:break-word;width:100%;text-align:center;font-weight:700;";
            f.replaceWith(div);
          });
        },
      });
      const pdf = new JsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pw = 200, ph = 287; let w = pw, h = (canvas.height * pw) / canvas.width;
      if (h > ph) { h = ph; w = (canvas.width * ph) / canvas.height; }
      pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", (210 - w) / 2, 5, w, h);
      // Artwork / Spec Card links stay clickable in the PDF.
      const box = el.getBoundingClientRect(); const k = w / el.scrollWidth;
      el.querySelectorAll<HTMLAnchorElement>("a[data-pdf-link]").forEach((link) => {
        const r = link.getBoundingClientRect();
        pdf.link((210 - w) / 2 + (r.left - box.left) * k, 5 + (r.top - box.top) * k, r.width * k, r.height * k, { url: link.dataset.pdfLink || link.href });
      });
    const blob = pdf.output("blob");
    pdf.autoPrint();
    const printBlob = pdf.output("blob");
    return { blob, url: URL.createObjectURL(blob), printUrl: URL.createObjectURL(printBlob) };
  };
  const [pdfReady, setPdfReady] = useState(false);
  useEffect(() => {
    setPdfReady(false);
    if (!selected || qtyMissing || !canPrint) return;
    let live = true;
    const timer = window.setTimeout(() => {
      buildSpecPdf().then((made) => {
        if (!live || !made) return;
        const old = pdfCacheRef.current;
        if (old) { URL.revokeObjectURL(old.url); URL.revokeObjectURL(old.printUrl); }
        pdfCacheRef.current = { key: pdfKey, ...made };
        setPdfReady(true);
      }).catch((e) => console.error("Spec PDF:", e));
    }, 600);
    return () => { live = false; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfKey, qtyMissing, canPrint]);
  const downloadSpec = async (mode: "download" | "print" = "download") => {
    if (!canPrint) { setMessage("You don't have permission to download or print specs."); return; }
    if (qtyMissing) { setMessage("Enter QTY. PER BUNDLE on the card first."); return; }
    if (!cardRef.current) { if (!downloadUrl) return; const link = document.createElement("a"); link.href = downloadUrl; link.download = downloadName; link.click(); return; }
    const open = (c: { url: string; printUrl: string }) => {
      if (mode === "print") {
        const win = window.open(c.printUrl, "_blank");
        if (!win) { const a = document.createElement("a"); a.href = c.printUrl; a.target = "_blank"; a.click(); }
      } else { const a = document.createElement("a"); a.href = c.url; a.download = downloadName; a.click(); }
    };
    const cached = pdfCacheRef.current;
    if (cached && cached.key === pdfKey) { open(cached); return; }
    setStatus("generating");
    try {
      const made = await buildSpecPdf();
      if (!made) return;
      const old = pdfCacheRef.current;
      if (old) { URL.revokeObjectURL(old.url); URL.revokeObjectURL(old.printUrl); }
      pdfCacheRef.current = { key: pdfKey, ...made };
      open(made);
    } catch (e) { console.error(e); setMessage(`Unable to make the PDF: ${(e as Error)?.message || e}`); } finally { setStatus("idle"); }
  };
  const issueDate = new Date().toLocaleDateString("en-GB");
  const colours = selected ? [value(selected, "printingColour1"), value(selected, "printingColour2"), value(selected, "printingColour3")].filter((item) => item !== "-").join(" / ") || "-" : "-";
  const layerRows = selected ? [
    ["Top Layer", value(selected, "psL1", "l1"), value(selected, "psL1Bf", "b3")],
    ["Fluting 1 A FLUTING", value(selected, "psF1", "f1"), value(selected, "psF1Bf")],
    ["Backing 1 A BACKING", value(selected, "psL2", "l2"), value(selected, "psL2Bf")],
    ["Fluting 2 B FLUTING", value(selected, "psF2", "f2"), value(selected, "psF2Bf")],
    ["Backing 2 B BACKING", "-", "-"],
  ] : [];

  return <div className="mx-auto max-w-6xl space-y-5 pb-8 text-black">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-black pb-4"><div><h2 className="text-xl font-black uppercase tracking-tight">New Spec</h2></div><div className="flex w-auto"><button type="button" style={{ width: "auto" }} onClick={() => setRateTable(true)} className="rounded border-2 border-cyan-700 bg-cyan-700 px-4 py-2 text-sm font-black text-white">₹ Rate Setting</button></div></div>
    {rateTable ? <AllRatesDialog items={npdItems as any[]} onClose={() => setRateTable(false)} /> : null}
    <section className="space-y-2"><div className="grid grid-cols-1 items-end gap-3 lg:grid-cols-[minmax(0,1fr)_auto_auto_auto]"><label htmlFor="new-spec-erp" className="min-w-0 text-xs font-black uppercase tracking-wide text-slate-700">ERP<Select id="new-spec-erp" value={erp} onChange={(value) => { setErp(value); if (message) setMessage(""); }} options={erpOptions} placeholder="Search ERP, item name, or customer" compact wrapLabels noOptionsMessage="No matching ERP items" /></label><button type="button" onClick={() => void showSpec()} disabled={status === "generating"} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded border-2 border-slate-900 bg-cyan-700 px-5 py-2 text-sm font-black uppercase text-white transition hover:bg-cyan-800 disabled:cursor-wait disabled:opacity-60 lg:w-auto"><Search size={17} />{status === "generating" ? "Preparing..." : "Search"}</button><button type="button" onClick={() => void downloadSpec()} disabled={!canPrint || !selected || qtyMissing || status === "generating"} title={qtyMissing ? "Enter Qty per Bundle first" : undefined} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded border-2 border-slate-900 bg-slate-950 px-5 py-2 text-sm font-black uppercase text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50 lg:w-auto"><Download size={17} />Download</button><button type="button" onClick={() => void downloadSpec("print")} disabled={!canPrint || !selected || qtyMissing || status === "generating"} title={qtyMissing ? "Enter Qty per Bundle first" : undefined} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded border-2 border-slate-900 bg-indigo-700 px-5 py-2 text-sm font-black uppercase text-white transition hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-50 lg:w-auto"><Printer size={17} />Print</button></div>{message ? <p className="text-sm font-bold text-red-700" role="alert">{message}</p> : null}{selected && qtyMissing ? <p className="text-sm font-bold text-red-700">Enter QTY. PER BUNDLE on the card to enable Download and Print.</p> : null}{qtyStatus ? <p className="text-xs font-bold text-slate-600">{qtyStatus}</p> : null}</section>
    {/* Owner, 26-Dec-2026: NPD Incomplete Items rule = AND(ISBLANK([BOX TYPE]), ISBLANK([RAPC])). */}
    {selected && npdMissingFields(selected).length ? (
      <div className="mb-3 flex items-center gap-2 rounded-lg border-2 border-red-600 bg-red-50 px-4 py-3 text-base font-black text-red-700">
        <span className="inline-block h-3 w-3 shrink-0 rounded-full bg-red-600" /> This item is not completed in NPD. Missing: {npdMissingFields(selected).join(", ")}
      </div>
    ) : null}
    {selected ? <SheetSpecCard canPrint={canPrint} phpRemark={phpRemark} onPhpRemarkChange={(v) => { setPhpRemark(v); setQtyStatus(""); }} onPhpRemarkSave={() => void savePhpRemark()} qtyPerBundle={qtyPerBundle} onQtyPerBundleChange={(v) => { setQtyPerBundle(v); setQtyStatus(""); }} onQtyPerBundleSave={() => void saveQtyPerBundle()} captureRef={cardRef} phps={phpList} plates={plateList} flapGap={flapGap} onFlapGapChange={setFlapGap} params={specParams} npd={selected} php={phpRow} plate={plateRow} fileNo={fileNo} sampleNo={sampleNo} specialRemarks={specialRemarks} onRemarksChange={(v) => { setSpecialRemarks(v); setRemarkStatus(""); }} remarksStatus={remarkStatus} onRemarksSave={async () => {
      if (!specialRemarks.trim()) return setRemarkStatus("Type a remark first");
      setRemarkStatus("Saving...");
      try { await remarkApi.addItem({ id: crypto.randomUUID(), npdId: text(selected.id), erpCode: text(selected.erp), itemName: text(selected.itemName || selected.name), specialRemarks: specialRemarks.trim(), emailAddress: "", updatedBy: approvedBy, updateDate: new Date().toISOString().slice(0, 10), updateTimestamp: new Date().toISOString() } as any); setRemarkStatus("Saved"); }
      catch (e) { setRemarkStatus(e instanceof Error ? e.message : "Save failed"); }
    }} approvedBy={approvedBy} logoUrl={(settings[0] as any)?.logoUrl || (settings[0] as any)?.logo || undefined} /> : null}
    {/* Owner, 26-Dec-2026: per-card Rate Setting removed; use the ₹ Rate Setting button at the top. */}
    {false && selected ? <section className="overflow-hidden rounded-xl border-2 border-black bg-white shadow-[4px_4px_0px_0px_rgba(15,23,42,1)]">
      <div className="flex flex-col border-b-2 border-black sm:flex-row"><div className="w-full border-b-2 border-black bg-yellow-50 p-3 text-xl font-black sm:w-[20%] sm:border-b-0 sm:border-r-2">FILE NO.-<div className="mt-3 text-2xl">{fileNo || "-"}</div></div><div className="flex min-h-32 flex-1 flex-col items-center justify-center border-b-2 border-black p-3 text-center sm:border-b-0 sm:border-r-2"><div className="text-2xl font-black text-slate-700">LAXMI NARAYAN</div><div className="mt-2 text-sm font-black uppercase">Laxmi Narayan Corrugated Boards LLP</div></div><div className="w-full bg-amber-50 p-3 text-center font-black sm:w-[34%]">Special Remarks<div className="mt-5 min-h-12 whitespace-pre-wrap break-words font-bold">{specialRemarks || "-"}</div></div></div>
      <div className="grid grid-cols-1 border-b-2 border-black sm:grid-cols-[20%_1fr_20%_1fr]"><Cell label="Sample No." className="bg-amber-50">ERP - {value(selected, "erp")}</Cell><Cell label="ERP" className="text-center text-xl">{value(selected, "erp")}</Cell><Cell label="Issue Date" className="bg-amber-50">{issueDate}</Cell><Cell label="Revision">Rev.No./Date - 01/25.02.26</Cell></div>
      <div className="grid grid-cols-1 border-b-2 border-black md:grid-cols-2"><Cell label="Artwork"><LinkValue value={value(selected, "url", "URL", "link", "driveLink")} /></Cell><Cell label="Spec Card"><LinkValue value={value(selected, "artworkUpload", "artwork")} /></Cell></div>
      <div className="p-3"><Bar>Specification Sheet - CFB</Bar>
        <div className="grid grid-cols-1 border-x border-black md:grid-cols-[1.5fr_1fr]"><Cell label="Item Name" className="min-h-20">{value(selected, "itemName", "name")}</Cell><Cell label="Party Name" className="min-h-20">{value(selected, "customerName", "customer")}</Cell></div>
        <div className="grid grid-cols-1 border-x border-black md:grid-cols-2"><Cell label="Box Dimension (ID)">{dim(selected, "lengthId", "breadthId", "heightId")}</Cell><Cell label="Reel Deckle / Size">{value(selected, "deckleSize", "reelSize")} / {value(selected, "reelSize")}</Cell><Cell label="Rotary Dimension (OD)">{dim(selected, "lengthOd", "breadthOd", "heightOd")}</Cell><Cell label="Cutting Length">{value(selected, "cuttingSize", "cuttingWithTrimming")}</Cell></div>
        <Table headers={["Specification", "Value", "Specification", "Value", "Specification", "Value"]} rows={[
          ["NO. OF PLY", value(selected, "ply"), "FLUTING %", "B-37% / A-45%", "CAL. BOX WEIGHT", value(selected, "calculatedWeightPerBox", "standardWeightGms")],
          ["FLAP", value(selected, "flapSize", "flap"), "CREASING TYPE", "M/F", "QTY. PER BUNDLE", value(selected, "qtyPerBundle")],
          ["TRIMMING", "16", "PRINTING COLOUR", colours, "NO. OF COLOUR", colours === "-" ? "-" : colours.split("/").length.toString()],
          ["REQUIRED BS", value(selected, "bsKgCm2Calculated", "bsKgCm2Std"), "FLUTE", value(selected, "fluteType", "flute"), "BOX TYPE", value(selected, "boxType")],
          ["REQUIRED BOARD GSM", value(selected, "standardBGsm", "calculatedBGsm", "gsmLeastCost"), "CAL. BGSM", value(selected, "calculatedBGsm", "standardBGsm"), "TOP", value(selected, "topPaperShade")],
          ["REQUIRED CS", value(selected, "csKgTarget", "csKgStd"), "TARGET CS", value(selected, "rapc"), "BOTTOM", value(selected, "backingPaperShade")],
        ]} />
        <div className="mt-3"><Bar className="bg-slate-700 text-white">Layers / GSM / BF / UPS</Bar><Table headers={["Layers", "GSM", "BF", "1 UPS", "2 UPS", "3 UPS", "4 UPS", "5 UPS"]} rows={layerRows.map((row) => [...row, ...[1, 2, 3, 4, 5].map((ups) => ups === Number(value(selected, "ups", "noOfUps")) && row[0].startsWith("Backing 1") ? "X" : "-")])} /></div>
        <div className="mt-3"><div className="grid grid-cols-2"><Bar>PHP</Bar><Bar className="bg-amber-600 text-white">Plate</Bar></div><div className="grid grid-cols-1 border-x border-black lg:grid-cols-2"><div><Table headers={["Length", "Width", "Height"]} rows={[[value(phpRow, "length"), value(phpRow, "breadth", "width"), value(phpRow, "height")]]} /><Table headers={["Ply", "BS", "Holes L", "Holes W", "Qty/Box", "Flute"]} rows={[[value(phpRow, "noOfPly"), value(phpRow, "brustingStrengthReq"), value(phpRow, "holesOrientationL", "numberOfHolesInPhp"), value(phpRow, "holesOrientationW"), value(phpRow, "numberOfSetsPerBox"), value(phpRow, "fluteType")]]} /></div><Table headers={["Type", "ERP", "Length", "Width", "Ply", "Flute", "BS", "Qty/Box"]} headerClass="bg-amber-300" rows={[[value(plateRow, "typeOfPlate"), value(plateRow, "erpItemCode", "erp"), value(plateRow, "length"), value(plateRow, "breadth", "width"), value(plateRow, "noOfPly"), value(plateRow, "fluteType"), value(plateRow, "brustingStrengthReq"), value(plateRow, "numberOfSetsPerBox")]]} /></div></div>
        <div className="mt-3 grid grid-cols-1 border border-black md:grid-cols-3"><Cell label="Remarks" className="min-h-20 md:col-span-2"><span className="whitespace-pre-wrap">{specialRemarks || "-"}</span></Cell><Cell label="Creaser / Plate Notes" className="min-h-20">CREASER<br />Z PLATE / U PLATE / O PLATE</Cell></div>
        <div className="mt-3"><Table headers={["Revision", "Description of revision", "Reason for Revision"]} rows={[["4 / 2/25/2026", "Auto calculated sheet weight / B.S. GSM added.", "For better accuracy."]]} /><div className="grid grid-cols-1 border-x border-b border-black sm:grid-cols-3"><Cell>PREPARED BY</Cell><Cell className="text-blue-700">MASTER COPY</Cell><Cell label="Approved By" className="text-red-700">{approvedBy}</Cell></div></div>
      </div>
    </section> : null}
  </div>;
}


// Owner, 24-Dec-2026: Rate Setting below the Spec card (not part of the card, so never printed).
// Last Order Rate is red when it is higher than the set rate, green when lower.
function AllRatesDialog({ items, onClose }: { items: any[]; onClose: () => void }) {
  const [rates, setRates] = useState<Record<string, any>>({});
  const [last, setLast] = useState<Record<string, any>>({});
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [q, setQ] = useState("");
  const [only, setOnly] = useState<"all" | "red" | "green" | "unset">("all");
  const [msg, setMsg] = useState("");
  const [page, setPage] = useState(1);
  const auth = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` });
  useEffect(() => { fetch("/api/spec-rate/all", { headers: auth() }).then((r) => (r.ok ? r.json() : null)).then((b) => { if (b) { setRates(b.rates || {}); setLast(b.last || {}); } }); }, []);
  const rows = useMemo(() => items.filter((it) => String(it.erp || "").trim()).map((it) => {
    const erp = String(it.erp).trim(); const set = rates[erp]?.rate; const lo = last[erp]?.lastOrderRate;
    const tone = set == null || lo == null ? "" : lo < set ? "red" : "green";
    return { erp, name: String(it.itemName || it.name || ""), customer: String(it.customerName || ""), set, lo, lastNo: last[erp]?.lastOrderNo || "", tone };
  }).filter((r) => (!q.trim() || `${r.erp} ${r.name} ${r.customer}`.toLowerCase().includes(q.toLowerCase())) && (only === "all" || (only === "unset" ? r.set == null : r.tone === only)))
    .sort((a, b) => Number(b.erp) - Number(a.erp)), [items, rates, last, q, only]);
  const PAGE = 50; const shown = rows.slice((page - 1) * PAGE, page * PAGE);
  const save = async (erp: string) => {
    const v = Number(draft[erp]);
    if (!Number.isFinite(v) || v < 0 || draft[erp] === undefined || draft[erp] === "") return;
    const r = await fetch("/api/spec-rate", { method: "POST", headers: auth(), body: JSON.stringify({ erp, rate: v }) });
    if (r.ok) { setRates((p) => ({ ...p, [erp]: { ...(p[erp] || {}), rate: v } })); setDraft((p) => { const n = { ...p }; delete n[erp]; return n; }); setMsg(`Saved ${erp}`); } else setMsg(`${erp}: not saved`);
  };
  const toneCls = (t: string) => (t === "red" ? "bg-red-600 text-white" : t === "green" ? "bg-green-600 text-white" : "");
  return (
    <div className="fixed inset-0 z-[120] flex items-start justify-center overflow-auto bg-black/50 p-4" onClick={onClose}>
      <div className="mt-6 w-full max-w-5xl rounded-lg border-2 border-black bg-white" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black px-4 py-3">
          <div className="text-lg font-black uppercase">Rate Setting – All Items <span className="text-xs font-semibold normal-case text-slate-500">(not printed)</span></div>
          <div className="flex w-auto items-center gap-2">{msg ? <span className="text-xs font-bold text-emerald-700">{msg}</span> : null}<button type="button" style={{ width: "auto" }} onClick={onClose} className="rounded border-2 border-black px-3 py-1 text-sm font-bold">Close</button></div>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-300 bg-slate-50 px-4 py-2">
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search ERP, item, customer…" className="h-9 w-72 rounded border-2 border-black px-2 text-sm" />
          {([["all", "All"], ["red", "Below rate (red)"], ["green", "At / above rate (green)"], ["unset", "No rate set"]] as const).map(([k, l]) => (
            <button key={k} type="button" style={{ width: "auto" }} onClick={() => { setOnly(k); setPage(1); }} className={`rounded-full border-2 px-3 py-1 text-xs font-black ${only === k ? "border-cyan-700 bg-cyan-700 text-white" : "border-slate-400 bg-white"}`}>{l}</button>
          ))}
          <span className="ml-auto text-xs font-bold">{rows.length} items</span>
        </div>
        <div className="max-h-[65vh] overflow-auto">
          <table className="min-w-full border-collapse text-sm">
            <thead className="sticky top-0 bg-slate-800 text-white"><tr>{["ERP", "Item Name", "Customer", "Set Rate (₹)", "", "Last Order Rate (₹)", "Last Order"].map((h, i) => <th key={i} className="border border-black px-2 py-2 text-left text-xs font-black uppercase">{h}</th>)}</tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.erp} className="odd:bg-white even:bg-slate-50">
                  <td className="border border-slate-300 px-2 py-1 font-bold">{r.erp}</td>
                  <td className="border border-slate-300 px-2 py-1">{r.name}</td>
                  <td className="border border-slate-300 px-2 py-1">{r.customer}</td>
                  <td className="border border-slate-300 px-2 py-1"><input value={draft[r.erp] ?? (r.set != null ? String(r.set) : "")} onChange={(e) => setDraft((p) => ({ ...p, [r.erp]: e.target.value }))} onKeyDown={(e) => { if (e.key === "Enter") void save(r.erp); }} inputMode="decimal" placeholder="Rate" className="h-8 w-24 rounded border-2 border-black px-2 text-right text-sm" /></td>
                  <td className="border border-slate-300 px-2 py-1"><button type="button" style={{ width: "auto" }} disabled={draft[r.erp] === undefined} onClick={() => void save(r.erp)} className="rounded bg-cyan-700 px-2 py-1 text-xs font-bold text-white disabled:opacity-40">Save</button></td>
                  <td className={`border border-slate-300 px-2 py-1 text-right font-black ${toneCls(r.tone)}`}>{r.lo == null ? "No order" : r.lo.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>
                  <td className="border border-slate-300 px-2 py-1 text-xs">{r.lastNo}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-black px-4 py-2 text-sm font-bold">
          <button type="button" style={{ width: "auto" }} disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded border border-black px-3 py-1 disabled:opacity-40">Prev</button>
          <span>Page {page} / {Math.max(1, Math.ceil(rows.length / PAGE))}</span>
          <button type="button" style={{ width: "auto" }} disabled={page * PAGE >= rows.length} onClick={() => setPage(page + 1)} className="rounded border border-black px-3 py-1 disabled:opacity-40">Next</button>
        </div>
      </div>
    </div>
  );
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function SpecRatePanel({ erp }: { erp: string }) {
  const [info, setInfo] = useState<any>(null);
  const [rate, setRate] = useState("");
  const [status, setStatus] = useState("");
  useEffect(() => {
    let alive = true;
    setInfo(null); setRate(""); setStatus("");
    if (!erp) return;
    fetch(`/api/spec-rate?erp=${encodeURIComponent(erp)}`, { headers: { Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => { if (!alive || !body) return; setInfo(body); setRate(body.rate != null ? String(body.rate) : ""); });
    return () => { alive = false; };
  }, [erp]);
  const save = async () => {
    setStatus("Saving...");
    const r = await fetch("/api/spec-rate", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` }, body: JSON.stringify({ erp, rate: Number(rate) }) });
    const body = await r.json().catch(() => ({}));
    setStatus(r.ok ? "Saved" : String(body?.error || "Save failed"));
  };
  const set = Number(rate), last = info?.lastOrderRate;
  // Owner, 26-Dec-2026: last order below the set rate = red; equal or above = green.
  const tone = last == null || !rate || !Number.isFinite(set) ? "bg-white text-black" : last < set ? "bg-red-600 text-white" : "bg-green-600 text-white";
  return (
    <div data-no-pdf="1" className="mt-4 flex flex-wrap items-end gap-4 rounded border-2 border-black bg-slate-50 p-4">
      <div className="text-sm font-black uppercase">Rate Setting <span className="text-xs font-semibold normal-case text-slate-500">(not printed)</span></div>
      <label className="text-xs font-bold">Rate (₹)
        <input value={rate} onChange={(e) => { setRate(e.target.value); setStatus(""); }} inputMode="decimal" placeholder="Enter rate" className="mt-1 block h-9 w-32 rounded border-2 border-black px-2 text-right text-sm" />
      </label>
      <button type="button" onClick={() => void save()} disabled={!rate} style={{ width: "auto" }} className="h-9 rounded bg-cyan-700 px-4 text-sm font-bold text-white disabled:opacity-50">Save</button>
      <div className="text-xs font-bold">Last Order Rate (₹)
        <div className={`mt-1 flex h-9 min-w-32 items-center justify-end rounded border-2 border-black px-3 text-sm font-black ${tone}`}>{last == null ? "No order" : last.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</div>
      </div>
      {info?.lastOrderNo ? <div className="text-xs text-slate-600">{info.lastOrderNo} · {info.lastOrderDate ? info.lastOrderDate.split("-").reverse().join("-") : ""}</div> : null}
      {status ? <div className="text-xs font-bold text-slate-700">{status}</div> : info?.savedBy ? <div className="text-xs text-slate-500">Saved by {info.savedBy}</div> : null}
    </div>
  );
}
