import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useData } from "../hooks/useData";
import type { Company, DispatchPlan, Firm, LoadingSlip, Material, MaterialFirmOpening, MaterialIn, MaterialIssue, MaterialIssueLine, MaterialReturn, MaterialReturnLine, Order, Truck } from "../types";
import { useOrderItemCatalog } from "../hooks/useOrderItemCatalog";
import { upsertFgLinkedChildSlip } from "../lib/linkedLoadingSlipSync";
import { checkLiveStock } from "../lib/liveStockCheck";
import { DirectLoadingSlipModal } from "../components/DirectLoadingSlipModal";
import { usePhpPlateReceipts } from "../hooks/usePhpPlateReceipts";
import { isMeghaTrading, isScrapItem } from "../lib/scrapSales";
import { getMaterialLoadedQtyByMaterial, getNonReelAvailableQty } from "../lib/materialMovement";

// Direct Loading Slip as its own form page (moved out of Loading Master).
// Saving works exactly as the Loading Master button did.
export function DirectLoadingSlip() {
  const phpPlateReceipts = usePhpPlateReceipts();
  const navigate = useNavigate();
  const [loadingSlips, setLoadingSlips] = useData<LoadingSlip>("loading_slips", [], { firmScope: "all", storageKey: "loading-slips-all-firms" });
  const [trucks] = useData<Truck>("trucks", []);
  const [plans] = useData<DispatchPlan>("dispatch_plans", [], { firmScope: "all", storageKey: "dispatch-plans-all-firms" });
  const [orders] = useData<Order>("orders", [], { firmScope: "all", storageKey: "orders-all-firms" });
  const [companies] = useData<Company>("companies", [], { firmScope: "all", storageKey: "companies-all-firms" });
  const [firms] = useData<Firm>("firms", [], { firmScope: "all", storageKey: "firms-all" });
  const [phpJobs] = useData<any>("php_job_master", []);
  const [plateJobs] = useData<any>("plate_job_master", []);
  const [phpItemMaster] = useData<any>("php_item_master", []);
  const [plateItemMaster] = useData<any>("plate_item_master", []);
  const [phpLoadingSlips, setPhpLoadingSlips] = useData<LoadingSlip>("php_loading_slips", []);
  const [plateLoadingSlips, setPlateLoadingSlips] = useData<LoadingSlip>("plate_loading_slips", []);
  // Store materials (owner, 5-Dec-2026): HSN / GST must be filled and the qty cannot be more than
  // the firm's balance (opening + receipts − issues + returns − already loaded).
  const [materials] = useData<Material>("materials", [], { firmScope: "all" });
  const [materialFirmOpenings] = useData<MaterialFirmOpening>("material-firm-openings", [], { firmScope: "all" });
  const [materialIn] = useData<MaterialIn>("material-in", [], { firmScope: "all", fields: ["lines", "firmId"] });
  const [materialIssues] = useData<MaterialIssue>("material-issues", [], { firmScope: "all", fields: ["firmId"] });
  const [materialIssueLines] = useData<MaterialIssueLine>("material-issue-lines", [], { firmScope: "all", fields: ["materialIssueId", "materialId", "qty"] });
  const [materialReturns] = useData<MaterialReturn>("material-returns", [], { firmScope: "all", fields: ["firmId"] });
  const [materialReturnLines] = useData<MaterialReturnLine>("material-return-lines", [], { firmScope: "all", fields: ["materialReturnId", "materialId", "qty"] });
  const materialProblem = (slip: LoadingSlip): string => {
    const firmId = String(slip.firmId || "").trim();
    for (const line of slip.lines || []) {
      if (String(line.itemSource || "").toUpperCase() !== "MATERIAL") continue;
      const material = materials.find((entry) => String(entry.id) === String(line.itemId || ""));
      if (!material) continue;
      if (isScrapItem({ erp: material.erpCode, name: material.name })) continue; // scrap sales keep working as before
      const name = material.name || line.itemName || "This material";
      if (!String(material.hsnCode || "").trim() || material.gstRate === undefined || material.gstRate === null || String(material.gstRate) === "") {
        return `${name}: fill its HSN Code and GST Rate in the Materials master before loading it.`;
      }
      if (material.type === "Reel") continue;
      const issueIds = new Set(materialIssues.filter((issue) => String(issue.firmId || "").trim() === firmId).map((issue) => issue.id));
      const returnIds = new Set(materialReturns.filter((entry) => String(entry.firmId || "").trim() === firmId).map((entry) => entry.id));
      const opening = materialFirmOpenings.find((row) => row.materialId === material.id && String(row.firmId || "").trim() === firmId)?.openingQty;
      const stock = getNonReelAvailableQty(material.id, materialIn.filter((entry) => String(entry.firmId || "").trim() === firmId), materialIssueLines.filter((row) => issueIds.has(row.materialIssueId)), materialReturnLines.filter((row) => returnIds.has(row.materialReturnId)), opening);
      const loaded = getMaterialLoadedQtyByMaterial(loadingSlips, { firmId }).get(String(material.id))?.get(firmId) || 0;
      const available = Math.max(0, stock - loaded);
      if (Number(line.loadedQty || 0) > available) return `${name}: only ${available.toLocaleString("en-IN")} ${material.uom || ""} in stock for this firm. Cannot load ${Number(line.loadedQty || 0).toLocaleString("en-IN")}.`;
    }
    return "";
  };
  const { resolveOrderItem, itemsBySource, allItems } = useOrderItemCatalog();
  const [formKey, setFormKey] = useState(0);
  // Last rate per item on Megha Trading (scrap) slips, newest slip first.
  const lastScrapRates = React.useMemo(() => {
    const rates: Record<string, number> = {};
    [...loadingSlips]
      .filter((slip) => slip.status !== "Cancelled" && isMeghaTrading(slip.companyName))
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))
      .forEach((slip) => (slip.lines || []).forEach((line) => {
        const rate = Number(line.rate || 0);
        if (line.itemId && rate > 0 && rates[line.itemId] === undefined) rates[line.itemId] = rate;
      }));
    return rates;
  }, [loadingSlips]);

  const saveDirectSlip = async ({ slip, phpDetails, plateDetails }: { slip: LoadingSlip; phpDetails: LoadingSlip["phpDetails"]; plateDetails: LoadingSlip["plateDetails"] }) => {
    try {
      const timestamp = new Date().toISOString();
      const newSlip: LoadingSlip = {
        ...slip,
        id: crypto.randomUUID(),
        slipNo: "",
        loadingSource: "DIRECT",
        phpDetails,
        plateDetails,
        updatedBy: "System User",
        updateTimestamp: timestamp,
      };
      const materialMessage = materialProblem(newSlip);
      if (materialMessage) {
        alert(materialMessage);
        return false;
      }
      // Stock (physical count + movements since) cannot go below zero, FG and linked PHP / Plate.
      const stockMessage = await checkLiveStock("loading_slips", [newSlip]);
      if (stockMessage) {
        alert(stockMessage);
        return false;
      }
      const loadingSaveResult = await setLoadingSlips((prev) => [newSlip, ...prev]);
      // The FG slip is already saved here. If its linked PHP / Plate slip fails, say so
      // plainly and carry on: the FG slip must not be reported as not saved.
      try {
        await setPhpLoadingSlips((prev) => upsertFgLinkedChildSlip({ prevSlips: prev, parentSlip: newSlip, details: phpDetails || [], source: "PHP" }));
        await setPlateLoadingSlips((prev) => upsertFgLinkedChildSlip({ prevSlips: prev, parentSlip: newSlip, details: plateDetails || [], source: "PLATE" }));
      } catch (linkedErr) {
        console.error("Linked PHP / Plate slip save failed:", linkedErr);
        alert(`Loading slip was saved, but its linked PHP / Plate slip could not be saved.${linkedErr instanceof Error && linkedErr.message ? `\n\n${linkedErr.message}` : ""}\n\nPlease tell Admin.`);
      }
      const whatsapp = (loadingSaveResult as any)?.whatsapp;
      if (whatsapp?.status === "Sent") alert("Loading Slip saved and WhatsApp message sent.");
      else if (whatsapp?.status === "Not Configured") alert("Loading Slip saved, but no active Loading Slip WhatsApp configuration was found.");
      else if (whatsapp?.status === "Failed") alert("Loading Slip saved, but WhatsApp PDF could not be sent. It will retry automatically.");
      else alert("Direct loading slip created successfully.");
      setFormKey((key) => key + 1);
      return true;
    } catch (error) {
      console.error("Failed to save direct loading slip:", error);
      alert(`Failed to save direct loading slip.${error instanceof Error && error.message ? `\n\n${error.message}` : ""}`);
      return false;
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4 pb-6">
      <h2 className="rounded bg-blue-900 px-4 py-3 text-center text-xl font-bold uppercase tracking-tight text-white">Direct Loading Slip</h2>
      <DirectLoadingSlipModal
        key={formKey}
        open
        variant="page"
        companies={companies}
        firms={firms}
        trucks={trucks}
        allItems={allItems}
        plans={plans}
        orders={orders}
        phpItems={itemsBySource.PHP || []}
        plateItems={itemsBySource.PLATE || []}
        resolveOrderItem={resolveOrderItem}
        lastScrapRates={lastScrapRates}
        onClose={() => navigate("/loading/master")}
        onSave={saveDirectSlip}
      />
    </div>
  );
}
