import React, { useCallback, useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { Spinner } from "../components/Spinner";
import { useData } from "../hooks/useData";
import { authHeaders } from "../components/ReceiptEditor";
import type { Firm } from "../types";

// Bank Master (owner, 11-Dec-2026), in the Receipts section: the firms' bank accounts with their
// Tally bank ledger, statement folder and format, and the default account for receipts; and the
// TDS ledger of each firm in Tally. Admins edit; account numbers are masked for others.

type Account = { id: string; firmId: string; firmName: string; bankName: string; branch: string; ifsc: string; accountNo: string; masked: string; accountType: string; tallyLedger: string; statementFolder: string; statementFormat: string; isDefault: boolean; active: string };
const TYPES = ["Current", "CC/OD", "Savings", "Other"];
const FORMATS = ["Excel", "CSV", "PDF"];
const blank = (): Partial<Account> => ({ firmId: "", bankName: "", branch: "", ifsc: "", accountNo: "", accountType: "Current", tallyLedger: "", statementFolder: "", statementFormat: "Excel", isDefault: false, active: "Yes" });

export function BankMaster() {
  const [firms] = useData<Firm>("firms", [], { firmScope: "all" });
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [tds, setTds] = useState<Record<string, string>>({});
  const [canEdit, setCanEdit] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState<Partial<Account> | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/bank-accounts", { headers: authHeaders() });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || "Unable to load the Bank Master.");
      setAccounts(body.accounts || []);
      setTds(body.tdsLedgers || {});
      setCanEdit(Boolean(body.canEdit));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/bank-accounts", { method: "POST", headers: authHeaders(true), body: JSON.stringify(editing) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || "Unable to save.");
      setMessage("Bank account saved.");
      setEditing(null);
      void load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const saveTds = async (firmId: string) => {
    setError("");
    const response = await fetch("/api/firm-tally-settings", { method: "POST", headers: authHeaders(true), body: JSON.stringify({ firmId, tdsLedger: tds[firmId] || "" }) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) { setError(body?.error || "Unable to save the TDS ledger."); return; }
    setMessage("TDS ledger saved.");
  };

  const set = (patch: Partial<Account>) => setEditing((current) => ({ ...(current || {}), ...patch }));
  const input = "h-9 rounded border-2 border-black bg-yellow-50 px-2 text-xs font-semibold";
  const field = (label: string, node: React.ReactNode) => <label className="flex flex-col gap-0.5"><span className="text-[10px] font-black uppercase tracking-wide text-slate-600">{label}</span>{node}</label>;
  const th = "border border-black px-2 py-2 whitespace-nowrap";
  const td = "border border-black px-2 py-1.5 align-top";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 border-b border-black pb-3">
        <div className="mr-auto">
          <h2 className="text-xl font-bold uppercase tracking-tight text-black">Bank Master</h2>
          <p className="mt-1 text-xs font-semibold text-slate-700">Each firm's bank accounts with their Tally bank ledger and statement folder, and each firm's TDS ledger in Tally. Statement passwords go in the Password Master.</p>
        </div>
        {canEdit ? <button type="button" onClick={() => { setEditing(blank()); setMessage(""); }} className="flex h-9 items-center gap-1 rounded border-2 border-black bg-emerald-600 px-3 text-xs font-black uppercase text-white"><Plus size={14} /> Add Bank Account</button> : null}
      </div>
      {error ? <div className="rounded border-2 border-red-600 bg-red-50 p-2 text-sm font-semibold text-red-700">{error}</div> : null}
      {message ? <div className="rounded border-2 border-emerald-600 bg-emerald-50 p-2 text-sm font-semibold text-emerald-800">{message}</div> : null}

      {editing ? (
        <div className="space-y-3 rounded border-2 border-emerald-700 bg-emerald-50/40 p-3">
          <div className="flex items-center justify-between"><span className="text-sm font-black uppercase">{editing.id ? "Edit Bank Account" : "Add Bank Account"}</span><button type="button" title="Close" onClick={() => setEditing(null)}><X size={16} /></button></div>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
            {field("Firm", <select value={editing.firmId || ""} onChange={(event) => set({ firmId: event.target.value })} className={input}><option value="">Pick firm</option>{firms.map((firm) => <option key={firm.id} value={firm.id}>{firm.firmName}</option>)}</select>)}
            {field("Bank name", <input value={editing.bankName || ""} onChange={(event) => set({ bankName: event.target.value })} placeholder="State Bank of India" className={input} />)}
            {field("Branch", <input value={editing.branch || ""} onChange={(event) => set({ branch: event.target.value })} className={input} />)}
            {field("IFSC", <input value={editing.ifsc || ""} onChange={(event) => set({ ifsc: event.target.value.toUpperCase() })} placeholder="SBIN0001234" className={input} />)}
            {field("Account No.", <input value={editing.accountNo || ""} inputMode="numeric" onChange={(event) => set({ accountNo: event.target.value.replace(/\D/g, "") })} className={input} />)}
            {field("Account type", <select value={editing.accountType || ""} onChange={(event) => set({ accountType: event.target.value })} className={input}>{TYPES.map((type) => <option key={type}>{type}</option>)}</select>)}
            {field("Tally bank ledger", <input value={editing.tallyLedger || ""} onChange={(event) => set({ tallyLedger: event.target.value })} placeholder="Exact name in Tally" className={input} />)}
            {field("Statement folder", <input value={editing.statementFolder || ""} onChange={(event) => set({ statementFolder: event.target.value })} placeholder="SBI-LNCB2" className={input} />)}
            {field("Statement format", <select value={editing.statementFormat || ""} onChange={(event) => set({ statementFormat: event.target.value })} className={input}>{FORMATS.map((format) => <option key={format}>{format}</option>)}</select>)}
            {field("Active", <select value={editing.active || "Yes"} onChange={(event) => set({ active: event.target.value })} className={input}><option>Yes</option><option>No</option></select>)}
            <label className="flex items-center gap-2 pt-4 text-xs font-bold"><input type="checkbox" checked={Boolean(editing.isDefault)} onChange={(event) => set({ isDefault: event.target.checked })} /> Default for receipts of this firm</label>
          </div>
          <button type="button" disabled={saving} onClick={() => void save()} className="h-9 rounded border-2 border-black bg-emerald-600 px-4 text-xs font-black uppercase text-white disabled:opacity-50">Save</button>
        </div>
      ) : null}

      <div className="overflow-x-auto rounded border-2 border-black">
        <table className="min-w-full border-collapse text-xs">
          <thead className="bg-[#0e7a63] text-left uppercase text-white">
            <tr>{["Firm", "Bank", "Branch / IFSC", "Account No.", "Type", "Tally Bank Ledger", "Statement folder", "Format", "Default", "Active", ""].map((head) => <th key={head} className={th}>{head}</th>)}</tr>
          </thead>
          <tbody>
            {loading && !accounts.length ? <tr><td colSpan={11} className="h-16 text-center"><Spinner /></td></tr> : null}
            {!loading && !accounts.length ? <tr><td colSpan={11} className="h-16 text-center font-semibold text-slate-600">No bank accounts yet.</td></tr> : null}
            {accounts.map((account) => (
              <tr key={account.id} className={account.active === "No" ? "text-slate-400" : ""}>
                <td className={td}>{account.firmName}</td>
                <td className={`${td} font-bold`}>{account.bankName}</td>
                <td className={td}>{account.branch || "-"}<div className="text-[11px] text-slate-600">{account.ifsc || ""}</div></td>
                <td className={`${td} font-mono`}>{account.accountNo}</td>
                <td className={td}>{account.accountType || "-"}</td>
                <td className={`${td} font-semibold`}>{account.tallyLedger || <span className="text-red-700">not set</span>}</td>
                <td className={td}>{account.statementFolder || "-"}</td>
                <td className={td}>{account.statementFormat || "-"}</td>
                <td className={td}>{account.isDefault ? "Yes" : ""}</td>
                <td className={td}>{account.active}</td>
                <td className={td}>{canEdit ? <button type="button" onClick={() => { setEditing({ ...account }); setMessage(""); }} className="font-bold text-indigo-700 underline">Edit</button> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-black uppercase">TDS ledger in Tally, by firm</h3>
        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          {firms.map((firm) => (
            <div key={firm.id} className="flex items-center gap-2 rounded border-2 border-black bg-white p-2">
              <span className="w-48 text-xs font-bold">{firm.firmName}</span>
              <input value={tds[firm.id] || ""} disabled={!canEdit} onChange={(event) => setTds((current) => ({ ...current, [firm.id]: event.target.value }))} placeholder="e.g. TDS Receivable" className="h-9 flex-1 rounded border-2 border-black bg-yellow-50 px-2 text-xs disabled:bg-slate-100" />
              {canEdit ? <button type="button" onClick={() => void saveTds(firm.id)} className="h-9 rounded border-2 border-black bg-white px-3 text-[11px] font-black uppercase">Save</button> : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
