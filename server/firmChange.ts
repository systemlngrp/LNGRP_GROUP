// Owner's rule (2-Dec-2026): a gate entry, and its MRR(s), saved in the wrong firm can be
// moved to the right firm. Each record gets a new number in the new firm's own series; the old
// number is kept in firmChangeNote, and every move is logged in firm_change_logs.
//
// Who may move it, by the stage the record is at:
//  - gate entry with no MRR, or every MRR still Pending PH: Admin, MRR approvers, or the people
//    who make gate entries / MRRs;
//  - any MRR past PH (Pending Accounts / Pending MD / Pending Tally): Admin or MRR approvers
//    (Accounts, MD);
//  - posted to Tally, cancelled, Reel MRRs (always Unit-I), inter-firm auto documents: never.
// Goods of an MRR already taken on a loading slip block the move until that slip is corrected.
import { randomUUID } from "crypto";
import type mysql from "mysql2/promise";

type Db = mysql.Pool;
type User = { role?: string; name?: string; userId?: string; email?: string; menuAccess?: string[] } | null;

export type FirmChangeDeps = {
  generateFirmDocumentNo: (db: mysql.Pool | mysql.PoolConnection, firmId: string, code: string, dateStr?: string) => Promise<string>;
};

const text = (value: unknown) => String(value ?? "").trim();
const has = (user: User, path: string) => user?.role === "Admin" || (user?.menuAccess || []).includes(path);
const isApprover = (user: User) => has(user, "/material-receipt/approvals");
const canMakeEntries = (user: User) =>
  ["/gate-entry/form", "/gate-entry/master", "/material-in/form", "/material-receipt/pending-mrr", "/material-in/item-master", "/material-in/master"].some((path) => has(user, path));
const isCancelled = (row: any) => /cancel/i.test(text(row?.status)) || Boolean(text(row?.cancelledAt));
const isPostedToTally = (mrr: any) => Boolean(text(mrr.tallyTimestamp)) || text(mrr.status) === "Completed";
const parseJson = (value: unknown) => {
  if (Array.isArray(value)) return value;
  try { return JSON.parse(String(value || "[]")); } catch { return []; }
};

async function columnsOf(db: Db, table: string): Promise<Set<string>> {
  const [rows] = await db.query(`SHOW COLUMNS FROM \`${table}\``);
  return new Set((rows as any[]).map((row) => String(row.Field)));
}

async function ensureLogTable(db: Db) {
  await db.query(`CREATE TABLE IF NOT EXISTS \`firm_change_logs\` (
    id VARCHAR(64) PRIMARY KEY, at VARCHAR(40), byName VARCHAR(255), byUserId VARCHAR(255),
    entity VARCHAR(40), recordId VARCHAR(64), oldFirmId VARCHAR(64), newFirmId VARCHAR(64),
    oldNo VARCHAR(100), newNo VARCHAR(100))`);
}

export class FirmChangeError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/** Moves a gate entry and every MRR made from it (or the MRR given, with its gate entry) to newFirmId. */
export async function changeFirm(db: Db, input: { gateEntryId?: string; materialInId?: string; newFirmId: string }, user: User, deps: FirmChangeDeps) {
  if (!user) throw new FirmChangeError("Unauthorized", 401);
  const newFirmId = text(input.newFirmId);
  const [firmRows] = await db.query("SELECT id, firmName FROM `firms` WHERE id = ? LIMIT 1", [newFirmId]);
  const newFirm = (firmRows as any[])[0];
  if (!newFirm) throw new FirmChangeError("Choose a valid firm.");

  let mrrs: any[] = [];
  let gate: any = null;
  if (text(input.materialInId)) {
    const [rows] = await db.query("SELECT * FROM `material_in` WHERE id = ? LIMIT 1", [text(input.materialInId)]);
    const mrr = (rows as any[])[0];
    if (!mrr) throw new FirmChangeError("MRR not found.", 404);
    if (text(mrr.gateEntryId)) {
      const [g] = await db.query("SELECT * FROM `gate_entries` WHERE id = ? LIMIT 1", [text(mrr.gateEntryId)]);
      gate = (g as any[])[0] || null;
    }
    if (!gate) mrrs = [mrr];
  } else if (text(input.gateEntryId)) {
    const [g] = await db.query("SELECT * FROM `gate_entries` WHERE id = ? LIMIT 1", [text(input.gateEntryId)]);
    gate = (g as any[])[0] || null;
    if (!gate) throw new FirmChangeError("Gate entry not found.", 404);
  } else {
    throw new FirmChangeError("Say which gate entry or MRR to move.");
  }
  if (gate) {
    // The gate entry moves together with every MRR made from it.
    const [rows] = await db.query("SELECT * FROM `material_in` WHERE gateEntryId = ?", [gate.id]);
    mrrs = (rows as any[]).filter((row) => !isCancelled(row));
    if (isCancelled(gate)) throw new FirmChangeError("This gate entry is cancelled.");
    if (text(gate.sourceGatePassId)) throw new FirmChangeError("This gate entry comes from a gate pass of its firm, so its firm cannot be changed.");
  }

  const oldFirmId = text(gate?.firmId || mrrs[0]?.firmId);
  if (oldFirmId === newFirmId) throw new FirmChangeError("It is already in that firm.");

  for (const mrr of mrrs) {
    const no = text(mrr.transactionNo) || "This MRR";
    if (text(mrr.mrrType) === "Reel") throw new FirmChangeError(`${no} is a Reel MRR. Reel MRRs always belong to Unit-I, so its firm cannot be changed.`);
    if (isPostedToTally(mrr)) throw new FirmChangeError(`${no} is already posted to Tally. Accounts must correct it in Tally.`);
    if (text(mrr.autoGenerated) === "Yes" || text(mrr.linkedInvoiceId)) {
      throw new FirmChangeError(`${no} was made automatically from an inter-firm invoice, so its firm cannot be changed here.`);
    }
  }

  // Who may move it at this stage.
  const pastPh = mrrs.some((mrr) => text(mrr.status) && text(mrr.status) !== "Pending PH");
  if (pastPh) {
    if (!isApprover(user)) throw new FirmChangeError("After Plant Head approval only Admin, Accounts or MD can change the firm.", 403);
  } else if (!isApprover(user) && !canMakeEntries(user)) {
    throw new FirmChangeError("You do not have access to change the firm.", 403);
  }

  // Goods of these MRRs already on a loading slip: correct that slip first.
  if (mrrs.length) {
    const ids = new Set(mrrs.map((mrr) => text(mrr.id)));
    const likes = mrrs.map(() => "`lines` LIKE ?").join(" OR ");
    const [slipRows] = await db.query(`SELECT slipNo, status, cancelledAt, \`lines\` FROM \`loading_slips\` WHERE ${likes}`, mrrs.map((mrr) => `%${text(mrr.id)}%`));
    const used: string[] = [];
    for (const slip of slipRows as any[]) {
      if (isCancelled(slip)) continue;
      let qty = 0;
      for (const line of parseJson(slip.lines)) {
        for (const allocation of line?.allocations || []) {
          if (allocation?.sourceType === "purchase" && ids.has(text(allocation.mrrId))) qty += Number(allocation.qty || 0);
        }
      }
      if (qty > 0) used.push(`${qty.toLocaleString("en-IN")} on loading slip ${text(slip.slipNo)}`);
    }
    if (used.length) {
      throw new FirmChangeError(`Goods from this MRR are already loaded: ${used.join("; ")}. Correct that loading slip first (cancel or edit it; if it is billed, Accounts reverses the bill), then change the firm.`);
    }
  }

  const at = new Date().toISOString();
  const byName = text(user.name || user.userId || user.email) || "User";
  const day = at.slice(0, 10);
  const gateCols = await columnsOf(db, "gate_entries");
  const mrrCols = await columnsOf(db, "material_in");
  await ensureLogTable(db);
  const conn = await db.getConnection();
  const result: { gateEntryNo?: string; mrrNos: { id: string; transactionNo: string }[] } = { mrrNos: [] };
  try {
    await conn.beginTransaction();
    const logs: any[][] = [];
    let newGateNo = "";
    if (gate) {
      newGateNo = await deps.generateFirmDocumentNo(conn, newFirmId, "GE", text(gate.date) || day);
      const note = [text(gate.firmChangeNote), `Moved from ${text(gate.gateEntryNo)} to ${newGateNo} on ${day} by ${byName}`].filter(Boolean).join("\n");
      const set: Record<string, unknown> = { firmId: newFirmId, gateEntryNo: newGateNo, updatedBy: byName, updateTimestamp: at };
      if (gateCols.has("firmChangeNote")) set.firmChangeNote = note;
      if (gateCols.has("destinationFirmId") && text(gate.destinationFirmId) === oldFirmId) set.destinationFirmId = newFirmId;
      await conn.query("UPDATE `gate_entries` SET ? WHERE id = ?", [set, gate.id]);
      logs.push([randomUUID(), at, byName, text(user.userId || user.email), "gate_entry", gate.id, oldFirmId, newFirmId, text(gate.gateEntryNo), newGateNo]);
      result.gateEntryNo = newGateNo;
    }
    for (const mrr of mrrs) {
      const newNo = await deps.generateFirmDocumentNo(conn, newFirmId, "MRR", text(mrr.date) || day);
      const note = [text(mrr.firmChangeNote), `Moved from ${text(mrr.transactionNo)} to ${newNo} on ${day} by ${byName}`].filter(Boolean).join("\n");
      const set: Record<string, unknown> = { firmId: newFirmId, transactionNo: newNo, updatedBy: byName, updateTimestamp: at };
      if (mrrCols.has("firmChangeNote")) set.firmChangeNote = note;
      if (mrrCols.has("firmName")) set.firmName = text(newFirm.firmName);
      if (newGateNo && mrrCols.has("gateEntryNo")) set.gateEntryNo = newGateNo;
      for (const key of ["orderFirmId", "destinationFirmId"]) if (mrrCols.has(key) && text(mrr[key]) === oldFirmId) set[key] = newFirmId;
      await conn.query("UPDATE `material_in` SET ? WHERE id = ?", [set, mrr.id]);
      logs.push([randomUUID(), at, byName, text(user.userId || user.email), "material_in", mrr.id, oldFirmId, newFirmId, text(mrr.transactionNo), newNo]);
      result.mrrNos.push({ id: text(mrr.id), transactionNo: newNo });
    }
    if (gate && gateCols.has("mrrNo") && result.mrrNos.length) {
      const linked = result.mrrNos.find((row) => row.id === text(gate.mrrId)) || result.mrrNos[0];
      await conn.query("UPDATE `gate_entries` SET mrrNo = ? WHERE id = ?", [linked.transactionNo, gate.id]);
    }
    if (logs.length) {
      await conn.query("INSERT INTO `firm_change_logs` (id, at, byName, byUserId, entity, recordId, oldFirmId, newFirmId, oldNo, newNo) VALUES ?", [logs]);
    }
    await conn.commit();
  } catch (error) {
    try { await conn.rollback(); } catch {}
    throw error;
  } finally {
    conn.release();
  }
  return { ...result, newFirmId, newFirmName: text(newFirm.firmName) };
}
