import React, { useMemo, useState } from "react";
import { useData } from "../hooks/useData";
import { useAuth } from "../auth/AuthContext";
import { canManageMasterRecords } from "../lib/masterPermissions";
import { Plus, Edit, Trash2 } from "lucide-react";
import { LoadingSlip, Truck, TruckCategory } from "../types";
import { Spinner } from "../components/Spinner";


import { MasterHeader } from "../components/MasterHeader";
import { ReportFilterBox, SelectFilter, toFilterOptions } from "../components/ReportFilterBox";
import { useTableSearch } from "../lib/tableSearch";
import { SortHeader, useTableSort } from "../lib/tableSort";
/** Owner, 15-Dec-2026: GPS link must be http(s); "www.x" gets https://. */
function normalizeGpsLink(value: string) {
  const v = String(value || "").trim();
  if (!v) return "";
  if (/^https?:\/\//i.test(v)) return v;
  return `https://${v.replace(/^\/+/, "")}`;
}

export function Trucks() {
  const { user } = useAuth();
  const canManage = canManageMasterRecords(user?.role);
  const [searchTerm, setSearchTerm] = useState('');

  const [trucks, setTrucks, isLoading] = useData<Truck>("trucks", []);
  // Only used to count slips per truck.
  const [loadingSlips] = useData<LoadingSlip>("loading_slips", [], { fields: ["truckId"] });
  const [categories] = useData<TruckCategory>("truck_categories", [], { firmScope: "all" });
  const categoryName = (id?: string | null) => categories.find((category) => category.id === id)?.name || "";
  
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  
  const [truckNo, setTruckNo] = useState("");
  const [driverName, setDriverName] = useState("");
  const [mobileNo, setMobileNo] = useState("");
  const [gpsLink, setGpsLink] = useState("");
  const [truckType, setTruckType] = useState<"Internal" | "External">("Internal");
  const [categoryId, setCategoryId] = useState("");
  // Active categories, plus this truck's current one even if it was later made Inactive.
  const categoryOptions = useMemo(() => categories
    .filter((category) => String(category.active).toLowerCase() === "yes" || category.id === categoryId)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), [categories, categoryId]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!truckNo.trim() || !driverName.trim()) return;
    if (!categoryId) {
      alert("Select the Truck Category.");
      return;
    }

    // Duplicate check
    const isDuplicate = trucks.some(t => 
      t.truckNo.toLowerCase() === truckNo.trim().toLowerCase() && t.id !== editingId
    );

    if (isDuplicate) {
      alert("A truck with this number already exists.");
      return;
    }

    setIsSubmitting(true);
    setTimeout(() => {
      const audit = { updatedBy: "System User", updateTimestamp: new Date().toISOString() };
      const truckData = { 
        truckNo: truckNo.trim().toUpperCase(), 
        driverName: driverName.trim().toUpperCase(), 
        mobileNo: mobileNo.trim(), 
        gpsLink: normalizeGpsLink(gpsLink),
        truckType,
        categoryId,
        ...audit 
      };

      if (editingId) {
        setTrucks(trucks.map(t => t.id === editingId ? { ...t, ...truckData } : t));
      } else {
        setTrucks([...trucks, { id: crypto.randomUUID(), ...truckData }]);
      }
      
      resetForm();
      setIsSubmitting(false);
    }, 500);
  };

  const resetForm = () => {
    setTruckNo("");
    setDriverName("");
    setMobileNo(""); setGpsLink("");
    setTruckType("Internal");
    setCategoryId("");
    setEditingId(null);
    setIsFormOpen(false);
  };

  const loadingCountByTruckId = useMemo(() => {
    const counts = new Map<string, number>();
    loadingSlips.forEach((slip) => {
      const truckId = String(slip.truckId || "").trim();
      if (!truckId) return;
      counts.set(truckId, (counts.get(truckId) || 0) + 1);
    });
    return counts;
  }, [loadingSlips]);

  const sortedTrucks = useMemo(
    () =>
      [...trucks].sort((a, b) => {
        const timeA = a.updateTimestamp ? new Date(a.updateTimestamp).getTime() : 0;
        const timeB = b.updateTimestamp ? new Date(b.updateTimestamp).getTime() : 0;
        return timeB - timeA || a.truckNo.localeCompare(b.truckNo);
      }),
    [trucks],
  );
  const [typeFilter, setTypeFilter] = useState("");
  const [driverFilter, setDriverFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const narrowedTrucks = useMemo(() => sortedTrucks.filter((truck) =>
    (!typeFilter || (truck.truckType || "External") === typeFilter) &&
    (!categoryFilter || (categoryFilter === "__none" ? !truck.categoryId : truck.categoryId === categoryFilter)) &&
    (!driverFilter || String(truck.driverName || "").trim().toUpperCase() === driverFilter)
  ), [sortedTrucks, typeFilter, driverFilter, categoryFilter]);
  const filteredTrucks = useTableSearch(
    narrowedTrucks,
    searchTerm,
    (truck) => [truck.truckNo, String(truck.driverName || "").toUpperCase(), truck.mobileNo, String(truck.gpsLink || ""), truck.truckType || "External", categoryName(truck.categoryId), loadingCountByTruckId.get(truck.id) || 0],
    [loadingCountByTruckId, categories],
  );
  const { sorted: sortedTruckRows, sort, toggle: toggleSort } = useTableSort(filteredTrucks, (truck, key) => {
    switch (key) {
      case "driverName": return String(truck.driverName || "").toUpperCase();
      case "truckType": return truck.truckType || "External";
      case "category": return categoryName(truck.categoryId);
      case "loadings": return loadingCountByTruckId.get(truck.id) || 0;
      default: return (truck as any)[key];
    }
  }, [loadingCountByTruckId, categories]);


  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleDelete = async (id: string) => {
    setDeleteError("");
    if ((loadingCountByTruckId.get(id) || 0) > 0) {
      setDeleteError("Truck cannot be deleted because loading has been done against it.");
      return;
    }
    if (deletingId !== id) {
      setDeletingId(id);
      setTimeout(() => setDeletingId(null), 3000);
      return;
    }
    try {
      await setTrucks(trucks.filter(t => t.id !== id));
    } catch (error) {
      setDeleteError((error as Error).message || "Unable to delete truck.");
    } finally {
      setDeletingId(null);
    }
  };

  const handleEdit = (truck: Truck) => {
    setTruckNo(truck.truckNo);
    setDriverName(truck.driverName);
    setMobileNo(truck.mobileNo);
    setGpsLink(String(truck.gpsLink || ""));
    setTruckType(truck.truckType === "Internal" ? "Internal" : "External");
    setCategoryId(String(truck.categoryId || ""));
    setEditingId(truck.id);
    setIsFormOpen(true);
  };

  return (
    <div className="space-y-4">
      {isFormOpen ? (
        <h2 className="text-center text-xl font-bold uppercase tracking-tight text-black">{editingId ? "Edit Truck" : "New Truck"}</h2>
      ) : (
        <MasterHeader title="Trucks Master" addLabel="Add Truck" onAdd={() => setIsFormOpen(true)} />
      )}

      {isFormOpen && (
        <form onSubmit={handleSubmit} className="mx-auto w-full max-w-xl space-y-4 rounded-lg border-2 border-black bg-white p-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="flex flex-col space-y-1">
              <label htmlFor="truckNo" className="font-bold text-black text-sm uppercase">
                Truck No <span className="text-red-500">*</span>
              </label>
              <input
                id="truckNo"
                type="text"
                value={truckNo}
                onChange={(e) => setTruckNo(e.target.value)}
                required
                autoFocus
                className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors uppercase"
              />
            </div>
            <div className="flex flex-col space-y-1">
              <label htmlFor="driverName" className="font-bold text-black text-sm uppercase">
                Driver Name <span className="text-red-500">*</span>
              </label>
              <input
                id="driverName"
                type="text"
                value={driverName}
                onChange={(e) => setDriverName(e.target.value)}
                required
                className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors"
              />
            </div>
            <div className="flex flex-col space-y-1">
              <label htmlFor="mobileNo" className="font-bold text-black text-sm uppercase">
                Mobile No.
              </label>
              <input
                id="mobileNo"
                type="tel"
                inputMode="numeric"
                pattern="[0-9]*"
                value={mobileNo}
                onChange={(e) => setMobileNo(e.target.value.replace(/\D/g, ""))}
                className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors"
              />
            </div>
            <div className="flex flex-col space-y-1">
              <label htmlFor="gpsLink" className="font-bold text-black text-sm uppercase">
                GPS Link
              </label>
              <input
                id="gpsLink"
                type="url"
                value={gpsLink}
                onChange={(e) => setGpsLink(e.target.value)}
                placeholder="Paste live GPS tracking link"
                className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors"
              />
            </div>
            <div className="flex flex-col space-y-1">
              <label htmlFor="truckType" className="font-bold text-black text-sm uppercase">
                Truck Type <span className="text-red-500">*</span>
              </label>
              <select
                id="truckType"
                value={truckType}
                onChange={(e) => setTruckType(e.target.value === "Internal" ? "Internal" : "External")}
                required
                className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors"
              >
                <option value="External">External</option>
                <option value="Internal">Internal</option>
              </select>
            </div>
            <div className="flex flex-col space-y-1">
              <label htmlFor="truckCategory" className="font-bold text-black text-sm uppercase">
                Truck Category <span className="text-red-500">*</span>
              </label>
              <select
                id="truckCategory"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                required
                className="border-2 border-black rounded p-2 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 transition-colors"
              >
                <option value="">Select category</option>
                {categoryOptions.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}{String(category.active).toLowerCase() === "yes" ? "" : " (Inactive)"}
                  </option>
                ))}
              </select>
              {!categories.length ? <span className="text-xs font-semibold text-amber-700">No categories yet. Add them in Masters → Truck Category.</span> : null}
            </div>
          </div>
          <div className="flex space-x-3 pt-2 items-center">
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex items-center justify-center min-w-[100px] bg-emerald-600 text-white px-6 py-2 rounded font-bold hover:bg-emerald-700 transition disabled:opacity-50"
            >
              {isSubmitting ? <Spinner size={20} className="text-white" /> : "Save"}
            </button>
            <button
              type="button"
              onClick={resetForm}
              disabled={isSubmitting}
              className="bg-white text-black border-2 border-black px-6 py-2 rounded font-bold hover:bg-slate-100 transition disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {!isFormOpen ? (<>
      <ReportFilterBox search={searchTerm} onSearch={setSearchTerm} hasFilters={Boolean(searchTerm.trim() || typeFilter || driverFilter || categoryFilter)} onClear={() => { setSearchTerm(""); setTypeFilter(""); setDriverFilter(""); setCategoryFilter(""); }}>
        <SelectFilter label="Truck Type" value={typeFilter} onChange={setTypeFilter} options={[{ value: "Internal", label: "Internal" }, { value: "External", label: "External" }]} />
        <SelectFilter label="Category" value={categoryFilter} onChange={setCategoryFilter} options={[...categories.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map((category) => ({ value: category.id, label: category.name })), { value: "__none", label: "No category" }]} />
        <SelectFilter label="Driver" value={driverFilter} onChange={setDriverFilter} options={toFilterOptions(trucks.map((truck) => String(truck.driverName || "").trim().toUpperCase()))} />
      </ReportFilterBox>

      {deleteError ? (
        <div className="rounded border border-red-600 bg-red-50 px-4 py-3 text-sm font-bold text-red-700">
          {deleteError}
        </div>
      ) : null}

      <div className="text-xs font-bold text-slate-700">{filteredTrucks.length.toLocaleString()} {filteredTrucks.length === 1 ? "truck" : "trucks"}</div>

      <div className="bg-white rounded-lg shadow-sm border border-black table-sticky-scroll">
        {/* Mobile View - Cards */}
        <div className="hidden">
            {sortedTruckRows.map((truck) => {
              const loadingCount = loadingCountByTruckId.get(truck.id) || 0;
              return (
                <div key={truck.id} className="bg-white border-2 border-black p-4 space-y-3 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)]">
                    <div className="flex justify-between items-start">
                        <div className="space-y-1">
                            <div className="text-sm font-bold text-indigo-600">{truck.truckNo}</div>
                            <div className="text-sm font-bold">{truck.driverName.toUpperCase()}</div>
                            <div className="text-xs text-slate-600">{truck.mobileNo || "-"}</div>
                            <div className="text-xs font-bold text-black">Type: {truck.truckType || "External"}</div>
                            <div className="text-xs font-bold text-black">Category: {categoryName(truck.categoryId) || "Not set"}</div>
                            <div className="text-xs font-bold text-black">Loadings: {loadingCount}</div>
                        </div>
                        <div className="flex items-center gap-2">
                             {canManage ? <button
                                onClick={() => handleEdit(truck)}
                                disabled={isSubmitting}
                                className="text-indigo-600 hover:text-indigo-900 flex items-center disabled:opacity-50 font-bold"
                            >
                                <Edit size={16} />
                            </button> : null}
                            {loadingCount === 0 && canManage ? (
                                <button
                                    onClick={() => handleDelete(truck.id)}
                                    className={`${deletingId === truck.id ? "text-amber-600 animate-pulse" : "text-red-600"} hover:text-red-900 font-bold flex items-center`}
                                >
                                    <Trash2 size={16} />
                                </button>
                            ) : null}
                        </div>
                    </div>
                </div>
              );
            })}
        </div>

        <table className="min-w-full divide-y divide-black border-collapse border border-black">
          <thead className="sticky top-0 z-30 bg-slate-100 divide-x divide-black">
            <tr className="divide-x divide-black">
              <th className="px-6 py-3 text-left text-sm font-bold text-black uppercase border border-black">SL No</th>
              <th className="px-6 py-3 text-left text-sm font-bold text-black uppercase border border-black"><SortHeader label="Truck No" sortKey="truckNo" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-6 py-3 text-left text-sm font-bold text-black uppercase border border-black"><SortHeader label="Driver Name" sortKey="driverName" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-6 py-3 text-left text-sm font-bold text-black uppercase border border-black"><SortHeader label="Mobile No." sortKey="mobileNo" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-6 py-3 text-center text-sm font-bold text-black uppercase border border-black">GPS Link</th>
              <th className="px-6 py-3 text-left text-sm font-bold text-black uppercase border border-black"><SortHeader label="Truck Type" sortKey="truckType" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-6 py-3 text-left text-sm font-bold text-black uppercase border border-black"><SortHeader label="Category" sortKey="category" sort={sort} onToggle={toggleSort} align="left" /></th>
              <th className="px-6 py-3 text-center text-sm font-bold text-black uppercase border border-black"><SortHeader label="Loadings" sortKey="loadings" sort={sort} onToggle={toggleSort} align="center" /></th>
              <th className="px-6 py-3 text-right text-sm font-bold text-black uppercase border border-black">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black bg-white">
            {filteredTrucks.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-6 py-8 text-center text-black font-medium tracking-wide">
                  {isLoading ? <div className="flex justify-center"><Spinner /></div> : 'No trucks found. Click "Add New Truck" to create one.'}
                </td>
              </tr>
            ) : (
              sortedTruckRows.map((truck, index) => {
                const loadingCount = loadingCountByTruckId.get(truck.id) || 0;
                return (
                <tr key={truck.id} className="hover:bg-slate-50 transition-colors divide-x divide-black">
                  <td className="px-6 py-4 whitespace-nowrap text-sm font-bold text-black border border-black">{index + 1}</td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm font-bold text-black border border-black">{truck.truckNo}</td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-black border border-black">{truck.driverName.toUpperCase()}</td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-black border border-black">{truck.mobileNo || "-"}</td>
                  <td className="px-6 py-4 whitespace-nowrap text-center text-sm border border-black">{truck.gpsLink ? <a href={truck.gpsLink} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-xs font-bold text-white hover:bg-emerald-700">Open GPS</a> : "-"}</td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm font-bold text-black border border-black">{truck.truckType || "External"}</td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-black border border-black">{categoryName(truck.categoryId) || <span className="font-bold text-amber-700">Not set</span>}</td>
                  <td className="px-6 py-4 whitespace-nowrap text-center text-sm font-bold text-black border border-black">{loadingCount}</td>
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium border border-black">
                    {canManage ? <button
                      title="Edit"
                      aria-label="Edit"
                      onClick={() => handleEdit(truck)}
                      disabled={isSubmitting}
                      className="text-indigo-600 hover:text-indigo-900 mr-4 disabled:opacity-50"
                    >
                      <Edit size={16} />
                    </button> : null}
                    {loadingCount === 0 && canManage ? (
                      <button
                        title={deletingId === truck.id ? "Confirm delete" : "Delete"}
                        aria-label={deletingId === truck.id ? "Confirm delete" : "Delete"}
                        onClick={() => handleDelete(truck.id)}
                        className={`${deletingId === truck.id ? "text-amber-600 animate-pulse" : "text-red-600"} hover:text-red-900 inline-flex items-center justify-end`}
                      >
                        <Trash2 size={16} />
                      </button>
                    ) : null}
                  </td>
                </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      </>) : null}
    </div>
  );
}
