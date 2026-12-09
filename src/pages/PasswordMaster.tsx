import React, { useCallback, useEffect, useMemo, useState } from "react";
import { KeyRound } from "lucide-react";
import { useData } from "../hooks/useData";
import { Spinner } from "../components/Spinner";
import type { Company, Supplier } from "../types";

// Password Master (owner, 9-Dec-2026): passwords of the parties that send password-protected
// POs. A locked PDF or zip from mail or WhatsApp is opened with these; a file none opens stays
// on the task as it is. Open to Admin and to users given this menu.

type Row = { id: string; companyId: string; partyName: string; documentType: string; masked: string; readable: boolean; active: string; addedBy: string; addedAt: string; updatedBy: string; updatedAt: string };
type Draft = { companyId: string; partyName: string; documentType: string; password: string; active: string };

// Business documents; a new type can be typed in.
const TYPES = ["Purchase Order", "Bank Statement", "Invoice", "Delivery Schedule", "Debit Note", "Credit Note", "Ledger Statement"];
const blank: Draft = { companyId: "", partyName: "", documentType: "Purchase Order", password: "", active: "Yes" };
const token = () => localStorage.getItem("authToken") || "";
const when = (value: string) => { const date = new Date(value); return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); };
const cell = "border border-black px-2 py-1.5 align-middle text-sm text-black";
const input = "w-full rounded border-2 border-black bg-white px-2 py-1 text-sm font-semibold";

export function PasswordMaster() {
  const [companies] = useData<Company>("companies", []);
  const [suppliers] = useData<Supplier>("suppliers", []);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [draft, setDraft] = useState<Draft>(blank);
  const [editId, setEditId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Record<string, string>>({});

  const types = useMemo(() => [...new Set([...TYPES, ...rows.map((row) => row.documentType)])].filter(Boolean), [rows]);
  // Buyers (Companies Master) and suppliers (Vendors), searchable by typing; any other name can be typed in.
  const parties = useMemo(() => {
    const list = [
      ...companies.filter((company) => String((company as any).active || "Yes") !== "No").map((company) => ({ id: String(company.id), name: String(company.name || ""), label: `${company.name} · Buyer` })),
      ...suppliers.filter((supplier) => String(supplier.active || "Yes") !== "No").map((supplier) => ({ id: `supplier:${supplier.id}`, name: String(supplier.name || ""), label: `${supplier.name} · Supplier` })),
    ].filter((party) => party.name.trim());
    return list.sort((a, b) => a.label.localeCompare(b.label));
  }, [companies, suppliers]);
  const partyText = (draftValue: Draft) => { const found = parties.find((party) => party.id === draftValue.companyId); return found ? found.label : draftValue.partyName; };
  const setParty = (text: string) => {
    const found = parties.find((party) => party.label === text);
    setDraft((prev) => ({ ...prev, companyId: found ? found.id : "", partyName: found ? found.name : text }));
  };
  const kindOf = (row: Row) => (row.companyId.startsWith("supplier:") ? "Supplier" : row.companyId ? "Buyer" : row.partyName ? "Typed in" : "Any");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/password-master", { headers: { Authorization: `Bearer ${token()}` } });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || "Unable to load the passwords.");
      setRows(Array.isArray(data) ? data : []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const send = async (url: string, method: string, body?: unknown) => {
    const response = await fetch(url, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}` }, body: body ? JSON.stringify(body) : undefined });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error || "Unable to save.");
    return data;
  };

  const save = async () => {
    if (!editId && !draft.password) return setError("Enter the password.");
    setBusy(true);
    setError("");
    try {
      await send(editId ? `/api/password-master/${encodeURIComponent(editId)}` : "/api/password-master", editId ? "PUT" : "POST", draft);
      setMessage(editId ? "Password updated." : "Password saved. Locked files of the last 45 days are being tried with it now.");
      setDraft(blank);
      setEditId(null);
      setShown({});
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (row: Row) => {
    setBusy(true);
    setError("");
    try {
      await send(`/api/password-master/${encodeURIComponent(row.id)}`, "PUT", { companyId: row.companyId, partyName: row.partyName, documentType: row.documentType, password: "", active: row.active === "Yes" ? "No" : "Yes" });
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (row: Row) => {
    if (!window.confirm(`Delete the password of ${row.partyName || "this entry"}?`)) return;
    setBusy(true);
    try {
      await send(`/api/password-master/${encodeURIComponent(row.id)}`, "DELETE");
      setMessage("Password deleted.");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const reveal = async (row: Row) => {
    if (shown[row.id] !== undefined) return setShown((prev) => { const next = { ...prev }; delete next[row.id]; return next; });
    try {
      const data = await send(`/api/password-master/${encodeURIComponent(row.id)}/show`, "GET");
      setShown((prev) => ({ ...prev, [row.id]: String(data?.password || "") }));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const editorCells = (
    <>
      <td className={cell}>
        <input type="text" list="password-parties" value={partyText(draft)} onChange={(event) => setParty(event.target.value)} placeholder="Search buyer or supplier, or type a name (empty = any party)" className={input} aria-label="Party" />
        <datalist id="password-parties">{parties.map((party) => <option key={party.id} value={party.label} />)}</datalist>
      </td>
      <td className={`${cell} text-xs font-semibold`}>{draft.companyId.startsWith("supplier:") ? "Supplier" : draft.companyId ? "Buyer" : draft.partyName.trim() ? "Typed in" : "Any"}</td>
      <td className={cell}>
        <input type="text" list="password-doc-types" maxLength={40} value={draft.documentType} onChange={(event) => setDraft((prev) => ({ ...prev, documentType: event.target.value }))} placeholder="e.g. Purchase Order" className={input} aria-label="Document Type" />
        <datalist id="password-doc-types">{types.map((type) => <option key={type} value={type} />)}</datalist>
      </td>
      <td className={cell}>
        <input type="text" autoComplete="off" spellCheck={false} value={draft.password} onChange={(event) => setDraft((prev) => ({ ...prev, password: event.target.value }))} placeholder={editId ? "Leave empty to keep" : "Password"} className={input} aria-label="Password" />
      </td>
      <td className={cell} colSpan={2}>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void save()} className="rounded bg-rose-700 px-3 py-1 text-sm font-bold text-white disabled:opacity-50">{busy ? <Spinner size={14} className="text-white" /> : editId ? "Save" : "Add"}</button>
          {editId ? <button type="button" onClick={() => { setEditId(null); setDraft(blank); }} className="rounded border-2 border-black bg-white px-3 py-1 text-sm font-bold">Cancel</button> : null}
        </div>
      </td>
    </>
  );

  return (
    <div className="w-full max-w-5xl space-y-4">
      <div className="border-b border-black pb-3">
        <h2 className="flex items-center gap-2 text-xl font-bold uppercase tracking-tight text-black"><KeyRound className="h-6 w-6 text-rose-700" /> Password Master</h2>
        <p className="mt-1 text-xs font-semibold text-black">Passwords of parties that send password-protected POs. Document Type (Purchase Order, Bank Statement, …) is for your reference; pick one or type a new one. A locked PDF or zip from mail or WhatsApp is tried with every saved password, and the AI reads the opened copy. A file no password opens stays on the task as it is, with a remark.</p>
      </div>
      {message ? <div role="status" className="rounded border-2 border-emerald-700 bg-emerald-100 px-4 py-2 text-sm font-bold text-emerald-900">{message}</div> : null}
      {error ? <div className="rounded border-2 border-red-600 bg-red-50 px-4 py-2 text-sm font-bold text-red-700">{error}</div> : null}

      <div data-plain-table>
        <table className="w-full table-fixed border-collapse bg-white">
          <colgroup><col style={{ width: "24%" }} /><col style={{ width: "9%" }} /><col style={{ width: "15%" }} /><col style={{ width: "19%" }} /><col style={{ width: "17%" }} /><col style={{ width: "16%" }} /></colgroup>
          <thead>
            <tr className="bg-rose-700 text-left text-xs font-bold uppercase text-white">
              <th className="border border-black px-2 py-1.5">Party</th>
              <th className="border border-black px-2 py-1.5">Party Type</th>
              <th className="border border-black px-2 py-1.5">Document Type</th>
              <th className="border border-black px-2 py-1.5">Password</th>
              <th className="border border-black px-2 py-1.5">Saved by</th>
              <th className="border border-black px-2 py-1.5">Action</th>
            </tr>
          </thead>
          <tbody>
            {!editId && <tr className="bg-rose-50">{editorCells}</tr>}
            {loading ? (
              <tr><td className={cell} colSpan={6}><div className="flex justify-center p-4"><Spinner size={20} /></div></td></tr>
            ) : rows.length === 0 ? (
              <tr><td className={`${cell} text-center font-semibold`} colSpan={6}>No passwords yet. Add the first one above.</td></tr>
            ) : rows.map((row) => editId === row.id ? (
              <tr key={row.id} className="bg-sky-50">{editorCells}</tr>
            ) : (
              <tr key={row.id} className={row.active === "Yes" ? "" : "bg-red-50"}>
                <td className={`${cell} break-words font-semibold`}>{row.partyName || "Any party"}</td>
                <td className={cell}>{kindOf(row)}</td>
                <td className={cell}>{row.documentType}</td>
                <td className={cell}>
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 break-all font-mono">{shown[row.id] !== undefined ? shown[row.id] : row.readable ? row.masked : "Cannot be read, enter it again"}</span>
                    {row.readable ? <button type="button" onClick={() => void reveal(row)} className="text-[11px] font-bold text-sky-700 underline">{shown[row.id] !== undefined ? "Hide" : "Show"}</button> : null}
                  </div>
                </td>
                <td className={`${cell} text-xs`}>{row.updatedBy || row.addedBy}<br />{when(row.updatedAt || row.addedAt)}</td>
                <td className={cell}>
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" role="switch" aria-checked={row.active === "Yes"} title={row.active === "Yes" ? "On: tried on locked files" : "Off: not tried"} disabled={busy} onClick={() => void toggle(row)} className={`relative h-5 w-9 shrink-0 rounded-full transition ${row.active === "Yes" ? "bg-emerald-600" : "bg-red-300"}`}>
                      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition ${row.active === "Yes" ? "left-[18px]" : "left-0.5"}`} />
                    </button>
                    <button type="button" onClick={() => { setEditId(row.id); setDraft({ companyId: row.companyId, partyName: row.partyName, documentType: row.documentType, password: "", active: row.active }); setMessage(""); }} className="text-[11px] font-bold text-sky-700 underline">Edit</button>
                    <button type="button" disabled={busy} onClick={() => void remove(row)} className="text-[11px] font-bold text-red-700 underline disabled:opacity-50">Delete</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
