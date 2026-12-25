import { useMemo, useState } from "react";
import { Spinner } from "../components/Spinner";
import { MasterHeader } from "../components/MasterHeader";
import { ReportFilterBox, SelectFilter } from "../components/ReportFilterBox";
import { useData } from "../hooks/useData";
import { useAuth } from "../auth/AuthContext";
import { canManageMasterRecords } from "../lib/masterPermissions";
import { Service } from "../types";
import { matchesTableSearch, searchWords } from "../lib/tableSearch";
import { SortHeader, useTableSort } from "../lib/tableSort";

export function Services({ kind = "Expense" }: { kind?: "Expense" | "Service" } = {}) {
  const isServiceKind = kind === "Service";
  const kindOf = (s: any) => (String(s?.kind || "") === "Service" ? "Service" : "Expense");
  const { user } = useAuth();
  const canManage = canManageMasterRecords(user?.role);
  const [services, setServices] = useData<Service>("services", []);
  const [searchTerm, setSearchTerm] = useState("");
  const [activeFilter, setActiveFilter] = useState("");
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [active, setActive] = useState<"Yes" | "No">("Yes");
  const [gstClaimable, setGstClaimable] = useState<"Yes" | "No">("Yes");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const filteredServices = useMemo(
    () =>
      [...services]
        .filter((service) => kindOf(service) === kind && (!activeFilter || (service.active || "Yes") === activeFilter) && matchesTableSearch([service.name, service.active || "Yes"], searchWords(searchTerm)))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [searchTerm, services, activeFilter, kind]
  );
  const { sorted: sortedServices, sort, toggle: toggleSort } = useTableSort(filteredServices, (row, key) => (key === "active" ? row.active || "Yes" : row.name));

  const openCreate = () => {
    setEditingId(null);
    setName("");
    setActive("Yes");
    setGstClaimable("Yes");
    setIsFormOpen(true);
  };

  const openEdit = (service: Service) => {
    setEditingId(service.id);
    setName(service.name);
    setActive(service.active === "No" ? "No" : "Yes");
    setGstClaimable(service.gstClaimable === "No" ? "No" : "Yes");
    setIsFormOpen(true);
  };

  const closeForm = () => {
    setEditingId(null);
    setName("");
    setActive("Yes");
    setGstClaimable("Yes");
    setIsFormOpen(false);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;

    const normalizedName = name.trim();
    const duplicate = services.some(
      (service) => service.id !== editingId && service.name.toLowerCase() === normalizedName.toLowerCase()
    );
    if (duplicate) {
      alert("An expense with this name already exists.");
      return;
    }

    setIsSubmitting(true);
    try {
      const timestamp = new Date().toISOString();
      const nextService: Service = {
        id: editingId || crypto.randomUUID(),
        name: normalizedName,
        active,
        gstClaimable,
        kind,
        updatedBy: "System User",
        updateTimestamp: timestamp,
      };
      await setServices(editingId ? services.map((service) => (service.id === editingId ? nextService : service)) : [nextService, ...services]);
      closeForm();
    } catch (error) {
      console.error("Failed to save service:", error);
      alert("Failed to save expense.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const activeBadge = (value?: string) => (
    <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-black uppercase ${(value || "Yes") === "Yes" ? "border-emerald-700 bg-emerald-50 text-emerald-800" : "border-slate-400 bg-slate-100 text-slate-600"}`}>{(value || "Yes") === "Yes" ? "Active" : "Inactive"}</span>
  );

  return (
    <div className="space-y-4">
      {isFormOpen ? (
        <div className="mx-auto w-full max-w-xl space-y-4">
          <h2 className="text-center text-xl font-bold uppercase tracking-tight text-black">{editingId ? "Edit Expense" : "New Expense"}</h2>
          <form id="service-form" onSubmit={handleSubmit} className="space-y-4 rounded-lg border-2 border-black bg-white p-4">
            <label className="block">
              <span className="mb-1 block text-[11px] font-black uppercase tracking-wide text-slate-600">Expense Name * (same as the Tally ledger)</span>
              <input value={name} onChange={(e) => setName(e.target.value)} autoFocus required className="h-10 w-full rounded border-2 border-black bg-white px-3 text-sm font-bold text-black focus:border-indigo-600 focus:outline-none" />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-black uppercase tracking-wide text-slate-600">Active</span>
              <select value={active} onChange={(e) => setActive(e.target.value === "No" ? "No" : "Yes")} className="h-10 w-full rounded border-2 border-black bg-white px-3 text-sm font-bold text-black focus:border-indigo-600 focus:outline-none">
                <option value="Yes">Yes</option>
                <option value="No">No</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-black uppercase tracking-wide text-slate-600">GST Claimable (default on bills)</span>
              <select value={gstClaimable} onChange={(e) => setGstClaimable(e.target.value === "No" ? "No" : "Yes")} className="h-10 w-full rounded border-2 border-black bg-white px-3 text-sm font-bold text-black focus:border-indigo-600 focus:outline-none">
                <option value="Yes">Yes – GST goes to Input GST</option>
                <option value="No">No – GST is added to the expense</option>
              </select>
            </label>
          </form>
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
            <button type="submit" form="service-form" disabled={isSubmitting} className="inline-flex items-center justify-center gap-2 rounded border-2 border-black bg-emerald-600 px-8 py-2.5 text-sm font-black uppercase text-white hover:bg-emerald-700 disabled:opacity-50">
              {isSubmitting ? <Spinner size={18} className="text-white" /> : "Save"}
            </button>
            <button type="button" onClick={closeForm} className="rounded border-2 border-black bg-white px-8 py-2.5 text-sm font-black uppercase text-black hover:bg-slate-50">Cancel</button>
          </div>
        </div>
      ) : (
        <>
          <MasterHeader title={isServiceKind ? "Service Master" : "Expenses Master"} addLabel={isServiceKind ? "Add Service" : "Add Expense"} onAdd={openCreate} />

          <ReportFilterBox search={searchTerm} onSearch={setSearchTerm} hasFilters={Boolean(searchTerm.trim() || activeFilter)} onClear={() => { setSearchTerm(""); setActiveFilter(""); }}>
            <SelectFilter label="Active" value={activeFilter} onChange={setActiveFilter} options={[{ value: "Yes", label: "Yes" }, { value: "No", label: "No" }]} />
          </ReportFilterBox>

          <div className="text-xs font-bold text-slate-700">{filteredServices.length.toLocaleString()} {isServiceKind ? (filteredServices.length === 1 ? "service" : "services") : (filteredServices.length === 1 ? "expense" : "expenses")}</div>

          <div className="overflow-x-auto rounded border border-black bg-white">
            <table className="w-full border-collapse">
              <thead className="sticky top-0 z-30 bg-slate-100">
                <tr>
                  <th className="border border-black px-3 py-2 text-[11px] font-black uppercase"><SortHeader label="Expense" sortKey="name" sort={sort} onToggle={toggleSort} /></th>
                  <th className="w-32 border border-black px-3 py-2 text-[11px] font-black uppercase">GST Claimable</th>
                  <th className="w-28 border border-black px-3 py-2 text-[11px] font-black uppercase"><SortHeader label="Active" sortKey="active" sort={sort} onToggle={toggleSort} align="center" /></th>
                  {canManage ? <th className="w-24 border border-black px-3 py-2 text-[11px] font-black uppercase">Action</th> : null}
                </tr>
              </thead>
              <tbody>
                {filteredServices.length === 0 ? (
                  <tr><td colSpan={canManage ? 4 : 3} className="px-6 py-10 text-center font-medium">No expenses found.</td></tr>
                ) : (
                  sortedServices.map((service) => (
                    <tr key={service.id} className="hover:bg-slate-50">
                      <td className="border border-black px-3 py-2 text-sm font-bold text-black">{service.name}</td>
                      <td className="border border-black px-3 py-2 text-center text-sm font-bold">{service.gstClaimable === "No" ? "No" : "Yes"}</td>
                      <td className="border border-black px-3 py-2 text-center">{activeBadge(service.active)}</td>
                      {canManage ? (
                        <td className="border border-black px-3 py-2 text-center">
                          <button type="button" onClick={() => openEdit(service)} className="rounded border border-indigo-600 bg-indigo-50 px-3 py-1 text-xs font-bold uppercase text-indigo-700 hover:bg-indigo-100">Edit</button>
                        </td>
                      ) : null}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
