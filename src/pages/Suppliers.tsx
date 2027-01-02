import { supplyFromGst } from "../lib/gstSupply";
import React, { useEffect, useMemo, useState, useRef } from "react";
import { Supplier, StateMaster } from "../types";
import { useData, getDataAuthHeaders } from "../hooks/useData";
import { MultiSelect } from "../components/MultiSelect";
import { PhotoUploadField } from "../components/PhotoUploadField";
import { hasSpecialPermission, PERMISSION_APPROVE_VENDOR } from "../lib/specialPermissions";
import { useAuth } from "../auth/AuthContext";
import { canManageMasterRecords } from "../lib/masterPermissions";
import { Spinner } from "../components/Spinner";
import { ClientPagination } from "../components/ClientPagination";
import { MasterHeader } from "../components/MasterHeader";
import { ReportFilterBox, SelectFilter, toFilterOptions } from "../components/ReportFilterBox";
import { Select } from "../components/Select";
import { Edit, Trash2, Upload, Download, Eye, EyeOff } from "lucide-react";
import { MandatoryLegend, MandatoryLabel } from "../components/Mandatory";
import { isMandatoryField } from "../lib/mandatoryFields";
import { useTableSearch } from "../lib/tableSearch";
import * as XLSX from "xlsx";
import { useClientPagination } from "../hooks/useClientPagination";
import { SortHeader, useTableSort } from "../lib/tableSort";

type SupplierFormState = {
  name: string;
  contactPerson: string;
  contactNumber: string;
  email: string;
  gstNo: string;
  gstSupplyType: "" | "INTRA_STATE" | "INTER_STATE";
  stateId: string;
  district: string;
  pinCode: string;
  address: string;
  tallyGroup: string;
  gstRegistrationType: string;
  approvedBy: string;
  panNo: string;
  udyamNo: string;
  gstCertificate: string;
  bankAccountHolder: string;
  bankName: string;
  bankAccountNo: string;
  bankIfsc: string;
  bankBranch: string;
  cancelledCheque: string;
  active: "Yes" | "No";
};

const createInitialFormState = (): SupplierFormState => ({
  name: "",
  contactPerson: "",
  contactNumber: "",
  email: "",
  gstNo: "",
  gstSupplyType: "INTRA_STATE",
  stateId: "",
  district: "",
  pinCode: "",
  address: "",
  tallyGroup: "",
  gstRegistrationType: "",
  approvedBy: "",
  panNo: "",
  udyamNo: "",
  gstCertificate: "",
  bankAccountHolder: "",
  bankName: "",
  bankAccountNo: "",
  bankIfsc: "",
  bankBranch: "",
  cancelledCheque: "",
  active: "Yes",
});

// Approved By is kept as names joined with ", ". A vendor with at least one name is approved.
const splitApprovers = (value?: string) => String(value || "").split(",").map((name) => name.trim()).filter(Boolean);
const joinApprovers = (names: string[]) => names.map((name) => name.trim()).filter(Boolean).join(", ");
// Tally ports the Sundry Creditor sync (TallyCodes/sundrycreditor) posts vendors to.
const TALLY_SYNC_PORTS = ["9001", "9002", "9003", "9004"] as const;
type TallySyncCell = { status: string; remark: string; syncedAt: string };

export type VendorView = "all" | "approved" | "unapproved";
const VIEW_TITLES: Record<VendorView, string> = { all: "Vendors", approved: "Approved Vendors", unapproved: "Unapproved Vendors" };

export function Suppliers({ view = "all" }: { view?: VendorView }) {
  const { user } = useAuth();
  const isAdminUser = String((user as any)?.role || "") === "Admin";
  const canManage = canManageMasterRecords(user?.role);
  const canApprove = hasSpecialPermission(user, PERMISSION_APPROVE_VENDOR);
  const [docUploadBusy, setDocUploadBusy] = useState(false);
  const [approvers, setApprovers] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/vendor-approvers", { headers: getDataAuthHeaders(false) })
      .then((response) => (response.ok ? response.json() : []))
      .then((rows) => { if (!cancelled && Array.isArray(rows)) setApprovers(rows.map((row: any) => String(row?.name || "")).filter(Boolean)); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);
  const approverOptions = (current: string[]) =>
    [...approvers, ...current.filter((name) => !approvers.includes(name))].map((name) => ({ value: name, label: name }));
  const [suppliers, setSuppliers, suppliersLoading] = useData<Supplier>("suppliers", []);
  const [states] = useData<StateMaster>("states", []);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [searchTerm, setSearchTerm] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [supplyFilter, setSupplyFilter] = useState("");
  const [activeFilter, setActiveFilter] = useState("");
  const [tallyGroupFilter, setTallyGroupFilter] = useState("");
  const [tallySyncFilter, setTallySyncFilter] = useState("");
  // Owner, 23-Dec-2026: port-wise In Tally / Not in Tally filter, Sync Remark, tiles and show/hide.
  const [portFilter, setPortFilter] = useState("");
  const [inTallyFilter, setInTallyFilter] = useState("");
  const [showTiles, setShowTiles] = useState(() => { try { return localStorage.getItem("vendor-tiles") !== "0"; } catch { return true; } });
  const [showFilters, setShowFilters] = useState(() => { try { return localStorage.getItem("vendor-filters") !== "0"; } catch { return true; } });
  const flip = (key: string, set: (f: (v: boolean) => boolean) => void) => set((v) => { try { localStorage.setItem(key, v ? "0" : "1"); } catch { /* ignore */ } return !v; });
  const [tallySync, setTallySync] = useState<Record<string, Record<string, TallySyncCell>>>({});
  useEffect(() => {
    let cancelled = false;
    fetch("/api/supplier-tally-sync", { headers: getDataAuthHeaders(false) })
      .then((response) => (response.ok ? response.json() : []))
      .then((rows) => {
        if (cancelled || !Array.isArray(rows)) return;
        const next: Record<string, Record<string, TallySyncCell>> = {};
        rows.forEach((row: any) => {
          const id = String(row?.supplierId || "");
          if (!id) return;
          (next[id] ||= {})[String(row.port || "")] = { status: String(row.status || ""), remark: String(row.remark || ""), syncedAt: String(row.syncedAt || "") };
        });
        setTallySync(next);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);
  const tallyCell = (supplierId: string, port: string): TallySyncCell => tallySync[supplierId]?.[port] || { status: "Pending", remark: "Not yet updated in Tally", syncedAt: "" };
  const tallyCellText = (cell: TallySyncCell) => cell.status === "Successful" ? "Successful" : cell.status === "Failed" ? `Failed: ${cell.remark}` : "Pending";
  const tallySyncState = (supplierId: string) => {
    const statuses = TALLY_SYNC_PORTS.map((port) => tallyCell(supplierId, port).status);
    if (statuses.some((status) => status === "Failed")) return "Failed";
    if (statuses.some((status) => status !== "Successful")) return "Pending";
    return "Successful";
  };
  const inTallyAt = (supplierId: string, port: string) => tallyCell(supplierId, port).status === "Successful";
  // Owner, 23-Dec-2026: statuses as Tally reports them (checked live): Already in Tally, In Tally with a difference
  // (group differs / GSTIN blank in Tally), Not in Tally, Name differs, Similar ledger, Tally group blank in ERP, Not checked.
  const statusCat = (supplierId: string, port: string) => {
    const c = tallySync[supplierId]?.[port];
    if (!c) return "unchecked";
    const r = String(c.remark || "").toLowerCase();
    if (c.status === "Successful") return r === "already in tally" || r === "created" || !r ? "in" : "in-diff";
    if (r.startsWith("name differs")) return "name-diff";
    if (r.includes("similar ledger")) return "similar";
    if (r.includes("tally group blank")) return "group-blank";
    if (c.status === "Failed") return "failed";
    return "not";
  };
  const matchesCat = (supplierId: string, cat: string) => (portFilter ? [portFilter] : [...TALLY_SYNC_PORTS]).some((p) => statusCat(supplierId, p) === cat || (cat === "any-in" && ["in", "in-diff"].includes(statusCat(supplierId, p))) || (cat === "any-not" && !["in", "in-diff"].includes(statusCat(supplierId, p))));
  const inTally = (supplierId: string) => portFilter ? inTallyAt(supplierId, portFilter) : TALLY_SYNC_PORTS.some((p) => inTallyAt(supplierId, p));
  const syncRemark = (supplierId: string) => TALLY_SYNC_PORTS.map((p) => { const c = tallySync[supplierId]?.[p]; const r = String(c?.remark || "").trim(); return c && r && !["Already in Tally", "Created"].includes(r) ? `${p}: ${r}` : ""; }).filter(Boolean).join(" | ");
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formData, setFormData] = useState<SupplierFormState>(createInitialFormState);

  const stateOptions = useMemo(
    () =>
      [...states]
        .filter((state) => state.active !== "No")
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((state) => ({ value: state.id, label: state.name })),
    [states]
  );

  const stateNameById = useMemo(() => new Map(states.map((state) => [state.id, state.name])), [states]);
  const searchedSuppliers = useTableSearch(
    suppliers,
    searchTerm,
    (supplier) => [
      supplier.name,
      supplier.contactPerson,
      supplier.contactNumber,
      supplier.email,
      supplier.gstNo,
      supplier.gstSupplyType || "INTRA_STATE",
      (supplier.stateId && stateNameById.get(supplier.stateId)) || "",
      supplier.district,
      supplier.pinCode,
      supplier.tallyGroup,
      supplier.gstRegistrationType,
      supplier.approvedBy,
      supplier.panNo,
      supplier.udyamNo,
      supplier.active || "Yes",
    ],
    [stateNameById],
  );
  const filteredSuppliers = useMemo(
    () =>
      [...searchedSuppliers]
        .filter((supplier) =>
          (!stateFilter || supplier.stateId === stateFilter) &&
          (!supplyFilter || (supplier.gstSupplyType || "INTRA_STATE") === supplyFilter) &&
          (!activeFilter || (supplier.active || "Yes") === activeFilter) &&
          (!tallyGroupFilter || (supplier.tallyGroup || "") === tallyGroupFilter) &&
          (!tallySyncFilter || tallySyncState(supplier.id) === tallySyncFilter) &&
          (!inTallyFilter || matchesCat(supplier.id, inTallyFilter)) &&
          (view === "all" || (view === "approved") === (splitApprovers(supplier.approvedBy).length > 0))
        )
        .sort((a, b) => (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base" })),
    [searchedSuppliers, stateFilter, supplyFilter, activeFilter, tallyGroupFilter, tallySyncFilter, tallySync, view, portFilter, inTallyFilter]
  );
  const SUPPLIER_SORT_KEYS: Record<string, string> = {
    "Supplier Name": "name",
    "Contact Person": "contactPerson",
    "Contact Number": "contactNumber",
    Email: "email",
    "GST No.": "gstNo",
    "GST Supply Type": "gstSupplyType",
    State: "state",
    District: "district",
    "PIN Code": "pinCode",
    "Tally Group": "tallyGroup",
    "GST Registration Type": "gstRegistrationType",
    "Approved By": "approvedBy",
    Active: "active",
  };
  const { sorted: sortedSuppliers, sort, toggle: toggleSort } = useTableSort(filteredSuppliers, (supplier, key) => {
    switch (key) {
      case "gstSupplyType": return supplier.gstSupplyType || "INTRA_STATE";
      case "state": return (supplier.stateId && stateNameById.get(supplier.stateId)) || "";
      case "active": return supplier.active || "Yes";
      default: return (supplier as any)[key];
    }
  }, [stateNameById]);
  const {
    page,
    setPage,
    pageSize,
    setPageSize,
    totalItems,
    paginatedItems: paginatedSuppliers,
  } = useClientPagination(sortedSuppliers, 25);

  const resetForm = () => {
    setEditingId(null);
    setFormData(createInitialFormState());
    setIsFormOpen(false);
  };

  const openCreate = () => {
    setEditingId(null);
    setFormData(createInitialFormState());
    setIsFormOpen(true);
  };

  const openEdit = (supplier: Supplier) => {
    setEditingId(supplier.id);
    setFormData({
      name: supplier.name || "",
      contactPerson: supplier.contactPerson || "",
      contactNumber: supplier.contactNumber || "",
      email: supplier.email || "",
      gstNo: supplier.gstNo || "",
      gstSupplyType: (supplier.gstSupplyType as any) || "INTRA_STATE",
      stateId: supplier.stateId || "",
      district: supplier.district || "",
      pinCode: supplier.pinCode || "",
      address: supplier.address || "",
      tallyGroup: supplier.tallyGroup || "",
      gstRegistrationType: supplier.gstRegistrationType || "",
      approvedBy: supplier.approvedBy || "",
      panNo: supplier.panNo || "",
      udyamNo: supplier.udyamNo || "",
      gstCertificate: supplier.gstCertificate || "",
      bankAccountHolder: supplier.bankAccountHolder || "",
      bankName: supplier.bankName || "",
      bankAccountNo: supplier.bankAccountNo || "",
      bankIfsc: supplier.bankIfsc || "",
      bankBranch: supplier.bankBranch || "",
      cancelledCheque: supplier.cancelledCheque || "",
      active: supplier.active === "No" ? "No" : "Yes",
    });
    setIsFormOpen(true);
  };

  const handleDelete = async (id: string) => {
    try {
      await setSuppliers(suppliers.filter((supplier) => supplier.id !== id));
    } catch (err) {
      console.error("Failed to delete supplier:", err);
    }
  };

  const downloadTemplate = () => {
    const templateData = [
      {
        "Supplier Name": "Example Supplier Pvt Ltd",
        "Contact Person": "Jane Smith",
        "Contact Number": "9876543211",
        "Email": "jane@example.com",
        "GST No.": "27BBBBB0000B1Z5",
        "GST Supply Type": "INTRA_STATE",
        "State": "Maharashtra",
        "District": "Pune",
        "PIN Code": "411001",
        "Address": "456 Industrial Area",
        "Tally Group": "SUNDRY CREDITORS - PAPER",
        "GST Registration Type": "Regular",
        "Active": "Yes"
      }
    ];

    const ws = XLSX.utils.json_to_sheet(templateData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Template");
    XLSX.writeFile(wb, "Suppliers_Bulk_Upload_Template.xlsx");
  };

  const handleBulkUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const bstr = event.target?.result;
        const wb = XLSX.read(bstr, { type: "binary" });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws);

        if (data.length === 0) {
          alert("The file is empty.");
          return;
        }

        setIsSubmitting(true);
        const audit = { updatedBy: "System User", updateTimestamp: new Date().toISOString() };
        
        const stateMap = new Map<string, string>();
        states.forEach(s => stateMap.set(s.name.toLowerCase(), s.id));

        const newSuppliers: Supplier[] = data.map((row: any) => {
          const stateName = String(row["State"] || "").trim().toLowerCase();
          return {
            id: crypto.randomUUID(),
            name: String(row["Supplier Name"] || "").trim(),
            contactPerson: String(row["Contact Person"] || "").trim() || undefined,
            contactNumber: String(row["Contact Number"] || "").trim() || undefined,
            email: String(row["Email"] || "").trim() || undefined,
            gstNo: String(row["GST No."] || "").trim() || undefined,
            gstSupplyType: (row["GST Supply Type"] === "INTER_STATE" ? "INTER_STATE" : "INTRA_STATE") as any,
            stateId: stateMap.get(stateName) || undefined,
            district: String(row["District"] || "").trim() || undefined,
            pinCode: String(row["PIN Code"] || "").trim() || undefined,
            address: String(row["Address"] || "").trim() || undefined,
            tallyGroup: String(row["Tally Group"] || "").trim() || undefined,
            gstRegistrationType: String(row["GST Registration Type"] || "").trim() || undefined,
            approvedBy: String(row["Approved By"] || "").trim() || undefined,
            panNo: String(row["PAN"] || "").trim() || undefined,
            udyamNo: String(row["Udyam No."] || "").trim() || undefined,
            bankAccountHolder: String(row["Account Holder Name"] || "").trim() || undefined,
            bankName: String(row["Bank Name"] || "").trim() || undefined,
            bankAccountNo: String(row["Bank Account No."] || "").trim() || undefined,
            bankIfsc: String(row["IFSC"] || "").trim() || undefined,
            bankBranch: String(row["Bank Branch"] || "").trim() || undefined,
            active: row["Active"] === "No" ? "No" : "Yes" as "Yes" | "No",
            ...audit,
          };
        }).filter(s => s.name);

        if (newSuppliers.length === 0) {
          alert("No valid suppliers found in the file. Ensure 'Supplier Name' column is filled.");
          setIsSubmitting(false);
          return;
        }

        const existingNames = new Set(suppliers.map(s => s.name.toLowerCase()));
        const uniqueNewSuppliers = newSuppliers.filter(s => !existingNames.has(s.name.toLowerCase()));
        
        const skippedCount = newSuppliers.length - uniqueNewSuppliers.length;

        if (uniqueNewSuppliers.length > 0) {
          await setSuppliers([...suppliers, ...uniqueNewSuppliers]);
          alert(`Successfully uploaded ${uniqueNewSuppliers.length} suppliers.${skippedCount > 0 ? ` Skipped ${skippedCount} duplicates.` : ""}`);
        } else {
          alert("All suppliers in the file already exist.");
        }
      } catch (error) {
        console.error("Bulk upload error:", error);
        alert("Failed to parse or upload the Excel file.");
      } finally {
        setIsSubmitting(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    };
    reader.readAsBinaryString(file);
  };

  const exportToExcel = () => {
    const dataToExport = filteredSuppliers.map(s => ({
      "Supplier Name": s.name,
      "Contact Person": s.contactPerson || "",
      "Contact Number": s.contactNumber || "",
      "Email": s.email || "",
      "GST No.": s.gstNo || "",
      "GST Supply Type": s.gstSupplyType || "INTRA_STATE",
      "State": getStateName(s.stateId),
      "District": s.district || "",
      "PIN Code": s.pinCode || "",
      "Address": s.address || "",
      "Tally Group": s.tallyGroup || "",
      "GST Registration Type": s.gstRegistrationType || "",
      "Approved By": s.approvedBy || "",
      "PAN": s.panNo || "",
      "Udyam No.": s.udyamNo || "",
      "Account Holder Name": s.bankAccountHolder || "",
      "Bank Name": s.bankName || "",
      "Bank Account No.": s.bankAccountNo || "",
      "IFSC": s.bankIfsc || "",
      "Bank Branch": s.bankBranch || "",
      ...Object.fromEntries(TALLY_SYNC_PORTS.map((port) => [`Tally ${port}`, tallyCellText(tallyCell(s.id, port))])),
      "Sync Remark": syncRemark(s.id),
      "Active": s.active || "Yes"
    }));

    const ws = XLSX.utils.json_to_sheet(dataToExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Suppliers");
    XLSX.writeFile(wb, "Suppliers_Master_Export.xlsx");
  };

  const saveApprovedBy = async (supplier: Supplier, names: string[]) => {
    const approvedBy = joinApprovers(names);
    if (approvedBy === joinApprovers(splitApprovers(supplier.approvedBy))) return;
    try {
      const next: Supplier = { ...supplier, approvedBy, updatedBy: user?.name || "System User", updateTimestamp: new Date().toISOString() };
      await setSuppliers(suppliers.map((row) => (row.id === supplier.id ? next : row)));
    } catch (error) {
      alert(error instanceof Error ? error.message : "Could not save Approved By.");
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!formData.name.trim()) return;
    if (isMandatoryField("supplier_form", "gstSupplyType") && !formData.gstSupplyType) {
      alert("GST Supply Type is mandatory.");
      return;
    }

    const duplicate = suppliers.some(
      (supplier) => supplier.id !== editingId && supplier.name.toLowerCase() === formData.name.trim().toLowerCase()
    );
    if (duplicate) {
      alert("A supplier with this name already exists.");
      return;
    }
    const pan = formData.panNo.trim().toUpperCase();
    if (pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) {
      alert("PAN should look like ABCDE1234F.");
      return;
    }
    const ifsc = formData.bankIfsc.trim().toUpperCase();
    if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
      alert("IFSC should be 11 characters, like PUNB0319000.");
      return;
    }
    if (docUploadBusy) {
      alert("Please wait until the upload finishes.");
      return;
    }

    setIsSubmitting(true);
    try {
      const timestamp = new Date().toISOString();
      const nextSupplier: Supplier = {
        id: editingId || crypto.randomUUID(),
        name: formData.name.trim(),
        firmId: editingId ? suppliers.find((supplier) => supplier.id === editingId)?.firmId : undefined,
        contactPerson: formData.contactPerson.trim() || undefined,
        contactNumber: formData.contactNumber.trim() || undefined,
        email: formData.email.trim() || undefined,
        gstNo: formData.gstNo.trim() || undefined,
        gstSupplyType: formData.gstSupplyType || undefined,
        stateId: formData.stateId || undefined,
        district: formData.district.trim() || undefined,
        pinCode: formData.pinCode.trim() || undefined,
        address: formData.address.trim() || undefined,
        tallyGroup: formData.tallyGroup.trim() || undefined,
        gstRegistrationType: formData.gstRegistrationType.trim() || undefined,
        approvedBy: formData.approvedBy.trim(),
        panNo: formData.panNo.trim() || undefined,
        udyamNo: formData.udyamNo.trim() || undefined,
        gstCertificate: formData.gstCertificate.trim() || undefined,
        bankAccountHolder: formData.bankAccountHolder.trim() || undefined,
        bankName: formData.bankName.trim() || undefined,
        bankAccountNo: formData.bankAccountNo.trim() || undefined,
        bankIfsc: formData.bankIfsc.trim() || undefined,
        bankBranch: formData.bankBranch.trim() || undefined,
        cancelledCheque: formData.cancelledCheque.trim() || undefined,
        active: formData.active,
        updatedBy: "System User",
        updateTimestamp: timestamp,
      };

      if (editingId) {
        await setSuppliers(suppliers.map((supplier) => (supplier.id === editingId ? nextSupplier : supplier)));
      } else {
        await setSuppliers([...suppliers, nextSupplier]);
      }
      resetForm();
    } catch (error) {
      console.error("Failed to save supplier:", error);
      alert("Failed to save supplier.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const getStateName = (stateId?: string) => states.find((state) => state.id === stateId)?.name || "";

  return (
    <div className="space-y-6">
      {isFormOpen ? (
        <div className="bg-white p-6 rounded-[24px] shadow-sm border border-slate-200">
          <div className="flex justify-between items-start gap-4 mb-8">
            <h2 className="text-3xl font-black text-blue-700">{editingId ? "Edit Supplier" : "New Supplier"}</h2>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={resetForm}
                className="px-7 py-3 rounded-2xl border border-slate-300 text-indigo-700 font-bold hover:bg-slate-50 transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="supplier-form"
                disabled={isSubmitting}
                className="px-7 py-3 rounded-2xl bg-indigo-700 text-white font-bold hover:bg-indigo-800 transition disabled:opacity-50"
              >
                {isSubmitting ? <Spinner size={18} className="text-white" /> : "Save"}
              </button>
            </div>
          </div>

          <form id="supplier-form" onSubmit={handleSubmit} className="space-y-6">
            <MandatoryLegend />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <Field label="Supplier Name" required>
                <input
                  value={formData.name}
                  onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))}
                  required
                  autoFocus
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </Field>
              <Field label="Contact Person">
                <input
                  value={formData.contactPerson}
                  onChange={(e) => setFormData((prev) => ({ ...prev, contactPerson: e.target.value }))}
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </Field>
              <Field label="Contact Number">
                <input
                  value={formData.contactNumber}
                  onChange={(e) => setFormData((prev) => ({ ...prev, contactNumber: e.target.value }))}
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </Field>
              <Field label="Email">
                <input
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData((prev) => ({ ...prev, email: e.target.value }))}
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </Field>
              <Field label="GST No.">
                <input
                  value={formData.gstNo}
                  onChange={(e) => { const v = e.target.value; const auto = supplyFromGst(v); setFormData((prev) => ({ ...prev, gstNo: v, ...(auto ? { gstSupplyType: auto } : {}) })); }}
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </Field>
              <Field label="GST Supply Type" required={isMandatoryField("supplier_form", "gstSupplyType")}>
                <select
                  value={formData.gstSupplyType}
                  onChange={(e) =>
                    setFormData((prev) => ({ ...prev, gstSupplyType: e.target.value as SupplierFormState["gstSupplyType"] }))
                  }
                  disabled={Boolean(supplyFromGst(formData.gstNo)) && !isAdminUser}
                  required={isMandatoryField("supplier_form", "gstSupplyType")}
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="" disabled>
                    Select GST Supply Type...
                  </option>
                  <option value="INTRA_STATE">INTRA_STATE (CGST+SGST)</option>
                  <option value="INTER_STATE">INTER_STATE (IGST)</option>
                </select>
              </Field>
              <Field label="State">
                <Select
                  value={formData.stateId}
                  onChange={(value) => setFormData((prev) => ({ ...prev, stateId: value }))}
                  options={stateOptions}
                  placeholder="Select state"
                />
              </Field>
              <Field label="District">
                <input
                  value={formData.district}
                  onChange={(e) => setFormData((prev) => ({ ...prev, district: e.target.value }))}
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </Field>
              <Field label="PIN Code">
                <input
                  value={formData.pinCode}
                  onChange={(e) => setFormData((prev) => ({ ...prev, pinCode: e.target.value }))}
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </Field>
              <Field label="Address" className="md:col-span-2">
                <textarea
                  value={formData.address}
                  onChange={(e) => setFormData((prev) => ({ ...prev, address: e.target.value }))}
                  rows={4}
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
                />
              </Field>
              <Field label="Tally Group (Under)">
                <input
                  value={formData.tallyGroup}
                  onChange={(e) => setFormData((prev) => ({ ...prev, tallyGroup: e.target.value }))}
                  placeholder="e.g. SUNDRY CREDITORS - PAPER"
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </Field>
              <Field label="GST Registration Type">
                <select
                  value={formData.gstRegistrationType}
                  onChange={(e) => setFormData((prev) => ({ ...prev, gstRegistrationType: e.target.value }))}
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="">Select</option>
                  {["Regular", "Unregistered/Consumer", "Composition", "Unknown"].map((type) => <option key={type} value={type}>{type}</option>)}
                  {formData.gstRegistrationType && !["Regular", "Unregistered/Consumer", "Composition", "Unknown"].includes(formData.gstRegistrationType) ? <option value={formData.gstRegistrationType}>{formData.gstRegistrationType}</option> : null}
                </select>
              </Field>
              <div className="md:col-span-2 border-b-2 border-black pb-1 text-sm font-black uppercase tracking-wider text-indigo-700">Documents and Bank Details</div>
              <Field label="PAN">
                <input
                  value={formData.panNo}
                  onChange={(e) => setFormData((prev) => ({ ...prev, panNo: e.target.value.toUpperCase() }))}
                  placeholder={/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]/.test(formData.gstNo.toUpperCase()) ? `From GST: ${formData.gstNo.toUpperCase().slice(2, 12)}` : "ABCDE1234F"}
                  onFocus={() => { const g = formData.gstNo.trim().toUpperCase(); if (!formData.panNo && /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]/.test(g)) setFormData((prev) => ({ ...prev, panNo: g.slice(2, 12) })); }}
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </Field>
              <Field label="Udyam (MSME) No.">
                <input
                  value={formData.udyamNo}
                  onChange={(e) => setFormData((prev) => ({ ...prev, udyamNo: e.target.value.toUpperCase() }))}
                  placeholder="UDYAM-AS-00-0000000"
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </Field>
              <PhotoUploadField allowPdf label="GST Certificate" value={formData.gstCertificate} onChange={(filename) => setFormData((prev) => ({ ...prev, gstCertificate: filename }))} onUploadingChange={setDocUploadBusy} />
              <PhotoUploadField allowPdf label="Cancelled Cheque" value={formData.cancelledCheque} onChange={(filename) => setFormData((prev) => ({ ...prev, cancelledCheque: filename }))} onUploadingChange={setDocUploadBusy} />
              <Field label="Account Holder Name">
                <input
                  value={formData.bankAccountHolder}
                  onChange={(e) => setFormData((prev) => ({ ...prev, bankAccountHolder: e.target.value }))}
                  placeholder="As on the cheque"
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </Field>
              <Field label="Bank Name">
                <input
                  value={formData.bankName}
                  onChange={(e) => setFormData((prev) => ({ ...prev, bankName: e.target.value }))}
                  placeholder=""
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </Field>
              <Field label="Bank Account No.">
                <input
                  value={formData.bankAccountNo}
                  onChange={(e) => setFormData((prev) => ({ ...prev, bankAccountNo: e.target.value }))}
                  placeholder=""
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </Field>
              <Field label="IFSC">
                <input
                  value={formData.bankIfsc}
                  onChange={(e) => setFormData((prev) => ({ ...prev, bankIfsc: e.target.value.toUpperCase() }))}
                  placeholder="PUNB0319000"
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </Field>
              <Field label="Bank Branch">
                <input
                  value={formData.bankBranch}
                  onChange={(e) => setFormData((prev) => ({ ...prev, bankBranch: e.target.value }))}
                  placeholder=""
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </Field>
              <Field label="Approved By">
                {canApprove ? (
                  <MultiSelect
                    options={approverOptions(splitApprovers(formData.approvedBy))}
                    value={splitApprovers(formData.approvedBy)}
                    onChange={(names) => setFormData((prev) => ({ ...prev, approvedBy: joinApprovers(names) }))}
                    placeholder="Not approved"
                  />
                ) : (
                  <div className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-5 py-4 text-lg text-slate-700">
                    {formData.approvedBy || "Not approved"}
                    <div className="text-xs text-slate-500">Only users with Approve Vendors permission can change this.</div>
                  </div>
                )}
              </Field>
              <Field label="Active">
                <select
                  value={formData.active}
                  onChange={(e) => setFormData((prev) => ({ ...prev, active: e.target.value === "No" ? "No" : "Yes" }))}
                  className="w-full rounded-2xl border border-slate-300 px-5 py-4 text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="Yes">Yes</option>
                  <option value="No">No</option>
                </select>
              </Field>
            </div>
          </form>
        </div>
      ) : (
        <div className="space-y-5">
          <MasterHeader title={VIEW_TITLES[view]} addLabel="Add Vendor" onAdd={openCreate}>
            <button type="button" onClick={() => flip("vendor-tiles", setShowTiles)} className="inline-flex items-center gap-1 rounded border border-black bg-white px-3 py-1.5 text-xs font-bold text-black hover:bg-slate-50">{showTiles ? <EyeOff size={14} /> : <Eye size={14} />} Tiles</button>
            <button type="button" onClick={() => flip("vendor-filters", setShowFilters)} className="inline-flex items-center gap-1 rounded border border-black bg-white px-3 py-1.5 text-xs font-bold text-black hover:bg-slate-50">{showFilters ? <EyeOff size={14} /> : <Eye size={14} />} Filters</button>
          </MasterHeader>

          {showTiles ? (
            <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
              {[
                ["Total", filteredSuppliers.length, "bg-indigo-600"],
                ["Active", filteredSuppliers.filter((x) => (x.active || "Yes") === "Yes").length, "bg-emerald-600"],
                [portFilter ? `In Tally ${portFilter}` : "In Tally", filteredSuppliers.filter((x) => inTally(x.id)).length, "bg-teal-600"],
                [portFilter ? `Not in Tally ${portFilter}` : "Not in Tally", filteredSuppliers.filter((x) => !inTally(x.id)).length, "bg-rose-600"],
                ["Approved", filteredSuppliers.filter((x) => splitApprovers(x.approvedBy).length > 0).length, "bg-sky-600"],
                ["Unapproved", filteredSuppliers.filter((x) => splitApprovers(x.approvedBy).length === 0).length, "bg-amber-600"],
              ].map(([l, v, c]) => <div key={String(l)} className={`rounded-xl border-2 border-black p-3 text-white ${c}`}><div className="text-[10px] font-black uppercase tracking-widest opacity-90">{l}</div><div className="text-2xl font-black">{Number(v).toLocaleString()}</div></div>)}
            </div>
          ) : null}

          {showFilters && <ReportFilterBox search={searchTerm} onSearch={setSearchTerm} hasFilters={Boolean(searchTerm.trim() || stateFilter || supplyFilter || activeFilter || tallyGroupFilter || tallySyncFilter || portFilter || inTallyFilter)} onClear={() => { setPortFilter(""); setInTallyFilter(""); setSearchTerm(""); setStateFilter(""); setSupplyFilter(""); setActiveFilter(""); setTallyGroupFilter(""); setTallySyncFilter(""); }}>
            <SelectFilter label="State" value={stateFilter} onChange={setStateFilter} options={stateOptions} wide />
            <SelectFilter label="GST Supply Type" value={supplyFilter} onChange={setSupplyFilter} options={toFilterOptions(suppliers.map((supplier) => supplier.gstSupplyType || "INTRA_STATE"))} />
            <SelectFilter label="Tally Group" value={tallyGroupFilter} onChange={setTallyGroupFilter} options={toFilterOptions(suppliers.map((supplier) => supplier.tallyGroup || ""))} wide />
            <SelectFilter label="Active" value={activeFilter} onChange={setActiveFilter} options={[{ value: "Yes", label: "Yes" }, { value: "No", label: "No" }]} />
            <SelectFilter label="Tally Sync" value={tallySyncFilter} onChange={setTallySyncFilter} options={[{ value: "Successful", label: "Successful in all ports" }, { value: "Pending", label: "Pending in a port" }, { value: "Failed", label: "Failed in a port" }]} />
            <SelectFilter label="Tally Port" value={portFilter} onChange={setPortFilter} options={TALLY_SYNC_PORTS.map((p) => ({ value: p, label: `Tally ${p}` }))} />
            <SelectFilter label="Tally Status" value={inTallyFilter} onChange={setInTallyFilter} wide options={[
              { value: "any-in", label: "Already in Tally (all)" },
              { value: "in", label: "In Tally – matching" },
              { value: "in-diff", label: "In Tally – group / GSTIN differs" },
              { value: "any-not", label: "Not in Tally (all)" },
              { value: "not", label: "Not in Tally" },
              { value: "name-diff", label: "Name differs (GSTIN found)" },
              { value: "similar", label: "Similar ledger in Tally" },
              { value: "group-blank", label: "Tally group blank in ERP" },
              { value: "failed", label: "Failed" },
              { value: "unchecked", label: "Not checked yet" },
            ]} />
          </ReportFilterBox>}

          <div className="text-xs font-bold text-slate-700">{filteredSuppliers.length.toLocaleString()} {filteredSuppliers.length === 1 ? "supplier" : "suppliers"}</div>

          {/* Phones: one card per supplier. */}
          <div className="hidden">
            {paginatedSuppliers.length === 0 ? (
              <div className="rounded border border-black bg-white p-6 text-center text-sm font-medium">{suppliersLoading || isSubmitting ? "Loading…" : "No suppliers found."}</div>
            ) : paginatedSuppliers.map((supplier) => (
              <div key={supplier.id} className="rounded-lg border-2 border-black bg-white p-3 text-black">
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 break-words text-sm font-black">{supplier.name}</span>
                  <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-black uppercase ${(supplier.active || "Yes") === "Yes" ? "border-emerald-700 bg-emerald-50 text-emerald-800" : "border-slate-400 bg-slate-100 text-slate-600"}`}>{(supplier.active || "Yes") === "Yes" ? "Active" : "Inactive"}</span>
                </div>
                <div className="mt-1 text-[11px] font-semibold text-slate-700">{[supplier.contactPerson, supplier.contactNumber].filter(Boolean).join(" · ") || "-"}</div>
                {supplier.email ? <div className="break-all text-[11px] text-slate-700">{supplier.email}</div> : null}
                <div className="mt-1 text-[11px] font-semibold text-slate-700">GST {supplier.gstNo || "-"} · {supplier.gstSupplyType || "INTRA_STATE"}</div>
                <div className="text-[11px] text-slate-700">{[getStateName(supplier.stateId), supplier.district, supplier.pinCode].filter(Boolean).join(", ")}</div>
                {supplier.tallyGroup || supplier.gstRegistrationType ? <div className="text-[11px] text-slate-700">{[supplier.tallyGroup, supplier.gstRegistrationType].filter(Boolean).join(" · ")}</div> : null}
                {canManage ? (
                  <div className="mt-2 flex justify-end gap-2">
                    <button type="button" onClick={() => openEdit(supplier)} className="flex items-center gap-1 rounded border border-indigo-600 bg-indigo-50 px-2 py-1 text-[11px] font-bold uppercase text-indigo-700"><Edit size={14} /> Edit</button>
                    <button type="button" onClick={() => handleDelete(supplier.id)} className="flex items-center gap-1 rounded border border-red-600 bg-red-50 px-2 py-1 text-[11px] font-bold uppercase text-red-700"><Trash2 size={14} /> Delete</button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>

          <div className="bg-white rounded-lg shadow-sm overflow-x-auto border border-black">
            <div className="table-sticky-scroll overflow-x-auto">
            <table className="min-w-max divide-y divide-black border-collapse border border-black">
              <thead className="sticky top-0 z-30 bg-slate-100 divide-x divide-black">
                <tr className="divide-x divide-black">
                  {["SL No", "Supplier Name", "Contact Person", "Contact Number", "Email", "GST No.", "GST Supply Type", "State", "District", "PIN Code", "Tally Group", "GST Registration Type", "PAN", "Udyam No.", "Documents", "Approved By", ...TALLY_SYNC_PORTS.map((port) => `Tally ${port}`), "Sync Remark", "Active", "Actions"].map((heading) => (
                    <th key={heading} className="px-4 py-3 text-left text-sm font-bold text-black uppercase border border-black whitespace-nowrap">
                      {SUPPLIER_SORT_KEYS[heading] ? (
                        <SortHeader label={heading} sortKey={SUPPLIER_SORT_KEYS[heading]} sort={sort} onToggle={toggleSort} align="left" />
                      ) : (
                        heading
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-black bg-white">
                {filteredSuppliers.length === 0 ? (
                  <tr>
                    <td colSpan={19 + TALLY_SYNC_PORTS.length} className="px-6 py-8 text-center text-black font-medium tracking-wide">
                      {suppliersLoading || isSubmitting ? "Loading…" : "No suppliers found."}
                    </td>
                  </tr>
                ) : (
                  paginatedSuppliers.map((supplier, index) => (
                    <tr key={supplier.id} className="hover:bg-slate-50 transition-colors divide-x divide-black">
                      <td className="px-4 py-3 text-sm font-bold text-black border border-black whitespace-nowrap">{(page - 1) * pageSize + index + 1}</td>
                      <td className="px-4 py-3 text-sm text-black border border-black whitespace-nowrap">{supplier.name}</td>
                      <td className="px-4 py-3 text-sm text-black border border-black whitespace-nowrap">{supplier.contactPerson || ""}</td>
                      <td className="px-4 py-3 text-sm text-black border border-black whitespace-nowrap">{supplier.contactNumber || ""}</td>
                      <td className="px-4 py-3 text-sm text-black border border-black whitespace-nowrap">{supplier.email || ""}</td>
                      <td className="px-4 py-3 text-sm text-black border border-black whitespace-nowrap">{supplier.gstNo || ""}</td>
                      <td className="px-4 py-3 text-sm text-black border border-black whitespace-nowrap">{supplier.gstSupplyType || "INTRA_STATE"}</td>
                      <td className="px-4 py-3 text-sm text-black border border-black whitespace-nowrap">{getStateName(supplier.stateId)}</td>
                      <td className="px-4 py-3 text-sm text-black border border-black whitespace-nowrap">{supplier.district || ""}</td>
                      <td className="px-4 py-3 text-sm text-black border border-black whitespace-nowrap">{supplier.pinCode || ""}</td>
                      <td className="px-4 py-3 text-sm text-black border border-black whitespace-nowrap">{supplier.tallyGroup || ""}</td>
                      <td className="px-4 py-3 text-sm text-black border border-black whitespace-nowrap">{supplier.gstRegistrationType || ""}</td>
                      <td className="px-4 py-3 text-sm text-black border border-black whitespace-nowrap">{supplier.panNo || ""}</td>
                      <td className="px-4 py-3 text-sm text-black border border-black whitespace-nowrap">{supplier.udyamNo || ""}</td>
                      <td className="px-4 py-3 text-xs text-black border border-black whitespace-nowrap">
                        {supplier.gstCertificate ? <a className="mr-2 font-bold text-indigo-700 underline" href={`/uploads/${encodeURIComponent(supplier.gstCertificate)}`} target="_blank" rel="noopener noreferrer">GST Cert</a> : null}
                        {supplier.cancelledCheque ? <a className="font-bold text-indigo-700 underline" href={`/uploads/${encodeURIComponent(supplier.cancelledCheque)}`} target="_blank" rel="noopener noreferrer">Cheque</a> : null}
                      </td>
                      <td className="px-2 py-1 text-sm text-black border border-black min-w-[220px]">
                        {canApprove ? (
                          <MultiSelect
                            options={approverOptions(splitApprovers(supplier.approvedBy))}
                            value={splitApprovers(supplier.approvedBy)}
                            onChange={(names) => void saveApprovedBy(supplier, names)}
                            placeholder="Not approved"
                          />
                        ) : (supplier.approvedBy || "")}
                      </td>
                      {TALLY_SYNC_PORTS.map((port) => {
                        const cell = tallyCell(supplier.id, port);
                        return (
                          <td key={port} title={[cell.remark, cell.syncedAt].filter(Boolean).join(" · ")} className={`max-w-[200px] px-3 py-2 text-xs font-bold border border-black ${cell.status === "Successful" ? "bg-emerald-50 text-emerald-800" : cell.status === "Failed" ? "bg-red-50 text-red-700" : "text-slate-500"}`}>
                            <div>{cell.status === "Successful" ? "Successful" : cell.status === "Failed" ? "Failed" : "Pending"}</div>
                            {cell.status === "Failed" || (cell.status === "Successful" && cell.remark && cell.remark !== "Already in Tally" && cell.remark !== "Created") ? <div className="line-clamp-2 text-[10px] font-semibold">{cell.remark}</div> : null}
                          </td>
                        );
                      })}
                      <td className={`max-w-[260px] px-3 py-2 text-xs border border-black ${syncRemark(supplier.id) ? "font-semibold text-red-700" : "text-slate-400"}`}>{syncRemark(supplier.id) || "-"}</td>
                      <td className="px-4 py-3 text-sm text-black border border-black whitespace-nowrap">{supplier.active || "Yes"}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-right text-sm font-medium border border-black">
                        {canManage ? <button onClick={() => openEdit(supplier)} className="text-indigo-600 hover:text-indigo-900 mr-4">
                          <Edit size={16} />
                        </button> : null}
                        {canManage ? <button onClick={() => handleDelete(supplier.id)} className="text-red-600 hover:text-red-900 inline-flex items-center justify-end">
                          <Trash2 size={16} />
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

function Field({
  label,
  children,
  required = false,
  className = "",
}: {
  label: string;
  children: React.ReactNode;
  required?: boolean;
  className?: string;
}) {
  return (
    <div className={`space-y-2 ${className}`}>
      <MandatoryLabel label={label} required={required} className="text-blue-700 font-bold" />
      {children}
    </div>
  );
}
