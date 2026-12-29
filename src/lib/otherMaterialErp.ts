// Owner, 29-Dec-2026: non-reel ("other") materials use their own 8-digit series starting with 6
// (60000001, 60000002, …), so they never clash with NPD item ERPs. Codes NPD items use are skipped too.
export const OTHER_MATERIAL_ERP_START = 60000001;

export function nextOtherMaterialErp(materials: Array<{ type?: string; erpCode?: unknown }>, npdErps: Set<string> = new Set()) {
  const highest = materials.reduce((max, material) => {
    if (material.type === "Reel") return max;
    const code = String(material.erpCode ?? "").trim();
    return /^6\d{7}$/.test(code) ? Math.max(max, Number(code)) : max;
  }, 0);
  const taken = new Set(materials.map((material) => String(material.erpCode ?? "").trim()));
  let next = Math.max(OTHER_MATERIAL_ERP_START, highest + 1);
  while (next <= 69_999_999 && (npdErps.has(String(next)) || taken.has(String(next)))) next += 1;
  return next <= 69_999_999 ? String(next) : "";
}
