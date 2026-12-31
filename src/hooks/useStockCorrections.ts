import { useMemo } from "react";
import { useData } from "./useData";

// Owner, 31-Dec-2026: Admin live-stock corrections (non-reel). Stock = calculated + sum of corrections.
export type StockCorrection = { id: string; materialId: string; firmId: string; oldStock: number; newStock: number; qty: number; reason: string; createdBy: string; createdAt: string };

export function useStockCorrections() {
  const [rows, , loading] = useData<StockCorrection>("material_stock_corrections", [], { endpointOverride: "/api/material-stock-corrections", cacheToLocalStorage: false, firmScope: "all" } as any);
  const byKey = useMemo(() => {
    const m = new Map<string, number>();
    rows.forEach((r) => { const k = `${r.materialId}|${r.firmId}`; m.set(k, (m.get(k) || 0) + Number(r.qty || 0)); });
    return m;
  }, [rows]);
  const correctionFor = (materialId: string, firmId: string) => byKey.get(`${materialId}|${firmId}`) || 0;
  return { corrections: rows, correctionFor, loading };
}
