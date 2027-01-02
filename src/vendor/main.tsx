import { StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../index.css";

// Owner, 02-Jan-2027: LNGRP supplier portal (vendors.system.lngrp.in). A supplier logs in and sees only
// their own block orders: Accept, Ask a question, or Mark as Sent with courier details and slip photo.
type Order = { id: string; orderNo: string; orderDate: string; dueDate: string | null; erp: string; itemName: string; partyName: string; ply: string; flute: string; artworkUrl: string; blockThickness: string; blockType: string; quantity: number; remarks: string; stage: string; poNo: string | null; dispatchDate: string | null; courier: string | null; docketNo: string | null; docketPhoto: string | null; vendorNote: string | null; receivedAt: string | null; mrrNo: string | null };

const TOKEN_KEY = "lngrpVendorToken";
const getToken = () => { try { return localStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; } };
const setToken = (v: string) => { try { if (v) localStorage.setItem(TOKEN_KEY, v); else localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ } };
const d = (iso?: string | null) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("-") : "-");

async function api(path: string, body?: unknown) {
  const r = await fetch(`/vendor-api${path}`, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== "/login") { setToken(""); window.location.reload(); }
  if (!r.ok) throw new Error(data.error || `Error ${r.status}`);
  return data;
}

const input = "w-full rounded-lg border-2 border-slate-300 px-3 py-2.5 text-base focus:border-blue-600 focus:outline-none";
const btn = "rounded-lg px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50";

function SetPassword({ token }: { token: string }) {
  const [p1, setP1] = useState(""); const [p2, setP2] = useState(""); const [msg, setMsg] = useState(""); const [done, setDone] = useState(false);
  const save = async () => {
    if (p1.length < 8) return setMsg("Password must be at least 8 characters.");
    if (p1 !== p2) return setMsg("Both passwords must match.");
    try { await api("/set-password", { token, password: p1 }); setDone(true); } catch (e) { setMsg((e as Error).message); }
  };
  return (
    <Card title="Set your password">
      {done ? <><p className="text-sm">Password saved. You can log in now.</p><button className={`${btn} mt-3 bg-blue-700`} onClick={() => { window.location.hash = ""; window.location.reload(); }}>Go to login</button></> : <>
        <input type="password" className={input} placeholder="New password (min 8)" value={p1} onChange={(e) => setP1(e.target.value)} />
        <input type="password" className={`${input} mt-2`} placeholder="Type it again" value={p2} onChange={(e) => setP2(e.target.value)} />
        {msg ? <p className="mt-2 text-sm font-bold text-red-700">{msg}</p> : null}
        <button className={`${btn} mt-3 w-full bg-blue-700`} onClick={() => void save()}>Save password</button>
      </>}
    </Card>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [login, setLogin] = useState(""); const [password, setPassword] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setMsg("");
    try { const r = await api("/login", { login, password }); setToken(r.token); try { localStorage.setItem("lngrpVendorName", `${r.name} · ${r.supplierName || ""}`); } catch { /* ignore */ } onDone(); } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Card title="Supplier login">
      <input className={input} placeholder="Mobile number or email" value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" />
      <input type="password" className={`${input} mt-2`} placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void go(); }} autoComplete="current-password" />
      {msg ? <p className="mt-2 text-sm font-bold text-red-700">{msg}</p> : null}
      <button disabled={busy} className={`${btn} mt-3 w-full bg-blue-700`} onClick={() => void go()}>{busy ? "Logging in…" : "Log in"}</button>
      <p className="mt-3 text-xs text-slate-500">Forgot password? Ask LNGRP for a new link.</p>
    </Card>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="mx-auto mt-10 w-full max-w-sm rounded-xl border bg-white p-5 shadow"><h1 className="mb-4 text-lg font-black">{title}</h1>{children}</div>;
}

const STAGE_COLOR: Record<string, string> = { "Order Placed": "bg-amber-100 text-amber-900", Query: "bg-red-100 text-red-800", Accepted: "bg-blue-100 text-blue-900", Dispatched: "bg-indigo-100 text-indigo-900", Received: "bg-green-100 text-green-900", Closed: "bg-slate-200 text-slate-700", Cancelled: "bg-slate-200 text-slate-500" };

function Orders() {
  const [rows, setRows] = useState<Order[] | null>(null);
  const [tab, setTab] = useState<"open" | "sent" | "done">("open");
  const [open, setOpen] = useState<Order | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => { try { setErr(""); setRows((await api("/orders")).rows); } catch (e) { setErr((e as Error).message); } }, []);
  useEffect(() => { void load(); }, [load]);
  const groups = { open: ["Order Placed", "Query", "Accepted"], sent: ["Dispatched"], done: ["Received", "Closed", "Cancelled"] };
  const shown = (rows || []).filter((r) => groups[tab].includes(r.stage));
  let who = ""; try { who = localStorage.getItem("lngrpVendorName") || ""; } catch { /* ignore */ }
  return (
    <div className="mx-auto max-w-3xl p-3">
      <div className="flex items-center justify-between py-2">
        <div><div className="text-lg font-black">LNGRP · My Orders</div><div className="text-xs text-slate-600">{who}</div></div>
        <button className="text-sm font-bold text-blue-700" onClick={() => { setToken(""); window.location.reload(); }}>Log out</button>
      </div>
      <div className="mb-3 flex gap-2">
        {([["open", "To do"], ["sent", "Sent"], ["done", "Completed"]] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`rounded-full px-4 py-1.5 text-sm font-bold ${tab === k ? "bg-blue-700 text-white" : "bg-white text-slate-700 border"}`}>{l} ({(rows || []).filter((r) => groups[k].includes(r.stage)).length})</button>
        ))}
      </div>
      {err ? <p className="text-sm font-bold text-red-700">{err}</p> : null}
      {!rows ? <p className="text-sm text-slate-500">Loading…</p> : shown.length === 0 ? <p className="rounded-lg border bg-white p-4 text-sm text-slate-600">No orders here.</p> : (
        <div className="space-y-2">
          {shown.map((o) => (
            <button key={o.id} onClick={() => setOpen(o)} className="block w-full rounded-lg border bg-white p-3 text-left shadow-sm">
              <div className="flex items-center justify-between gap-2"><span className="font-black">{o.orderNo}</span><span className={`rounded px-2 py-0.5 text-xs font-bold ${STAGE_COLOR[o.stage] || ""}`}>{o.stage}</span></div>
              <div className="mt-1 text-sm">{o.itemName}</div>
              <div className="mt-1 text-xs text-slate-600">{o.blockType} · {o.blockThickness} · Qty {o.quantity} · Ordered {d(o.orderDate)}{o.dueDate ? ` · Due ${d(o.dueDate)}` : ""}{o.poNo ? ` · PO ${o.poNo}` : ""}</div>
            </button>
          ))}
        </div>
      )}
      {open ? <OrderDetail order={open} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); void load(); }} /> : null}
    </div>
  );
}

function OrderDetail({ order: o, onClose, onChanged }: { order: Order; onClose: () => void; onChanged: () => void }) {
  const [mode, setMode] = useState<"" | "query" | "dispatch">("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(new Date(Date.now() + 19800000).toISOString().slice(0, 10));
  const [courier, setCourier] = useState(""); const [docketNo, setDocketNo] = useState(""); const [photo, setPhoto] = useState("");
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState("");
  const act = async (action: string, body: Record<string, unknown>) => { setBusy(true); setMsg(""); try { await api(`/orders/${o.id}/${action}`, body); onChanged(); } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); } };
  const pickPhoto = (file?: File) => {
    if (!file) return;
    const img = new Image(); const reader = new FileReader();
    reader.onload = () => { img.onload = () => { const scale = Math.min(1, 1600 / Math.max(img.width, img.height)); const c = document.createElement("canvas"); c.width = img.width * scale; c.height = img.height * scale; c.getContext("2d")?.drawImage(img, 0, 0, c.width, c.height); setPhoto(c.toDataURL("image/jpeg", 0.8)); }; img.src = String(reader.result); };
    reader.readAsDataURL(file);
  };
  const row = (l: string, v: React.ReactNode) => <div className="flex justify-between gap-3 border-b py-1.5 text-sm"><span className="text-slate-500">{l}</span><span className="text-right font-semibold">{v || "-"}</span></div>;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-4 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex items-center justify-between"><span className="text-lg font-black">{o.orderNo}</span><button className="text-2xl leading-none" onClick={onClose}>×</button></div>
        {row("Status", o.stage)}{row("Item", o.itemName)}{row("ERP", o.erp)}{row("Party", o.partyName)}{row("Block", `${o.blockType || "-"} · ${o.blockThickness || "-"}`)}{row("Quantity", o.quantity)}
        {row("Ply / Flute", `${o.ply || "-"} / ${o.flute || "-"}`)}{row("Order date", d(o.orderDate))}{row("Due date", d(o.dueDate))}{row("Our PO", o.poNo)}{row("Remarks", o.remarks)}
        {row("Artwork", o.artworkUrl ? <a className="text-blue-700 underline" href={o.artworkUrl} target="_blank" rel="noreferrer">Open artwork</a> : "-")}
        {o.stage === "Dispatched" || o.receivedAt ? <>{row("Sent on", d(o.dispatchDate))}{row("Courier", `${o.courier || "-"}${o.docketNo ? ` · ${o.docketNo}` : ""}`)}{row("Slip photo", o.docketPhoto ? <a className="text-blue-700 underline" href={o.docketPhoto} target="_blank" rel="noreferrer">View</a> : "-")}</> : null}
        {o.receivedAt ? row("Received by LNGRP", `${d(o.receivedAt)}${o.mrrNo ? ` · MRR ${o.mrrNo}` : ""}`) : null}
        {msg ? <p className="mt-2 text-sm font-bold text-red-700">{msg}</p> : null}
        {(o.stage === "Order Placed" || o.stage === "Query") && mode === "" ? (
          <div className="mt-3 flex gap-2"><button disabled={busy} className={`${btn} flex-1 bg-green-700`} onClick={() => void act("accept", {})}>Accept</button>{o.stage === "Order Placed" ? <button className={`${btn} flex-1 bg-amber-600`} onClick={() => setMode("query")}>Ask a question</button> : null}</div>
        ) : null}
        {mode === "query" ? (<div className="mt-3"><textarea className={input} rows={3} placeholder="Your question" value={note} onChange={(e) => setNote(e.target.value)} /><button disabled={busy} className={`${btn} mt-2 w-full bg-amber-600`} onClick={() => void act("query", { note })}>Send question</button></div>) : null}
        {o.stage === "Accepted" && mode === "" ? <button className={`${btn} mt-3 w-full bg-indigo-700`} onClick={() => setMode("dispatch")}>Mark as Sent</button> : null}
        {mode === "dispatch" ? (
          <div className="mt-3 space-y-2">
            <label className="block text-xs font-bold">Sending date<input type="date" className={input} value={date} onChange={(e) => setDate(e.target.value)} /></label>
            <input className={input} placeholder="Courier / transport name" value={courier} onChange={(e) => setCourier(e.target.value)} />
            <input className={input} placeholder="Docket / LR number" value={docketNo} onChange={(e) => setDocketNo(e.target.value)} />
            <label className="block text-xs font-bold">Courier slip photo<input type="file" accept="image/*" capture="environment" className="mt-1 block w-full text-sm" onChange={(e) => pickPhoto(e.target.files?.[0])} /></label>
            {photo ? <img src={photo} alt="Slip" className="max-h-40 rounded border" /> : null}
            <button disabled={busy} className={`${btn} w-full bg-indigo-700`} onClick={() => void act("dispatch", { dispatchDate: date, courier, docketNo, docketPhoto: photo })}>{busy ? "Saving…" : "Confirm sent"}</button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Landing({ onLogin }: { onLogin: () => void }) {
  const steps = [
    ["1", "Get the order", "LNGRP sends you the block order with artwork and PO."],
    ["2", "Accept", "Accept it, or ask a question right on the order."],
    ["3", "Dispatch", "Enter courier, docket no. and a photo from your phone."],
    ["4", "We receive", "LNGRP receives it and you can see the status."],
  ];
  const perks = [
    ["All orders in one place", "New, accepted, sent and closed orders with dates."],
    ["Quick questions", "Ask about an order and get the answer on the same page."],
    ["Works on mobile", "Open it on any phone or computer. No app to install."],
  ];
  return (
    <div className="min-h-screen bg-white text-slate-800">
      <header className="sticky top-0 z-10 border-b bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2"><img src="/app-favicon" alt="" className="h-9 w-9 rounded" /><span className="text-xl font-black tracking-wide text-blue-900">LNGRP</span></div>
          <button className={`${btn} bg-blue-700`} onClick={onLogin}>Supplier Login</button>
        </div>
      </header>
      <section className="bg-gradient-to-br from-blue-900 via-blue-800 to-sky-600 text-white">
        <div className="mx-auto max-w-5xl px-4 py-16 md:py-24">
          <p className="text-sm font-bold uppercase tracking-widest text-sky-200">LNGRP Supplier Portal</p>
          <h1 className="mt-3 text-3xl font-black leading-tight md:text-5xl">Receive and manage your LNGRP orders online</h1>
          <p className="mt-4 max-w-2xl text-base text-sky-100 md:text-lg">See new orders, accept them, ask questions and share dispatch details, all from your phone.</p>
          <button className="mt-8 rounded-lg bg-white px-6 py-3 text-base font-bold text-blue-900 shadow hover:bg-sky-50" onClick={onLogin}>Log in</button>
        </div>
      </section>
      <section className="mx-auto max-w-5xl px-4 py-14">
        <h2 className="text-2xl font-black text-blue-900">How it works</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 md:grid-cols-4">
          {steps.map(([n, t, d]) => (
            <div key={n} className="rounded-xl border bg-slate-50 p-5">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-blue-700 font-black text-white">{n}</div>
              <h3 className="mt-3 font-bold">{t}</h3><p className="mt-1 text-sm text-slate-600">{d}</p>
            </div>
          ))}
        </div>
      </section>
      <section className="bg-slate-50">
        <div className="mx-auto grid max-w-5xl gap-4 px-4 py-14 md:grid-cols-3">
          {perks.map(([t, d]) => (<div key={t} className="rounded-xl bg-white p-5 shadow-sm"><h3 className="font-bold text-blue-900">{t}</h3><p className="mt-1 text-sm text-slate-600">{d}</p></div>))}
        </div>
      </section>
      <section className="mx-auto max-w-5xl px-4 py-14 text-center">
        <h2 className="text-2xl font-black text-blue-900">Need access?</h2>
        <p className="mt-2 text-slate-600">Contact the LNGRP purchase team to get your supplier login.</p>
        <button className={`${btn} mt-5 bg-blue-700`} onClick={onLogin}>I already have a login</button>
      </section>
      <footer className="border-t py-6 text-center text-xs text-slate-500">© {new Date().getFullYear()} LNGRP. All rights reserved.</footer>
    </div>
  );
}

function App() {
  const [authed, setAuthed] = useState(Boolean(getToken()));
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => { const f = () => setHash(window.location.hash); window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, []);
  const m = /set-password\?token=([a-f0-9]+)/.exec(hash);
  if (m) return <div className="min-h-screen bg-slate-100"><SetPassword token={m[1]} /></div>;
  if (authed) return <div className="min-h-screen bg-slate-100"><Orders /></div>;
  if (hash.startsWith("#/login")) return <div className="min-h-screen bg-slate-100"><div className="px-4 pt-4"><button className="text-sm font-bold text-blue-700" onClick={() => { window.location.hash = ""; }}>← Back</button></div><Login onDone={() => setAuthed(true)} /></div>;
  return <Landing onLogin={() => { window.location.hash = "#/login"; }} />;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
