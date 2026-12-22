// Owner, 22-Dec-2026: show trucks as "TRUCK NO - CATEGORY" everywhere (stored truck number unchanged).
import { useCallback, useMemo } from "react";
import { useData } from "./useData";
import type { Truck, TruckCategory } from "../types";

export function truckLabelOf(truckNo: unknown, category?: unknown) {
  const no = String(truckNo ?? "").trim();
  const cat = String(category ?? "").trim();
  return no && cat ? `${no} - ${cat}` : no;
}

export function useTruckLabel() {
  const [trucks] = useData<Truck>("trucks", []);
  const [categories] = useData<TruckCategory>("truck_categories", []);
  const byNo = useMemo(() => {
    const catName = new Map(categories.map((c) => [String(c.id), String(c.name || "")]));
    const m = new Map<string, string>();
    for (const t of trucks) {
      const name = catName.get(String(t.categoryId || "")) || "";
      m.set(String(t.id), name);
      m.set(String(t.truckNo || "").trim().toUpperCase(), name);
    }
    return m;
  }, [trucks, categories]);
  /** Pass a truck number or truck id; returns "TRUCK NO - CATEGORY". */
  return useCallback((truckNoOrId: unknown, idHint?: unknown) => {
    const key = String(truckNoOrId ?? "").trim();
    const cat = byNo.get(String(idHint ?? "")) || byNo.get(key.toUpperCase()) || byNo.get(key) || "";
    const no = byNo.has(key) && !byNo.has(key.toUpperCase()) ? (trucks.find((t) => String(t.id) === key)?.truckNo || key) : key;
    return truckLabelOf(no, cat);
  }, [byNo, trucks]);
}
