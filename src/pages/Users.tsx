import React, { useEffect, useMemo, useRef, useState } from "react";
import { TRUCK_LIVE_STATUSES } from "../lib/truckStatus";
import { SPECIAL_PERMISSIONS, isSpecialPermissionKey } from "../lib/specialPermissions";
import { useData } from "../hooks/useData";
import { SALES_ADMIN_ONLY, SALES_ANALYSIS_PATH, useAuth } from "../auth/AuthContext";
import { canManageMasterRecords } from "../lib/masterPermissions";
import { Machine, Setting, User } from "../types";
import { isUserAssignedToMachine } from "../lib/userMachineAccess";
import { normalizeMachineName } from "../lib/productionMachineNames";
import { Plus, Edit, Trash2, Search, Eye, EyeOff, Eraser } from "lucide-react";
import { Spinner } from "../components/Spinner";
import { NAVIGATION } from "../components/Sidebar";
import { ClientPagination } from "../components/ClientPagination";
import { useClientPagination } from "../hooks/useClientPagination";
import { parseSystemRoles, SystemRole } from "../lib/userRoles";
import { matchesTableSearch, searchWords } from "../lib/tableSearch";
import { MasterHeader } from "../components/MasterHeader";
import { ReportFilterBox, SelectFilter, toFilterOptions } from "../components/ReportFilterBox";
import { SortHeader, useTableSort } from "../lib/tableSort";

function parseDesignations(setting?: Setting) {
  if (!setting?.designations) return [];
  try {
    const parsed = JSON.parse(setting.designations);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((value) => String(value || "").trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  } catch {
    return [];
  }
}
type MenuAccessChild = {
  name: string;
  key: string;
};

type MenuAccessParent = {
  section: string;
  children: MenuAccessChild[];
};

type MenuAccessGroup = {
  section: string;
  parents: MenuAccessParent[];
};

type IndeterminateCheckboxProps = React.InputHTMLAttributes<HTMLInputElement> & {
  indeterminate?: boolean;
};

const DIRECT_MENU_SECTION = "Direct";

function IndeterminateCheckbox({ indeterminate = false, checked, ...props }: IndeterminateCheckboxProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = indeterminate && !checked;
    }
  }, [indeterminate, checked]);

  return <input ref={inputRef} type="checkbox" checked={checked} {...props} />;
}
export function Users() {
  const { user: currentUser } = useAuth();
  const canManage = canManageMasterRecords(currentUser?.role);
  const [users, setUsers, usersLoading, userActions] = useData<User>("users", []);
  const [settings, , , settingsApi] = useData<Setting>("settings", []);
  const [machines, , , machinesApi] = useData<Machine>("machines", []);
  // Machines this user works on: production screens then show only these machines' tabs.
  // Stored as the machine's operators (same list as Machine Master).
  const [selectedMachineIds, setSelectedMachineIds] = useState<string[]>([]);
  const sortedMachines = useMemo(() => [...machines].sort((a, b) => normalizeMachineName(a.name).localeCompare(normalizeMachineName(b.name))), [machines]);
  const [newDesignation, setNewDesignation] = useState<string | null>(null);
  const [savingDesignation, setSavingDesignation] = useState(false);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [modalMode, setModalMode] = useState<"create" | "edit" | "view">("create");
  const [showPassword, setShowPassword] = useState(false);
  const isViewMode = modalMode === "view";
  
  const [searchTerm, setSearchTerm] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [designationFilter, setDesignationFilter] = useState("");
  const designationOptions = useMemo(() => [...new Set([...parseDesignations(settings[0]), "QC Person"])].sort((a, b) => a.localeCompare(b)), [settings]);
  const configuredRoleOptions = useMemo(() => parseSystemRoles(settings[0]?.roles), [settings]);
  const roleOptions = useMemo(() => {
    const currentRole = editingId ? users.find((user) => user.id === editingId)?.role : undefined;
    if (!currentRole || configuredRoleOptions.includes(currentRole)) return configuredRoleOptions;
    return [...configuredRoleOptions, currentRole].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  }, [configuredRoleOptions, editingId, users]);
  const allMenuItems = useMemo<MenuAccessGroup[]>(() => {
    return NAVIGATION.map((group) => {
      const parents: MenuAccessParent[] = [];
      let directParent: MenuAccessParent | null = null;

      group.items.forEach((item) => {
        if (group.section === "Sales Analysis" && "href" in item && SALES_ADMIN_ONLY.includes(item.href)) return; // Admins only, no tick
        if ("items" in item) {
          parents.push({
            section: item.section,
            children: item.items.map((child) => ({ name: child.name, key: child.href })),
          });
          return;
        }

        if (!directParent) {
          directParent = { section: DIRECT_MENU_SECTION, children: [] };
          parents.push(directParent);
        }
        directParent.children.push({ name: item.name, key: item.href });
      });

      return { section: group.section, parents };
    });
  }, []);

  const [formData, setFormData] = useState<{
    userId: string;
    name: string;
    mobile: string;
    email: string;
    password: string;
    designation: string;
    dealingPerson: string;
    role: SystemRole;
    status: "Active" | "Inactive";
    menuAccess: string[];
    allowedTruckStatuses: string[];
  }>({
    userId: "",
    name: "",
    mobile: "",
    email: "",
    password: "",
    designation: "",
    dealingPerson: "",
    role: "Employee",
    status: "Active",
    menuAccess: ["/"],
    allowedTruckStatuses: [],
  });

  useEffect(() => {
    if (!isFormOpen || editingId || roleOptions.includes(formData.role)) return;
    setFormData((current) => ({ ...current, role: roleOptions[0] || "Employee" }));
  }, [editingId, formData.role, isFormOpen, roleOptions]);

  const handleCreateNew = () => {
    setModalMode("create");
    setEditingId(null);
    setShowPassword(false);
    setFormData({ userId: "", name: "", mobile: "", email: "", password: "", designation: "", dealingPerson: "", role: roleOptions[0] || "Employee", status: "Active", menuAccess: ["/"], allowedTruckStatuses: [] });
    setSelectedMachineIds([]);
    setIsFormOpen(true);
  };

  const addDesignation = async () => {
    const name = String(newDesignation || "").trim();
    const current = settings[0];
    if (!name || !current) return;
    const existing = designationOptions.find((value) => value.toLowerCase() === name.toLowerCase());
    if (!existing) {
      setSavingDesignation(true);
      try {
        const next = Array.from(new Set([...parseDesignations(current), name])).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
        // Send only the designation list: a full settings row from this
        // screen could carry stale values (e.g. saved column layouts).
        const response = await fetch("/api/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${window.localStorage.getItem("authToken") || ""}` },
          body: JSON.stringify({ id: current.id, designations: JSON.stringify(next), updateTimestamp: new Date().toISOString() }),
        });
        if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "Unable to add designation.");
        await settingsApi.refresh({ force: true });
      } catch (error) {
        alert(error instanceof Error ? error.message : "Unable to add designation.");
        setSavingDesignation(false);
        return;
      }
      setSavingDesignation(false);
    }
    updateQcField("designation", existing || name);
    setNewDesignation(null);
  };

  const updateQcField = (field: "name" | "designation", value: string) => {
    setFormData((current) => {
      const next = { ...current, [field]: value };
      if (editingId) return next;
      if (next.designation.trim().toLowerCase() === "qc person") {
        if (!current.userId || current.userId === current.name.trim().toLowerCase()) next.userId = next.name.trim().toLowerCase();
        if (!current.password) next.password = "12345";
        if (current.menuAccess.length === 1 && current.menuAccess[0] === "/") next.menuAccess = ["/quality"];
      }
      return next;
    });
  };

  const loadUserForm = (user: User) => {
    setEditingId(user.id);
    setSelectedMachineIds(machines.filter((machine) => isUserAssignedToMachine(machine, user)).map((machine) => machine.id));
    setShowPassword(false);
    setFormData({
      userId: user.userId,
      name: user.name,
      mobile: user.mobile,
      email: user.email || "",
      password: "",
      designation: user.designation || "",
      dealingPerson: String((user as any).dealingPerson || ""),
      role: user.role || "Employee",
      status: user.status || "Active",
      menuAccess: Array.isArray(user.menuAccess) ? user.menuAccess : ["/"],
      allowedTruckStatuses: String((user as any).allowedTruckStatuses || "").split(",").map((x) => x.trim()).filter(Boolean),
    });
    setIsFormOpen(true);
  };

  const handleView = (user: User) => {
    setModalMode("view");
    loadUserForm(user);
  };

  const handleEdit = (user: User) => {
    setModalMode("edit");
    loadUserForm(user);
  };
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleDelete = (id: string) => {
    if (deletingId !== id) {
      setDeletingId(id);
      setTimeout(() => setDeletingId(null), 3000);
      return;
    }
    userActions.removeItem(id)
      .then(() => userActions.refresh())
      .catch((error) => {
        console.error("Failed to delete user:", error);
        alert(error instanceof Error ? error.message : "Failed to delete user.");
      })
      .finally(() => setDeletingId(null));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (isViewMode) return;

    if (!formData.userId.trim()) {
      alert("User ID is required.");
      return;
    }
    
    const isDuplicate = users.some(u => 
      u.userId.toLowerCase() === formData.userId.trim().toLowerCase() && u.id !== editingId
    );

    if (isDuplicate) {
      alert("User ID already exists.");
      return;
    }

    if (!editingId && !formData.password.trim()) {
      alert("Password is required for new users.");
      return;
    }

    setIsSubmitting(true);
    try {
      const audit = {
        updatedBy: "System Admin",
        updateTimestamp: new Date().toISOString()
      };

      const payload: any = {
        ...formData,
        userId: formData.userId.trim(),
        name: formData.name.trim(),
        mobile: formData.mobile.trim(),
        email: formData.email.trim() || null,
        designation: formData.designation.trim() || null,
        dealingPerson: formData.role === "Admin" ? null : formData.dealingPerson.trim().toUpperCase() || null,
        menuAccess: formData.menuAccess,
        allowedTruckStatuses: formData.allowedTruckStatuses.join(",") || null,
      };
      if (editingId && !String(payload.password || "").trim()) {
        delete payload.password;
      }

      const nextUser: User = {
        id: editingId || crypto.randomUUID(),
        ...payload,
        ...audit,
      };

      await userActions.saveItem(nextUser);
      // Update the operators of each machine whose tick changed (only those columns are sent).
      const asList = (value: unknown) => (Array.isArray(value) ? value.map(String) : []);
      const changedMachines = machines.flatMap((machine) => {
        const wasAssigned = isUserAssignedToMachine(machine, { id: nextUser.id, name: editingId ? users.find((u) => u.id === editingId)?.name : nextUser.name });
        const nowAssigned = selectedMachineIds.includes(machine.id);
        if (wasAssigned === nowAssigned) return [];
        const otherIds = asList(machine.assignedOperatorIds).filter((id) => id !== nextUser.id);
        const names = asList(machine.assignedOperatorNames);
        const otherNames = names.filter((name, index) => asList(machine.assignedOperatorIds)[index] !== nextUser.id && name.trim().toLowerCase() !== String(nextUser.name || "").trim().toLowerCase());
        return [{ id: machine.id, name: machine.name, assignedOperatorIds: nowAssigned ? [...otherIds, nextUser.id] : otherIds, assignedOperatorNames: nowAssigned ? [...otherNames, String(nextUser.name || "")] : otherNames, updateTimestamp: new Date().toISOString() }];
      });
      for (const patch of changedMachines) {
        const response = await fetch("/api/machines", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${window.localStorage.getItem("authToken") || ""}` },
          body: JSON.stringify(patch),
        });
        if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "User saved, but machine access could not be updated.");
      }
      if (changedMachines.length) await machinesApi.refresh({ force: true });
      await userActions.refresh();
      setIsFormOpen(false);
    } catch (error) {
      console.error("Failed to save user:", error);
      alert(error instanceof Error ? error.message : "Failed to save user.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const userSearchWords = searchWords(searchTerm);
  const filteredUsers = users.filter((u) =>
    (!roleFilter || (u.role || "Employee") === roleFilter) &&
    (!statusFilter || (u.status || "Active") === statusFilter) &&
    (!designationFilter || String(u.designation || "").trim() === designationFilter) &&
    matchesTableSearch([u.userId, u.name, u.role || "Employee", u.status || "Active", u.designation, u.mobile, u.email], userSearchWords)
  );
  const sortedFilteredUsers = [...filteredUsers].sort((a, b) => {
    const timeA = a.updateTimestamp ? new Date(a.updateTimestamp).getTime() : 0;
    const timeB = b.updateTimestamp ? new Date(b.updateTimestamp).getTime() : 0;
    return timeB - timeA || a.name.localeCompare(b.name);
  });
  const { sorted: columnSortedUsers, sort, toggle: toggleSort } = useTableSort(sortedFilteredUsers, (u, key) => {
    switch (key) {
      case "role": return u.role || "Employee";
      case "status": return u.status || "Active";
      default: return (u as any)[key];
    }
  });
  const {
    page,
    setPage,
    pageSize,
    setPageSize,
    totalItems,
    paginatedItems: paginatedUsers,
  } = useClientPagination(columnSortedUsers, 25);

  // Sales Analysis (owner, 18-Dec-2026): every Admin sees all of it, so for an Admin its ticks show ticked and locked.
  // Anyone else only with the pages ticked here by hand; Select All leaves them out.
  const isSalesKey = (key: string) => key === SALES_ANALYSIS_PATH || key.startsWith(`${SALES_ANALYSIS_PATH}/`);
  const salesLocked = formData.role === "Admin";
  const salesKeys = useMemo(() => (NAVIGATION.find((group) => group.section === "Sales Analysis")?.items || []).flatMap((item: any) => ("items" in item ? item.items.map((child: any) => child.href) : [item.href])).filter((key: string) => !SALES_ADMIN_ONLY.includes(key)), []);
  const selectedMenuAccess = useMemo(() => new Set([...formData.menuAccess, ...(salesLocked ? salesKeys : [])]), [formData.menuAccess, salesLocked, salesKeys]);

  const getParentKeys = (parent: MenuAccessParent) => parent.children.map((child) => child.key);
  const getGrandParentKeys = (group: MenuAccessGroup) => group.parents.flatMap(getParentKeys);

  const addMenuKeys = (keys: string[]) => {
    setFormData((prev) => ({ ...prev, menuAccess: Array.from(new Set([...prev.menuAccess, ...keys])) }));
  };

  const removeMenuKeys = (keys: string[]) => {
    const remove = new Set(keys);
    setFormData((prev) => ({ ...prev, menuAccess: prev.menuAccess.filter((key) => !remove.has(key)) }));
  };

  const toggleMenuKeys = (keys: string[], checked: boolean) => {
    if (checked) addMenuKeys(keys);
    else removeMenuKeys(keys);
  };

  const areAllSelected = (keys: string[]) => keys.length > 0 && keys.every((key) => selectedMenuAccess.has(key));
  const areSomeSelected = (keys: string[]) => keys.some((key) => selectedMenuAccess.has(key));

  const setAllMenus = () => {
    const keys = allMenuItems.flatMap(getGrandParentKeys).filter((key) => !isSalesKey(key) || formData.menuAccess.includes(key));
    // Special permissions are kept; they are ticked on their own.
    setFormData((prev) => ({ ...prev, menuAccess: Array.from(new Set([...keys, ...prev.menuAccess.filter(isSpecialPermissionKey)])) }));
  };

  const clearAllMenus = () => {
    setFormData((prev) => ({ ...prev, menuAccess: prev.menuAccess.filter(isSpecialPermissionKey) }));
  };

  useEffect(() => {
    if (!isFormOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSubmitting) setIsFormOpen(false);
    };

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isFormOpen, isSubmitting]);

  return (
    <div className="space-y-4">
      <MasterHeader title="Users Master" addLabel="Add User" onAdd={isFormOpen ? undefined : handleCreateNew} />

      {isFormOpen ? (
        <div
          className="fixed inset-0 z-50 bg-black/40 overflow-y-auto"
          onMouseDown={() => {
            if (!isSubmitting) setIsFormOpen(false);
          }}
        >
          <div className="min-h-full flex items-start justify-center p-4 sm:p-6">
            <div
              role="dialog"
              aria-modal="true"
              className="bg-white w-full max-w-4xl rounded-xl shadow-xl border border-black overflow-hidden"
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-6 py-4 border-b border-black">
                <h3 className="text-lg font-bold text-black uppercase">
                  {isViewMode ? "View User" : editingId ? "Edit User" : "Create User"}
                </h3>
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  disabled={isSubmitting}
                  className="bg-indigo-600 text-white px-4 py-1.5 rounded font-bold hover:bg-indigo-700 transition disabled:opacity-50"
                >
                  Close
                </button>
              </div>

              <div className="p-6 max-h-[calc(100vh-120px)] overflow-y-auto">
                <form onSubmit={handleSubmit} className="flex flex-col space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black text-sm">User ID *</label>
                <input
                  type="text"
                  value={formData.userId}
                  onChange={(e) => setFormData({ ...formData, userId: e.target.value })}
                  required
                  disabled={isViewMode}
                  className="border-2 border-black rounded p-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black text-sm">Full Name *</label>
                <input
                  type="text"
                  value={formData.name}
                  onChange={(e) => updateQcField("name", e.target.value)}
                  required
                  disabled={isViewMode}
                  className="border-2 border-black rounded p-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black text-sm">Mobile{formData.designation.trim().toLowerCase() === "qc person" ? "" : " *"}</label>
                <input
                  type="tel"
                  value={formData.mobile}
                  onChange={(e) => setFormData({ ...formData, mobile: e.target.value })}
                  required={formData.designation.trim().toLowerCase() !== "qc person"}
                  disabled={isViewMode}
                  className="border-2 border-black rounded p-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black text-sm">Email</label>
                <input
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  disabled={isViewMode}
                  className="border-2 border-black rounded p-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black text-sm">Designation</label>
                {newDesignation !== null ? (
                  <div className="flex gap-2">
                    <input
                      autoFocus
                      value={newDesignation}
                      onChange={(e) => setNewDesignation(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void addDesignation(); } if (e.key === "Escape") setNewDesignation(null); }}
                      placeholder="New designation"
                      className="min-w-0 flex-1 border-2 border-black rounded p-3 text-black focus:outline-none focus:border-indigo-600"
                    />
                    <button type="button" onClick={() => void addDesignation()} disabled={savingDesignation || !newDesignation.trim()} className="rounded border-2 border-black bg-indigo-600 px-3 font-bold text-white disabled:opacity-50">
                      {savingDesignation ? <Spinner size={16} className="text-white" /> : "Add"}
                    </button>
                    <button type="button" onClick={() => setNewDesignation(null)} className="rounded border-2 border-black bg-white px-3 font-bold">Cancel</button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <select
                      value={formData.designation}
                      onChange={(e) => updateQcField("designation", e.target.value)}
                      disabled={isViewMode}
                      className="min-w-0 flex-1 border-2 border-black rounded p-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 disabled:bg-slate-100 disabled:text-slate-500"
                    >
                      <option value="">{designationOptions.length === 0 ? "No designations configured" : "Select designation"}</option>
                      {designationOptions.map((designation) => (
                        <option key={designation} value={designation}>
                          {designation}
                        </option>
                      ))}
                    </select>
                    {!isViewMode && settings[0] ? (
                      <button type="button" onClick={() => setNewDesignation("")} title="Add new designation" className="rounded border-2 border-black bg-indigo-600 px-3 text-white">
                        <Plus size={18} />
                      </button>
                    ) : null}
                  </div>
                )}
              </div>
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black text-sm">Role *</label>
                <select
                  value={formData.role}
                  onChange={(e) => setFormData((prev) => ({ ...prev, role: e.target.value as SystemRole }))}
                  disabled={isViewMode}
                  className="border-2 border-black rounded p-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 disabled:bg-slate-100 disabled:text-slate-500"
                >
                  {roleOptions.map((role) => (
                    <option key={role} value={role}>{role}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black text-sm">Status *</label>
                <select
                  value={formData.status}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value as any })}
                  disabled={isViewMode}
                  className="border-2 border-black rounded p-3 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 disabled:bg-slate-100 disabled:text-slate-500"
                >
                  <option value="Active">Active</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </div>
            </div>

            {formData.role !== "Admin" ? (
              <div className="flex flex-col space-y-1 md:col-span-2">
                <label className="font-bold text-black text-sm">Allowed Truck Statuses</label>
                <div className="flex flex-wrap gap-2 rounded border-2 border-black p-2">
                  <label className="flex items-center gap-1 text-xs font-bold"><input type="checkbox" disabled={isViewMode} checked={formData.allowedTruckStatuses.length === TRUCK_LIVE_STATUSES.length} onChange={(e) => setFormData({ ...formData, allowedTruckStatuses: e.target.checked ? [...TRUCK_LIVE_STATUSES] : [] })} /> Select all</label>
                  {TRUCK_LIVE_STATUSES.map((st) => <label key={st} className="flex items-center gap-1 text-xs font-bold"><input type="checkbox" disabled={isViewMode} checked={formData.allowedTruckStatuses.includes(st)} onChange={(e) => setFormData({ ...formData, allowedTruckStatuses: e.target.checked ? [...formData.allowedTruckStatuses, st] : formData.allowedTruckStatuses.filter((x) => x !== st) })} /> {st}</label>)}
                </div>
                <p className="text-[11px] font-semibold text-slate-700">Only these appear in this user's truck Status drop-downs. None ticked = all statuses.</p>
              </div>
            ) : null}

            {formData.role !== "Admin" ? (
              <div className="flex flex-col space-y-1">
                <label className="font-bold text-black text-sm">Dealing Person (Sales Analysis)</label>
                <input
                  type="text"
                  list="dealing-person-options"
                  value={formData.dealingPerson}
                  onChange={(e) => setFormData({ ...formData, dealingPerson: e.target.value })}
                  disabled={isViewMode}
                  placeholder="e.g. BIKRAM"
                  className="border-2 border-black rounded p-3 uppercase text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 disabled:bg-slate-100 disabled:text-slate-500"
                />
                <datalist id="dealing-person-options">{["BIKRAM", "BHASKAR", "BANJIT"].map((name) => <option key={name} value={name} />)}</datalist>
                <p className="text-[11px] font-semibold text-slate-700">Sales Person of Companies Master, by first name. In the Sales Analysis pages ticked below this user sees only these customers. Blank = no customers. Admins always see everyone.</p>
              </div>
            ) : null}

            <div className="flex flex-col space-y-1">
              <label className="font-bold text-black text-sm">{editingId ? "Set/Reset Password" : "Password *"}</label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  required={!editingId && !isViewMode}
                  disabled={isViewMode}
                  className="w-full border-2 border-black rounded p-3 pr-12 text-black focus:outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 disabled:bg-slate-100 disabled:text-slate-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  disabled={isViewMode}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-700 hover:text-black disabled:text-slate-400"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>


            <div className="border-2 border-black rounded p-3 bg-slate-50">
              <div className="font-black text-black text-sm uppercase">Special Permissions</div>
              <div className="mt-2 flex flex-wrap gap-4">
                {SPECIAL_PERMISSIONS.map((permission) => (
                  <label key={permission.key} className="flex items-center gap-2 text-sm font-semibold text-black">
                    <input
                      type="checkbox"
                      disabled={isViewMode}
                      checked={selectedMenuAccess.has(permission.key)}
                      onChange={(e) => toggleMenuKeys([permission.key], e.target.checked)}
                    />
                    {permission.label}
                  </label>
                ))}
              </div>
            </div>

            <div className="border-2 border-black rounded p-3 bg-slate-50">
              <div className="flex items-center justify-between">
                <div className="font-black text-black text-sm uppercase">Menu Access</div>
                <div className="flex gap-2">
                  <button type="button" onClick={setAllMenus} disabled={isViewMode} className="bg-indigo-600 text-white px-3 py-1 rounded text-xs font-black hover:bg-indigo-700 disabled:opacity-50">
                    Select All
                  </button>
                  <button type="button" onClick={clearAllMenus} disabled={isViewMode} className="bg-white text-black border border-black px-3 py-1 rounded text-xs font-black hover:bg-slate-100 disabled:opacity-50">
                    Clear
                  </button>
                </div>
              </div>
              <div className="mt-3 space-y-3">
                {allMenuItems.map((group) => {
                  const groupKeys = getGrandParentKeys(group);
                  const groupChecked = areAllSelected(groupKeys);
                  const groupPartial = !groupChecked && areSomeSelected(groupKeys);
                  const locked = isViewMode || (salesLocked && group.section === "Sales Analysis");

                  return (
                    <div key={group.section} className="bg-white border border-black rounded p-2">
                      <div className="flex items-center justify-between gap-3">
                        <label className="flex min-w-0 items-center gap-2 text-xs font-black uppercase text-slate-700">
                          <IndeterminateCheckbox
                            checked={groupChecked}
                            indeterminate={groupPartial}
                            disabled={locked}
                            onChange={(e) => toggleMenuKeys(groupKeys, e.target.checked)}
                          />
                          <span className="truncate">{group.section}</span>
                          {group.section === "Sales Analysis" ? <span className="normal-case font-semibold text-slate-600">{salesLocked ? "· Admins always see all of it" : "· only the pages ticked here, own customers only (Dealing Person); not part of Select All"}</span> : null}
                        </label>
                        <button
                          type="button"
                          onClick={() => removeMenuKeys(groupKeys)}
                          title="Clear"
                          aria-label={`Clear ${group.section}`}
                          disabled={locked}
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-black bg-white text-black hover:bg-slate-100 disabled:opacity-50"
                        >
                          <Eraser size={13} />
                        </button>
                      </div>

                      <div className="mt-2 space-y-2">
                        {group.parents.map((parent) => {
                          const parentKeys = getParentKeys(parent);
                          const parentChecked = areAllSelected(parentKeys);
                          const parentPartial = !parentChecked && areSomeSelected(parentKeys);
                          const isDirectParent = parent.section === DIRECT_MENU_SECTION;
                          const parentLabel = isDirectParent ? "Direct Menu Items" : parent.section;

                          return (
                            <div
                              key={`${group.section}-${parent.section}`}
                              className="rounded border border-slate-300 bg-white p-2"
                            >
                              <div className="flex items-center justify-between gap-3">
                                <label className="flex min-w-0 items-center gap-2 text-xs font-black text-black">
                                  <IndeterminateCheckbox
                                    checked={parentChecked}
                                    indeterminate={parentPartial}
                                    disabled={locked}
                                    onChange={(e) => toggleMenuKeys(parentKeys, e.target.checked)}
                                  />
                                  <span className="truncate">{parentLabel}</span>
                                </label>
                                <button
                                  type="button"
                                  onClick={() => removeMenuKeys(parentKeys)}
                                  title="Clear"
                                  aria-label={`Clear ${parentLabel}`}
                                  disabled={locked}
                                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-black bg-white text-black hover:bg-slate-100 disabled:opacity-50"
                                >
                                  <Eraser size={13} />
                                </button>
                              </div>
                              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                                {parent.children.map((child) => {
                                  const checked = selectedMenuAccess.has(child.key);
                                  return (
                                    <label key={`${group.section}-${parent.section}-${child.key}`} className="flex min-w-0 items-start gap-2 rounded border border-indigo-300 bg-indigo-100 p-2 text-xs font-bold text-black">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        disabled={locked}
                                        onChange={(e) => toggleMenuKeys([child.key], e.target.checked)}
                                      />
                                      <span className="min-w-0 break-words leading-tight">{child.name}</span>
                                    </label>
                                  );
                                })}
                              </div>
                              {parent.section === "Production Processing" && sortedMachines.length ? (
                                <div className="mt-2 rounded border border-emerald-400 bg-emerald-50 p-2">
                                  <div className="text-[11px] font-black uppercase text-emerald-900">Machine tabs</div>
                                  <p className="text-[11px] font-semibold text-emerald-900">Tick the machines this user sees in Pending Production Processing, Production Processing Master and Manufacturing Journal. None ticked = all machines. Admin sees all.</p>
                                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                                    {sortedMachines.map((machine) => (
                                      <label key={machine.id} className="flex min-w-0 items-start gap-2 rounded border border-emerald-300 bg-white p-2 text-xs font-bold text-black">
                                        <input
                                          type="checkbox"
                                          checked={selectedMachineIds.includes(machine.id)}
                                          disabled={isViewMode}
                                          onChange={(e) => setSelectedMachineIds((current) => e.target.checked ? [...current, machine.id] : current.filter((id) => id !== machine.id))}
                                        />
                                        <span className="min-w-0 break-words leading-tight">{normalizeMachineName(machine.name)}</span>
                                      </label>
                                    ))}
                                  </div>
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="flex space-x-3 pt-2">
              {!isViewMode ? (
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex items-center justify-center min-w-[120px] bg-indigo-600 text-white px-6 py-2 rounded font-bold hover:bg-indigo-700 transition disabled:opacity-50 border border-black shadow"
                >
                  {isSubmitting ? <Spinner size={20} className="text-white" /> : (editingId ? "Update" : "Save")}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                disabled={isSubmitting}
                className="bg-white text-black border-2 border-black px-6 py-2 rounded font-bold hover:bg-slate-50 transition"
              >
                Cancel
              </button>
            </div>
                </form>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <ReportFilterBox search={searchTerm} onSearch={setSearchTerm} hasFilters={Boolean(searchTerm.trim() || roleFilter || statusFilter || designationFilter)} onClear={() => { setSearchTerm(""); setRoleFilter(""); setStatusFilter(""); setDesignationFilter(""); }}>
            <SelectFilter label="Role" value={roleFilter} onChange={setRoleFilter} options={toFilterOptions(users.map((u) => u.role || "Employee"))} />
            <SelectFilter label="Status" value={statusFilter} onChange={setStatusFilter} options={toFilterOptions(users.map((u) => u.status || "Active"))} />
            <SelectFilter label="Designation" value={designationFilter} onChange={setDesignationFilter} options={toFilterOptions(users.map((u) => u.designation))} wide />
          </ReportFilterBox>
          <div className="text-xs font-bold text-slate-700">{filteredUsers.length.toLocaleString()} {filteredUsers.length === 1 ? "user" : "users"}</div>

          <div className="bg-white rounded shadow-sm overflow-x-auto border border-black">
            {/* Mobile View - Cards */}
            <div className="hidden">
                {paginatedUsers.map((user) => (
                    <div key={user.id} className="bg-white border-2 border-black p-4 space-y-3 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] rounded">
                        <div className="flex justify-between items-center">
                             <div>
                                <div className="text-xs font-black text-slate-500 uppercase">User / Name</div>
                                <div className="text-sm font-bold">{user.userId} / {user.name}</div>
                             </div>
                             <div className="flex items-center gap-2">
                                 <button
                                    onClick={() => handleView(user)}
                                    className="text-slate-700 hover:text-black font-bold"
                                    title="View"
                                 >
                                    <Eye size={16} />
                                 </button>
                                 {canManage ? <button
                                    onClick={() => handleEdit(user)}
                                    className="text-indigo-600 hover:text-indigo-900 font-bold"
                                 >
                                    <Edit size={16} />
                                 </button> : null}
                                  {canManage ? <button
                                     onClick={() => handleDelete(user.id)}
                                     className="text-red-600 hover:text-red-900 font-bold"
                                  >
                                     <Trash2 size={16} />
                                  </button> : null}
                             </div>
                        </div>
                        <div className="text-xs font-black text-slate-500 uppercase">Contact</div>
                        <div className="text-sm">{user.mobile} | {user.email || "-"}</div>
                        <div className="text-xs font-black text-slate-500 uppercase">Designation</div>
                        <div className="text-sm">{user.designation || "-"}</div>
                    </div>
                ))}
            </div>

            <div className="table-sticky-scroll overflow-x-auto">
              <table className="min-w-max divide-y divide-black border-collapse border border-black">
                <thead className="sticky top-0 z-30 bg-slate-100 divide-x divide-black">
                  <tr className="divide-x divide-black">
                    <th className="px-6 py-3 text-left text-sm font-bold text-black uppercase border border-black"><SortHeader label="User ID" sortKey="userId" sort={sort} onToggle={toggleSort} align="left" /></th>
                    <th className="px-6 py-3 text-left text-sm font-bold text-black uppercase border border-black"><SortHeader label="Name" sortKey="name" sort={sort} onToggle={toggleSort} align="left" /></th>
                    <th className="px-6 py-3 text-left text-sm font-bold text-black uppercase border border-black"><SortHeader label="Role" sortKey="role" sort={sort} onToggle={toggleSort} align="left" /></th>
                    <th className="px-6 py-3 text-left text-sm font-bold text-black uppercase border border-black"><SortHeader label="Status" sortKey="status" sort={sort} onToggle={toggleSort} align="left" /></th>
                    <th className="px-6 py-3 text-left text-sm font-bold text-black uppercase border border-black"><SortHeader label="Designation" sortKey="designation" sort={sort} onToggle={toggleSort} align="left" /></th>
                    <th className="px-6 py-3 text-left text-sm font-bold text-black uppercase border border-black"><SortHeader label="Mobile" sortKey="mobile" sort={sort} onToggle={toggleSort} align="left" /></th>
                    <th className="px-6 py-3 text-left text-sm font-bold text-black uppercase border border-black"><SortHeader label="Email" sortKey="email" sort={sort} onToggle={toggleSort} align="left" /></th>
                    <th className="px-6 py-3 text-right text-sm font-bold text-black uppercase border border-black">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black bg-white">
                  {usersLoading ? (
                    <tr>
                      <td colSpan={8} className="px-6 py-8 text-center text-black">
                        Loading…
                      </td>
                    </tr>
                  ) : filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-6 py-8 text-center text-black font-medium">No users found.</td>
                    </tr>
                  ) : (
                    paginatedUsers.map((user) => (
                      <tr key={user.id} className="hover:bg-slate-50 divide-x divide-black">
                        <td className="px-6 py-4 text-sm font-medium text-black border border-black">{user.userId}</td>
                        <td className="px-6 py-4 text-sm text-black border border-black">{user.name}</td>
                        <td className="px-6 py-4 text-sm text-black border border-black">{user.role || "Employee"}</td>
                        <td className="px-6 py-4 text-sm text-black border border-black">{user.status || "Active"}</td>
                        <td className="px-6 py-4 text-sm text-black border border-black">{user.designation || "-"}</td>
                        <td className="px-6 py-4 text-sm text-black border border-black">{user.mobile}</td>
                        <td className="px-6 py-4 text-sm text-black border border-black">{user.email || "-"}</td>
                        <td className="px-6 py-4 text-right text-sm font-medium border border-black whitespace-nowrap">
                          <button
                            onClick={() => handleView(user)}
                            title="View"
                            aria-label="View"
                            className="text-slate-700 hover:text-black mr-4 font-bold inline-flex items-center"
                          >
                            <Eye size={16} />
                          </button>
                          {canManage ? <button
                            onClick={() => handleEdit(user)}
                            className="text-indigo-600 hover:text-indigo-900 mr-4 font-bold inline-flex items-center"
                          >
                            <Edit size={16} className="mr-1" /> Edit
                          </button> : null}
                          {canManage ? <button
                            onClick={() => handleDelete(user.id)}
                            className="text-red-600 hover:text-red-900 font-bold inline-flex items-center min-w-[80px] justify-end"
                          >
                            <Trash2 size={16} className="mr-1" /> Delete
                          </button> : null}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <ClientPagination
              page={page}
              pageSize={pageSize}
              totalItems={totalItems}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          </div>
        </div>
      )}
    </div>
  );
}
