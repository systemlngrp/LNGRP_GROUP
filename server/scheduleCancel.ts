// Owner's rule (3-Dec-2026): every cancel of order-schedule qty needs a remark, and every
// cancel is kept in schedule_cancel_logs so the Cancel Master shows who cancelled what,
// when, from which screen and why. Cancel Qty on Pending Production Plan, Upcoming Scheduled
// Orders and Scheduled Orders Master goes through cancelScheduleQty (schedule and log saved in
// one transaction). Screens that save the schedule themselves (Pending Scheduling's fully
// cancelled row, the small-leftover auto-cancel) record it with logScheduleCancels.
import { randomUUID } from "crypto";
import type mysql from "mysql2/promise";
import { ORDER_CANCEL_RULE_FROM } from "./orderCancelRule.js";

type Db = mysql.Pool;
type User = { role?: string; name?: string; userId?: string; email?: string; id?: string } | null;

const text = (value: unknown) => String(value ?? "").trim();
const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const who = (user: User) => text(user?.name) || text(user?.userId) || text(user?.email) || "System User";

export class ScheduleCancelError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

let tableReady = false;
export async function ensureScheduleCancelTable(db: Db) {
  if (tableReady) return;
  await db.query(`CREATE TABLE IF NOT EXISTS \`schedule_cancel_logs\` (
    \`id\` VARCHAR(36) PRIMARY KEY,
    \`at\` VARCHAR(40) NOT NULL,
    \`firmId\` VARCHAR(36),
    \`scheduleId\` VARCHAR(36) NOT NULL,
    \`scheduleNo\` VARCHAR(50),
    \`scheduledDate\` VARCHAR(50),
    \`orderId\` VARCHAR(36),
    \`orderNo\` VARCHAR(80),
    \`companyId\` VARCHAR(36),
    \`erpCode\` VARCHAR(50),
    \`qty\` DECIMAL(15,2) NOT NULL,
    \`remark\` TEXT,
    \`source\` VARCHAR(80),
    \`byName\` VARCHAR(150),
    \`byUserId\` VARCHAR(80),
    INDEX \`idx_schedule_cancel_logs_schedule\` (\`scheduleId\`),
    INDEX \`idx_schedule_cancel_logs_at\` (\`at\`)
  )`);
  tableReady = true;
}

const SCHEDULE_SELECT = "SELECT os.id, os.firmId, os.scheduleNo, os.scheduledDate, os.orderId, os.qty, os.canceledQty, o.orderNo, o.companyId, o.erpCode, o.firmId AS orderFirmId FROM `orders_schedule` os LEFT JOIN `orders` o ON o.id = os.orderId WHERE os.id IN (?)";

function logRow(schedule: any, qty: number, remark: string, source: string, user: User, at: string) {
  return [
    randomUUID(), at, text(schedule.firmId) || text(schedule.orderFirmId) || null, text(schedule.id), text(schedule.scheduleNo) || null,
    text(schedule.scheduledDate) || null, text(schedule.orderId) || null, text(schedule.orderNo) || null, text(schedule.companyId) || null,
    text(schedule.erpCode) || null, qty, remark, source, who(user), text(user?.userId) || text(user?.id) || null,
  ];
}
const LOG_INSERT = "INSERT INTO `schedule_cancel_logs` (id, at, firmId, scheduleId, scheduleNo, scheduledDate, orderId, orderNo, companyId, erpCode, qty, remark, source, byName, byUserId) VALUES ?";

/** Adds qty to a schedule's cancelled qty and logs it, in one transaction. */
export async function cancelScheduleQty(db: Db, input: { scheduleId?: unknown; qty?: unknown; remark?: unknown; source?: unknown }, user: User) {
  await ensureScheduleCancelTable(db);
  const scheduleId = text(input.scheduleId);
  const qty = num(input.qty);
  const remark = text(input.remark);
  const source = text(input.source) || "Cancel Qty";
  if (!scheduleId) throw new ScheduleCancelError("Schedule is missing.");
  if (!(qty > 0)) throw new ScheduleCancelError("Enter the quantity to cancel.");
  if (!remark) throw new ScheduleCancelError("Cancel remark is required.");
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(`${SCHEDULE_SELECT} FOR UPDATE`, [[scheduleId]]);
    const schedule = (rows as any[])[0];
    if (!schedule) throw new ScheduleCancelError("Schedule not found.", 404);
    const open = num(schedule.qty) - num(schedule.canceledQty);
    if (qty > open + 0.001) throw new ScheduleCancelError(`Cannot cancel more than ${open} (schedule qty less what is already cancelled).`);
    const at = new Date().toISOString();
    await conn.query("UPDATE `orders_schedule` SET `canceledQty` = COALESCE(`canceledQty`, 0) + ?, `updatedBy` = ?, `updateTimestamp` = ? WHERE id = ?", [qty, who(user), at, scheduleId]);
    await conn.query(LOG_INSERT, [[logRow(schedule, qty, remark, source, user, at)]]);
    // Order cancel rule (owner, 8-Dec-2026): from 17-11-2026 a schedule cancel only frees the
    // qty; it goes back to the order, which returns to Pending Scheduling.
    if (text(schedule.orderId)) {
      await conn.query("UPDATE `orders` SET status = 'Pending Scheduling', updatedBy = ?, updateTimestamp = ? WHERE id = ? AND status = 'Scheduled' AND orderDate >= ?", [who(user), at, text(schedule.orderId), ORDER_CANCEL_RULE_FROM]);
    }
    await conn.commit();
    return { scheduleId, canceledQty: num(schedule.canceledQty) + qty };
  } catch (error) {
    await conn.rollback().catch(() => undefined);
    throw error;
  } finally {
    conn.release();
  }
}

/** Records cancels a screen has already saved on the schedule (no change to the schedule). */
export async function logScheduleCancels(db: Db, entries: Array<{ scheduleId?: unknown; qty?: unknown; remark?: unknown; source?: unknown }>, user: User) {
  await ensureScheduleCancelTable(db);
  const clean = (Array.isArray(entries) ? entries : [])
    .map((entry) => ({ scheduleId: text(entry?.scheduleId), qty: num(entry?.qty), remark: text(entry?.remark), source: text(entry?.source) || "Cancel Qty" }))
    .filter((entry) => entry.scheduleId && entry.qty > 0);
  if (!clean.length) throw new ScheduleCancelError("Nothing to record.");
  if (clean.some((entry) => !entry.remark)) throw new ScheduleCancelError("Cancel remark is required.");
  const [rows] = await db.query(SCHEDULE_SELECT, [clean.map((entry) => entry.scheduleId)]);
  const byId = new Map((rows as any[]).map((row) => [text(row.id), row]));
  const at = new Date().toISOString();
  const values = clean.filter((entry) => byId.has(entry.scheduleId)).map((entry) => logRow(byId.get(entry.scheduleId), entry.qty, entry.remark, entry.source, user, at));
  if (!values.length) throw new ScheduleCancelError("Schedule not found.", 404);
  await db.query(LOG_INSERT, [values]);
  return { recorded: values.length };
}

/**
 * Every schedule cancel: the logged ones, plus one "Old cancel" line per schedule for cancelled
 * qty saved before the log started (no remark known), dated by the schedule's last save.
 */
export async function listScheduleCancels(db: Db) {
  await ensureScheduleCancelTable(db);
  const [logRows] = await db.query("SELECT * FROM `schedule_cancel_logs` ORDER BY `at` DESC");
  const logs = (logRows as any[]).map((row) => ({
    id: text(row.id), at: text(row.at), firmId: text(row.firmId), scheduleId: text(row.scheduleId), scheduleNo: text(row.scheduleNo),
    scheduledDate: text(row.scheduledDate), orderId: text(row.orderId), orderNo: text(row.orderNo), companyId: text(row.companyId),
    erpCode: text(row.erpCode), qty: num(row.qty), remark: text(row.remark), source: text(row.source), byName: text(row.byName), old: false,
  }));
  const loggedBySchedule = new Map<string, number>();
  logs.forEach((log) => loggedBySchedule.set(log.scheduleId, (loggedBySchedule.get(log.scheduleId) || 0) + log.qty));
  const [scheduleRows] = await db.query("SELECT os.id, os.firmId, os.scheduleNo, os.scheduledDate, os.orderId, os.canceledQty, os.updatedBy, os.updateTimestamp, o.orderNo, o.companyId, o.erpCode, o.firmId AS orderFirmId FROM `orders_schedule` os LEFT JOIN `orders` o ON o.id = os.orderId WHERE COALESCE(os.canceledQty, 0) > 0");
  const old = (scheduleRows as any[]).flatMap((row) => {
    const rest = num(row.canceledQty) - (loggedBySchedule.get(text(row.id)) || 0);
    if (rest <= 0.005) return [];
    return [{
      id: `old-${text(row.id)}`, at: text(row.updateTimestamp), firmId: text(row.firmId) || text(row.orderFirmId), scheduleId: text(row.id),
      scheduleNo: text(row.scheduleNo), scheduledDate: text(row.scheduledDate), orderId: text(row.orderId), orderNo: text(row.orderNo),
      companyId: text(row.companyId), erpCode: text(row.erpCode), qty: Number(rest.toFixed(2)), remark: "Old cancel – no remark",
      source: "Before Cancel Master", byName: text(row.updatedBy), old: true,
    }];
  });
  return [...logs, ...old];
}
