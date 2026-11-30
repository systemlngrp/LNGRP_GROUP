// Owner's rule (30-Nov-2026): a customer can be locked to one firm in the Company
// master (companies.orderFirmId). New orders for that customer can then be taken
// only by that firm. Existing orders that keep their firm and customer are not affected.
type Queryable = { query: (sql: string, params?: unknown[]) => Promise<any> };

export async function companyOrderFirmError(db: Queryable, companyId: unknown, firmId: unknown): Promise<string | null> {
  const cid = String(companyId || "").trim();
  const fid = String(firmId || "").trim();
  if (!cid) return null;
  let rows: any[] = [];
  try {
    const [result] = await db.query(
      "SELECT c.name, c.orderFirmId, f.firmName FROM `companies` c LEFT JOIN `firms` f ON f.id = c.orderFirmId WHERE c.id = ? LIMIT 1",
      [cid],
    );
    rows = result as any[];
  } catch {
    return null; // column not there yet: no lock
  }
  const lockedFirm = String(rows[0]?.orderFirmId || "").trim();
  if (!lockedFirm || lockedFirm === fid) return null;
  const firmName = String(rows[0]?.firmName || "the assigned firm");
  return `Orders for ${rows[0]?.name || "this customer"} can be taken only by ${firmName}.`;
}
