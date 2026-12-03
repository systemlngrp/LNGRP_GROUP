import React, { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useAuth } from "../auth/AuthContext";

// COA Edit Rights (owner's rule, 3-Dec-2026): Admin picks the users who may edit the values the
// COA Form fetches (ERP, Item, Invoice No./Qty, Batch No., locked parameter cells). Admin always can.

type Row = { id: string; userId: string; name: string; role: string; designation: string; status: string; allowed: boolean };

const headers = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` });

export function CoaEditRights() {
  const { user } = useAuth();
  const isAdmin = user?.role === "Admin";
  const [rows, setRows] = useState<Row[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/coa-edit-rights", { headers: headers() });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Could not load users.");
      const list: Row[] = Array.isArray(payload) ? payload : [];
      setRows(list);
      setPicked(new Set(list.filter((row) => row.allowed && row.role !== "Admin").map((row) => row.id)));
      setMessage("");
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { if (isAdmin) void load(); }, [isAdmin]);

  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((row) => (showInactive || row.status !== "Inactive"))
      .filter((row) => words.every((word) => `${row.name} ${row.userId} ${row.role} ${row.designation}`.toLowerCase().includes(word)));
  }, [rows, search, showInactive]);
  const saved = useMemo(() => new Set(rows.filter((row) => row.allowed && row.role !== "Admin").map((row) => row.id)), [rows]);
  const dirty = saved.size !== picked.size || [...picked].some((id) => !saved.has(id));

  const toggle = (id: string) => setPicked((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const save = async () => {
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/coa-edit-rights", { method: "PUT", headers: headers(), body: JSON.stringify({ userIds: [...picked] }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || "Could not save.");
      await load();
      setMessage(`Saved. ${picked.size} user${picked.size === 1 ? "" : "s"} (besides Admin) can edit COA fetched values. They may need to reload the app.`);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (!isAdmin) {
    return <div className="rounded border-2 border-black bg-amber-50 p-6 text-center text-sm font-bold text-amber-900">Only Admin can manage COA edit rights.</div>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black pb-3">
        <div>
          <h2 className="text-xl font-bold uppercase">COA Edit Rights</h2>
          <p className="text-sm font-semibold text-slate-600">Ticked users may edit the values the COA Form fetches (ERP, Item, Invoice No. / Qty, Batch No. and locked parameter cells). Admin always can.</p>
        </div>
        <button type="button" onClick={() => void save()} disabled={saving || loading || !dirty} className="rounded border-2 border-black bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-40">{saving ? "Saving…" : "Save"}</button>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded border border-black bg-white p-3">
        <div className="relative min-w-[240px] flex-1"><Search className="absolute left-2 top-2.5 text-slate-400" size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search user" className="w-full rounded border-2 border-black py-2 pl-8 pr-2 text-sm" /></div>
        <label className="flex items-center gap-2 text-xs font-bold"><input type="checkbox" checked={showInactive} onChange={(event) => setShowInactive(event.target.checked)} />Show inactive users</label>
        <span className="text-xs font-bold text-slate-700">{picked.size} user{picked.size === 1 ? "" : "s"} ticked</span>
      </div>

      {message ? <div className="rounded border-2 border-black bg-slate-50 p-3 text-sm font-bold">{message}</div> : null}

      <div className="overflow-x-auto rounded border border-black bg-white">
        <table className="min-w-full border-collapse text-sm">
          <thead className="bg-slate-100">
            <tr>
              {["Can edit", "Name", "User ID", "Role", "Designation", "Status"].map((heading) => <th key={heading} className="border border-black px-3 py-2 text-left text-xs font-black uppercase">{heading}</th>)}
            </tr>
          </thead>
          <tbody>
            {loading ? <tr><td colSpan={6} className="px-3 py-8 text-center">Loading…</td></tr>
              : shown.length === 0 ? <tr><td colSpan={6} className="px-3 py-8 text-center text-slate-500">No users found.</td></tr>
              : shown.map((row) => {
                const admin = row.role === "Admin";
                const checked = admin || picked.has(row.id);
                return (
                  <tr key={row.id} className={checked ? "bg-emerald-50" : ""}>
                    <td className="border border-black px-3 py-2"><label className="flex items-center gap-2 font-bold"><input type="checkbox" checked={checked} disabled={admin} onChange={() => toggle(row.id)} />{admin ? "Admin (always)" : checked ? "Yes" : "No"}</label></td>
                    <td className="border border-black px-3 py-2 font-semibold">{row.name}</td>
                    <td className="border border-black px-3 py-2">{row.userId}</td>
                    <td className="border border-black px-3 py-2">{row.role}</td>
                    <td className="border border-black px-3 py-2">{row.designation}</td>
                    <td className="border border-black px-3 py-2">{row.status}</td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
