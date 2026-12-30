import { useEffect, useState } from "react";
import { KeyRound } from "lucide-react";

// Owner, 28-Dec-2026: API keys kept on the server (Admin only). The page shows only the last 4
// characters; the full key is never sent back to the browser.
type SecretRow = { name: string; label: string; plain?: boolean; masked: string; updatedBy: string; updatedAt: string };
const auth = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("authToken") || ""}` });

export function ApiKeySettings() {
  const [rows, setRows] = useState<SecretRow[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const load = () => fetch("/api/app-secrets", { headers: auth() }).then((r) => r.json()).then((b) => setRows(Array.isArray(b) ? b : [])).catch(() => setMsg("Could not load API keys"));
  useEffect(() => { void load(); }, []);
  const save = async (name: string, clear = false) => {
    const value = clear ? "" : String(draft[name] || "").trim();
    if (!clear && !value) return;
    setMsg("Saving…");
    const r = await fetch("/api/app-secrets", { method: "POST", headers: auth(), body: JSON.stringify({ name, value }) });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) { setMsg(b.error || "Could not save"); return; }
    setDraft((d) => ({ ...d, [name]: "" }));
    setMsg(clear ? "Removed" : "Saved");
    void load();
  };
  return (
    <div id="api-keys" className="space-y-3 border-b border-dashed border-black pb-5">
      <h3 className="mb-1 flex items-center gap-2 text-sm font-black uppercase text-slate-600"><KeyRound size={16} /> API Keys</h3>
      <p className="text-xs text-slate-600">Saved on the server. Keys show only their last 4 characters.</p>
      <div className="space-y-2">
        {rows.map((row) => (
          <div key={row.name} className="grid grid-cols-1 items-center gap-2 rounded border border-black bg-white p-2 md:grid-cols-[220px_160px_1fr_auto_auto]">
            <div className="text-sm font-black">{row.label}</div>
            <div className="font-mono text-xs">{row.masked || <span className="text-slate-400">not set</span>}{row.updatedAt ? <div className="text-[10px] text-slate-500">{row.updatedBy} · {new Date(row.updatedAt).toLocaleString("en-IN")}</div> : null}</div>
            <input type={row.plain ? "text" : "password"} autoComplete="new-password" value={draft[row.name] || ""} onChange={(e) => setDraft((d) => ({ ...d, [row.name]: e.target.value }))} placeholder={row.name === "VIVI_TRACK_REFRESH_MIN" ? "Minutes (5–240, default 10)" : row.name === "VIVI_TRACK_API_URL" ? "Leave empty for default" : "Paste new value"} className="rounded border border-black px-2 py-1.5 text-sm" />
            <button type="button" onClick={() => void save(row.name)} disabled={!String(draft[row.name] || "").trim()} className="rounded bg-indigo-700 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40">Update</button>
            <button type="button" onClick={() => { if (window.confirm(`Remove ${row.label}?`)) void save(row.name, true); }} disabled={!row.masked} className="rounded border border-red-700 px-3 py-1.5 text-xs font-bold text-red-700 disabled:opacity-40">Remove</button>
          </div>
        ))}
      </div>
      {msg ? <div className="text-xs font-bold text-indigo-900">{msg}</div> : null}
    </div>
  );
}
