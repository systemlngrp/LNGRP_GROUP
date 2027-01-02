import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, Plus, RefreshCw } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { useData, getDataAuthHeaders } from "../hooks/useData";
import { useNpdItemsWithoutStock } from "../hooks/useNpdItems";
import { Select } from "../components/Select";
import { ExcelExport } from "../components/ExcelExport";
import { useNpdOverlay, withNpdOverlay } from "../lib/npdOverlay";

// Owner, 02-Jan-2027: NPD App › Block Orders — order printing blocks from suppliers, follow them through
// PO, supplier accept / dispatch (vendor portal), MRR receipt and close. History kept for every step.
type Order = Record<string, any> & { id: string; orderNo: string; stage: string; late?: boolean; history?: any[] };
const s = (v: unknown) => String(v ?? "").trim();
const d = (iso?: string | null) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("-") : "-");
const todayIst = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const STAGES = ["New", "Order Placed", "Query", "Accepted", "Dispatched", "Received", "Closed", "Cancelled"];
const STAGE_COLOR: Record<string, string> = { New: "bg-slate-100", "Order Placed": "bg-amber-100", Query: "bg-red-100", Accepted: "bg-blue-100", Dispatched: "bg-indigo-100", Received: "bg-green-100", Closed: "bg-slate-200", Cancelled: "bg-slate-200 text-slate-500" };

async function call(url: string, body?: unknown) {
  const r = await fetch(url, { method: body ? "POST" : "GET", headers: { ...getDataAuthHeaders(false), "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Error ${r.status}`);
  return data;
}
const box = "w-full rounded border-2 border-black p-2 text-sm";
const btn = "rounded border-2 border-black px-3 py-2 text-xs font-black uppercase";

export function BlockOrders() {
  const { user } = useAuth() as any;
  const isAdmin = String(user?.role || "") === "Admin";
  const [rows, setRows] = useState<Order[] | null>(null);
  const [err, setErr] = useState("");
  const [stageFilter, setStageFilter] = useState("open");
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<Record<string, any> | null>(null);
  const [act, setAct] = useState<{ order: Order; to: string } | null>(null);
  const [view, setView] = useState<Order | null>(null);
  const [tab, setTab] = useState<"orders" | "logins">("orders");
  const overlay = useNpdOverlay();
  const npdRaw = useNpdItemsWithoutStock() as any[];
  const npdItems = useMemo(() => npdRaw.map((n) => withNpdOverlay(n, overlay)), [npdRaw, overlay]);
  // Artwork: the link saved on the order, else the NPD item's current artwork link.
  const artworkOf = useCallback((r: Order) => s(r.artworkUrl) || s(npdItems.find((n) => s(n.erp) === s(r.erp))?.url), [npdItems]);
  const [suppliers] = useData<any>("suppliers", [], { firmScope: "all" });

  const load = useCallback(async () => { try { setErr(""); setRows((await call("/api/block-orders")).rows); } catch (e) { setErr((e as Error).message); } }, []);
  useEffect(() => { void load(); }, [load]);

  const shown = useMemo(() => (rows || []).filter((r) => (stageFilter === "open" ? !["Closed", "Cancelled"].includes(r.stage) : stageFilter === "late" ? r.late : !stageFilter || r.stage === stageFilter))
    .filter((r) => !search.trim() || `${r.orderNo} ${r.erp} ${r.itemName} ${r.partyName} ${r.supplierName} ${r.poNo} ${r.mrrNo}`.toLowerCase().includes(search.trim().toLowerCase())), [rows, stageFilter, search]);

  const npdOptions = useMemo(() => npdItems.filter((n) => s(n.erp)).map((n) => ({ value: s(n.erp), label: `${s(n.erp)} · ${s(n.itemName || n.name)}`, searchText: `${s(n.erp)} ${s(n.itemName || n.name)} ${s(n.customerName)}` })), [npdItems]);
  const supplierOptions = useMemo(() => (suppliers as any[]).filter((x) => s(x.active || "Yes") !== "No").map((x) => ({ value: s(x.id), label: s(x.name) })).sort((a, b) => a.label.localeCompare(b.label)), [suppliers]);
  const pickNpd = (erp: string) => {
    const n = npdItems.find((x) => s(x.erp) === erp) || {};
    setForm((f) => ({ ...(f || {}), erp, npdId: s(n.id), itemName: s(n.itemName || n.name), partyName: s(n.customerName), ply: s(n.ply), flute: s(n.fluteType), colours: [n.printingColour1, n.printingColour2, n.printingColour3].map(s).filter(Boolean).join(" / "), artworkUrl: s(n.url) }));
  };
  const saveForm = async () => {
    try { const res = await call("/api/block-orders", form); if (res.materialErp) alert(`${res.orderNo} created.\nBlock item: ${res.materialErp} · ${res.materialName}${res.materialCreated ? " (new item)" : " (existing item)"}`); setForm(null); await load(); } catch (e) { alert((e as Error).message); }
  };

  const excel = shown.map((r) => ({ "Order No": r.orderNo, Date: d(r.orderDate), ERP: r.erp, Item: r.itemName, Party: r.partyName, Artwork: artworkOf(r), "Block ERP": r.materialErp || "", "Block Item": r.materialName || "", Supplier: r.supplierName, Type: r.blockType, Thickness: r.blockThickness, Qty: r.quantity, Stage: r.stage, Late: r.late ? "Yes" : "", PO: r.poNo || "", "Dispatch Date": d(r.dispatchDate), Courier: r.courier || "", Docket: r.docketNo || "", MRR: r.mrrNo || "", Location: r.blockLocation || "", "Block No": r.blockNo || "" }));
  const TH = "border border-black px-2 py-2 text-[11px] font-black uppercase whitespace-nowrap";
  const TD = "border border-black px-2 py-1.5 text-xs align-top";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black pb-3">
        <h1 className="text-xl font-bold uppercase tracking-tight text-black">NPD App – Block Orders</h1>
        <div className="flex flex-wrap gap-2">
          <button className={`${btn} ${tab === "orders" ? "bg-black text-white" : "bg-white"}`} onClick={() => setTab("orders")}>Orders</button>
          {isAdmin ? <button className={`${btn} ${tab === "logins" ? "bg-black text-white" : "bg-white"}`} onClick={() => setTab("logins")}>Supplier Logins</button> : null}
        </div>
      </div>
      {tab === "logins" ? <SupplierLogins supplierOptions={supplierOptions} /> : (<>
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${box} max-w-xs`} placeholder="Search order, ERP, item, supplier, PO" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className={`${box} w-44`} value={stageFilter} onChange={(e) => setStageFilter(e.target.value)}>
            <option value="open">All open</option><option value="late">Late only</option><option value="">All</option>
            {STAGES.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <button className={`${btn} bg-white`} onClick={() => void load()}><RefreshCw className="inline h-3.5 w-3.5" /> Refresh</button>
          <ExcelExport data={excel} fileName={`Block_Orders_${todayIst()}`} sheetName="Block Orders" />
          <button className={`${btn} bg-blue-700 text-white`} onClick={() => setForm({ orderDate: todayIst(), quantity: 1, blockThickness: "4.7 mm", blockType: "Full Set" })}><Plus className="inline h-3.5 w-3.5" /> New Block Order</button>
        </div>
        {err ? <div className="rounded border-2 border-red-600 bg-red-50 p-3 text-sm font-bold text-red-700">{err}</div> : null}
        <div className="overflow-x-auto rounded border border-black bg-white">
          <table className="w-full border-collapse">
            <thead className="bg-blue-700 text-white"><tr>{["Order No", "Order Date", "Due Date", "ERP", "Item", "Party", "Artwork", "Block ERP", "Block Item", "Supplier", "Block Type", "Thickness", "Qty", "Stage", "Late", "Supplier Query", "PO No", "Dispatch Date", "Courier", "Docket No", "Slip Photo", "MRR No", "Received", "Location", "Block No", "Action"].map((h) => <th key={h} className={TH}>{h}</th>)}</tr></thead>
            <tbody>
              {!rows ? <tr><td colSpan={26} className="p-6 text-center text-sm font-bold text-slate-500">Loading…</td></tr> : shown.length === 0 ? <tr><td colSpan={26} className="p-6 text-center text-sm font-bold text-slate-500">No block orders.</td></tr> : shown.map((r) => (
                <tr key={r.id} className={r.late ? "bg-red-50" : ""}>
                  <td className={`${TD} whitespace-nowrap`}><button className="font-black text-blue-800 underline" onClick={() => setView(r)}>{r.orderNo}</button></td>
                  <td className={`${TD} whitespace-nowrap`}>{d(r.orderDate)}</td>
                  <td className={`${TD} whitespace-nowrap`}>{d(r.dueDate)}</td>
                  <td className={`${TD} whitespace-nowrap`}>{r.erp}</td>
                  <td className={`${TD} min-w-[200px] font-bold`}>{r.itemName}</td>
                  <td className={`${TD} min-w-[180px]`}>{r.partyName}</td>
                  <td className={`${TD} whitespace-nowrap`}>{artworkOf(r) ? <a className="font-bold text-blue-700 underline" href={artworkOf(r)} target="_blank" rel="noreferrer">Open</a> : "-"}</td>
                  <td className={`${TD} whitespace-nowrap font-bold`}>{r.materialErp || "-"}</td>
                  <td className={`${TD} min-w-[200px]`}>{r.materialName || "-"}</td>
                  <td className={TD}>{r.supplierName}</td>
                  <td className={`${TD} whitespace-nowrap`}>{r.blockType || "-"}</td>
                  <td className={`${TD} whitespace-nowrap`}>{r.blockThickness || "-"}</td>
                  <td className={`${TD} text-right`}>{r.quantity}</td>
                  <td className={`${TD} whitespace-nowrap`}><span className={`rounded px-1.5 py-0.5 font-bold ${STAGE_COLOR[r.stage] || ""}`}>{r.stage}</span></td>
                  <td className={`${TD} text-center font-black text-red-700`}>{r.late ? "LATE" : ""}</td>
                  <td className={`${TD} min-w-[140px] text-red-800`}>{r.stage === "Query" ? r.vendorNote || "" : ""}</td>
                  <td className={`${TD} whitespace-nowrap`}>{r.poNo || "-"}</td>
                  <td className={`${TD} whitespace-nowrap`}>{d(r.dispatchDate)}</td>
                  <td className={TD}>{r.courier || "-"}</td>
                  <td className={`${TD} whitespace-nowrap`}>{r.docketNo || "-"}</td>
                  <td className={TD}>{r.docketPhoto ? <a className="text-blue-700 underline" href={r.docketPhoto} target="_blank" rel="noreferrer">View</a> : "-"}</td>
                  <td className={`${TD} whitespace-nowrap`}>{r.mrrNo || "-"}</td>
                  <td className={`${TD} whitespace-nowrap`}>{d(r.receivedAt)}</td>
                  <td className={TD}>{r.blockLocation || "-"}</td>
                  <td className={`${TD} whitespace-nowrap`}>{r.blockNo || "-"}</td>
                  <td className={`${TD} whitespace-nowrap`}>
                    <div className="flex flex-col gap-1">
                      {r.stage === "New" || r.stage === "Query" ? <button className={`${btn} bg-white`} onClick={() => setForm({ ...r })}>Edit</button> : null}
                      {r.stage === "New" ? <button className={`${btn} bg-amber-400`} onClick={() => setAct({ order: r, to: "Order Placed" })}>Attach PO & Send</button> : null}
                      {r.stage === "Query" ? <button className={`${btn} bg-amber-400`} onClick={() => setAct({ order: r, to: "Order Placed" })}>Answer & Resend</button> : null}
                      {r.stage === "Dispatched" ? <button className={`${btn} bg-green-600 text-white`} onClick={() => setAct({ order: r, to: "Received" })}>Receive (MRR)</button> : null}
                      {r.stage === "Received" ? <button className={`${btn} bg-slate-800 text-white`} onClick={() => setAct({ order: r, to: "Closed" })}>Store & Close</button> : null}
                      {["New", "Order Placed", "Query", "Accepted"].includes(r.stage) ? <button className={`${btn} bg-white text-red-700`} onClick={() => setAct({ order: r, to: "Cancelled" })}>Cancel</button> : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>)}

      {form ? (
        <Modal title={form.id ? `Edit ${form.orderNo}` : "New Block Order"} onClose={() => setForm(null)} onSave={() => void saveForm()}>
          <label className="block text-xs font-black uppercase">Item (NPD)<Select value={s(form.erp)} onChange={pickNpd} options={npdOptions} placeholder="Type ERP or item name" compact /></label>
          {form.itemName ? <div className="rounded bg-slate-100 p-2 text-xs"><b>{form.itemName}</b><br />{form.partyName} · Ply {form.ply || "-"} · Flute {form.flute || "-"} · Colours {form.colours || "-"}{form.artworkUrl ? <> · <a className="text-blue-700 underline" href={form.artworkUrl} target="_blank" rel="noreferrer">Artwork</a></> : " · no artwork link"}</div> : null}
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-black uppercase">Block Thickness<select className={box} value={s(form.blockThickness)} onChange={(e) => setForm({ ...form, blockThickness: e.target.value })}><option>4.7 mm</option><option>2.8 mm</option></select></label>
            <label className="text-xs font-black uppercase">Type<select className={box} value={s(form.blockType)} onChange={(e) => setForm({ ...form, blockType: e.target.value })}><option>Full Set</option><option>Cut Piece</option></select></label>
            <label className="text-xs font-black uppercase">Quantity<input type="number" min={1} step={1} className={box} value={form.quantity ?? ""} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></label>
            <label className="text-xs font-black uppercase">Due Date<input type="date" className={box} value={s(form.dueDate)} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></label>
          </div>
          <label className="block text-xs font-black uppercase">Supplier<Select value={s(form.supplierId)} onChange={(v) => setForm({ ...form, supplierId: v })} options={supplierOptions} placeholder="Choose supplier" compact /></label>
          <label className="block text-xs font-black uppercase">Remarks<textarea className={box} rows={2} value={s(form.remarks)} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></label>
        </Modal>
      ) : null}
      {act ? <StageDialog order={act.order} to={act.to} onClose={() => setAct(null)} onDone={() => { setAct(null); void load(); }} /> : null}
      {view ? (
        <Modal title={`${view.orderNo} — history`} onClose={() => setView(null)}>
          <div className="space-y-1 text-sm">
            {(view.history || []).map((h: any) => <div key={h.id} className="border-b pb-1"><b>{h.stage}</b> · {new Date(h.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })} · {h.byName}{h.bySide === "vendor" ? " (supplier)" : ""}{h.note ? <div className="text-xs text-slate-600">{h.note}</div> : null}</div>)}
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function StageDialog({ order, to, onClose, onDone }: { order: Order; to: string; onClose: () => void; onDone: () => void }) {
  const [pos] = useData<any>("purchase-orders", [], { firmScope: "all" });
  const [mrrs] = useData<any>("material-in", [], { firmScope: "all", fields: ["id", "transactionNo", "supplierId", "date"] });
  const [v, setV] = useState<Record<string, string>>({});
  const poOpts = useMemo(() => (pos as any[]).filter((p) => s(p.supplierId) === s(order.supplierId)).sort((a, b) => s(b.poDate).localeCompare(s(a.poDate))).slice(0, 200).map((p) => ({ value: s(p.id), label: `${s(p.poNo)} · ${d(p.poDate)}` })), [pos, order.supplierId]);
  const mrrOpts = useMemo(() => (mrrs as any[]).filter((m) => s(m.supplierId) === s(order.supplierId)).sort((a, b) => s(b.date).localeCompare(s(a.date))).slice(0, 200).map((m) => ({ value: s(m.id), label: `${s(m.transactionNo)} · ${d(m.date)}` })), [mrrs, order.supplierId]);
  const go = async () => { try { await call(`/api/block-orders/${order.id}/stage`, { to, ...v }); onDone(); } catch (e) { alert((e as Error).message); } };
  return (
    <Modal title={`${order.orderNo} → ${to}`} onClose={onClose} onSave={() => void go()} saveLabel={to === "Cancelled" ? "Cancel order" : "Confirm"}>
      {to === "Order Placed" ? (<>
        {order.poNo ? <p className="text-sm">PO attached: <b>{order.poNo}</b></p> : null}
        <label className="block text-xs font-black uppercase">Purchase Order ({order.supplierName})<Select value={v.poId || ""} onChange={(x) => setV({ ...v, poId: x })} options={poOpts} placeholder={poOpts.length ? "Choose PO" : "No PO for this supplier yet"} compact /></label>
        <p className="text-xs text-slate-600">The order is then shown to the supplier on the vendor portal.</p>
      </>) : null}
      {to === "Received" ? <label className="block text-xs font-black uppercase">MRR ({order.supplierName})<Select value={v.mrrId || ""} onChange={(x) => setV({ ...v, mrrId: x })} options={mrrOpts} placeholder="Choose MRR" compact /></label> : null}
      {to === "Closed" ? <div className="grid grid-cols-2 gap-3"><label className="text-xs font-black uppercase">Block Location (rack)<input className={box} value={v.blockLocation || ""} onChange={(e) => setV({ ...v, blockLocation: e.target.value })} /></label><label className="text-xs font-black uppercase">Block No.<input className={box} value={v.blockNo || ""} onChange={(e) => setV({ ...v, blockNo: e.target.value })} /></label></div> : null}
      <label className="block text-xs font-black uppercase">Note<textarea className={box} rows={2} value={v.note || ""} onChange={(e) => setV({ ...v, note: e.target.value })} /></label>
    </Modal>
  );
}

function SupplierLogins({ supplierOptions }: { supplierOptions: { value: string; label: string }[] }) {
  const [rows, setRows] = useState<any[] | null>(null);
  const [f, setF] = useState<Record<string, string>>({});
  const [link, setLink] = useState("");
  const load = useCallback(async () => { try { setRows((await call("/api/vendor-users")).rows); } catch (e) { alert((e as Error).message); } }, []);
  useEffect(() => { void load(); }, [load]);
  const add = async () => { try { const r = await call("/api/vendor-users", f); setLink(r.setupLink); setF({}); await load(); } catch (e) { alert((e as Error).message); } };
  const [pw, setPw] = useState<{ id: string; name: string; a: string; b: string } | null>(null);
  const savePw = async () => {
    if (!pw) return;
    if (pw.a.length < 6) return alert("Password must be at least 6 characters.");
    if (pw.a !== pw.b) return alert("Both passwords must match.");
    try { await call("/api/vendor-users", { id: pw.id, newPassword: pw.a }); setPw(null); await load(); alert("Password set. The supplier can log in at vendor.lngrp.in now."); } catch (e) { alert((e as Error).message); }
  };
  const upd = async (body: Record<string, unknown>) => { try { const r = await call("/api/vendor-users", body); if (r.setupLink) setLink(r.setupLink); await load(); } catch (e) { alert((e as Error).message); } };
  return (
    <div className="space-y-3">
      <div className="grid gap-2 rounded border border-black bg-white p-3 md:grid-cols-4">
        <Select value={f.supplierId || ""} onChange={(v) => setF({ ...f, supplierId: v })} options={supplierOptions} placeholder="Supplier" compact />
        <input className={box} placeholder="Contact name" value={f.name || ""} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input className={box} placeholder="Mobile or email (login)" value={f.login || ""} onChange={(e) => setF({ ...f, login: e.target.value })} />
        <button className={`${btn} bg-blue-700 text-white`} onClick={() => void add()}>Add Login</button>
      </div>
      {link ? <div className="rounded border-2 border-green-700 bg-green-50 p-3 text-sm">Send this link to the supplier (WhatsApp / email) to set their password. Valid 7 days.<div className="mt-1 flex items-center gap-2 break-all font-mono text-xs">{link}<button className={`${btn} bg-white`} onClick={() => void navigator.clipboard?.writeText(link)}><Copy className="inline h-3.5 w-3.5" /> Copy</button></div></div> : null}
      <div className="overflow-x-auto rounded border border-black bg-white">
        <table className="w-full border-collapse text-xs">
          <thead className="bg-slate-100"><tr>{["Supplier", "Name", "Login", "Password set", "Active", "Last login", ""].map((h) => <th key={h} className="border border-black px-2 py-2 text-left font-black uppercase">{h}</th>)}</tr></thead>
          <tbody>
            {(rows || []).map((r) => (
              <tr key={r.id}><td className="border border-black px-2 py-1">{r.supplierName}</td><td className="border border-black px-2 py-1">{r.name}</td><td className="border border-black px-2 py-1">{r.login}</td><td className="border border-black px-2 py-1">{Number(r.hasPassword) ? "Yes" : "Not yet"}</td><td className="border border-black px-2 py-1">{r.active}</td><td className="border border-black px-2 py-1">{r.lastLogin ? new Date(r.lastLogin).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "-"}</td>
                <td className="border border-black px-2 py-1 whitespace-nowrap"><button className={`${btn} bg-white`} onClick={() => setPw({ id: r.id, name: `${r.supplierName || ""} · ${r.login}`, a: "", b: "" })}>Set password</button> <button className={`${btn} bg-white`} onClick={() => void upd({ id: r.id, resetPassword: true })}>New link</button> <button className={`${btn} bg-white`} onClick={() => void upd({ id: r.id, active: r.active === "Yes" ? "No" : "Yes" })}>{r.active === "Yes" ? "Stop" : "Start"}</button></td></tr>
            ))}
            {rows && rows.length === 0 ? <tr><td colSpan={7} className="p-4 text-center text-slate-500">No supplier logins yet.</td></tr> : null}
          </tbody>
        </table>
      </div>
      {pw ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded border-2 border-black bg-white p-4">
            <h3 className="text-lg font-black">Set password</h3>
            <p className="text-sm text-slate-600">{pw.name}</p>
            <input type="password" autoComplete="new-password" className="mt-3 w-full rounded border-2 border-black px-3 py-2" placeholder="New password (min 6)" value={pw.a} onChange={(e) => setPw({ ...pw, a: e.target.value })} />
            <input type="password" autoComplete="new-password" className="mt-2 w-full rounded border-2 border-black px-3 py-2" placeholder="Confirm password" value={pw.b} onChange={(e) => setPw({ ...pw, b: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") void savePw(); }} />
            <div className="mt-3 flex justify-end gap-2"><button className={`${btn} bg-white`} onClick={() => setPw(null)}>Cancel</button><button className={`${btn} bg-blue-700 text-white`} onClick={() => void savePw()}>Save</button></div>
          </div>
        </div>
      ) : null}
      <p className="text-xs text-slate-600">Suppliers log in at vendor.lngrp.in and see only their own orders.</p>
    </div>
  );
}

function Modal({ title, children, onClose, onSave, saveLabel = "Save" }: { title: string; children: React.ReactNode; onClose: () => void; onSave?: () => void; saveLabel?: string }) {
  return (
    <div className="fixed inset-0 z-[900] flex items-center justify-center bg-black/40 p-4">
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col rounded border-2 border-black bg-white shadow-[6px_6px_0px_0px_rgba(0,0,0,1)]">
        <div className="border-b-2 border-black bg-blue-700 px-4 py-3 text-sm font-black uppercase text-white">{title}</div>
        <div className="space-y-3 overflow-y-auto p-4">{children}</div>
        <div className="flex justify-end gap-2 border-t-2 border-black p-3">
          <button className={`${btn} bg-white`} onClick={onClose}>Close</button>
          {onSave ? <button className={`${btn} bg-blue-700 text-white`} onClick={onSave}>{saveLabel}</button> : null}
        </div>
      </div>
    </div>
  );
}
