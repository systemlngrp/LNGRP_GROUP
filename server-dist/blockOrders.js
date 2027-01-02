// Owner, 02-Jan-2027: NPD App › Block Orders (ERP side) and the supplier portal API (/vendor-api) used by
// vendors.system.lngrp.in. Suppliers log in with their own accounts and only ever see their own orders.
import crypto from "crypto";
import { blockMaterialName, canMove, isLate, nextBlockOrderNo, nextOtherMaterialErp, vendorView } from "./blockOrderRules.js";
const t = (v) => String(v ?? "").trim();
const nowIso = () => new Date().toISOString();
const LATE_DAYS_DEFAULT = 3;
function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
    const hash = crypto.scryptSync(password, salt, 64).toString("hex");
    return `scrypt$${salt}$${hash}`;
}
function checkPassword(password, stored) {
    const [kind, salt, hash] = String(stored || "").split("$");
    if (kind !== "scrypt" || !salt || !hash)
        return false;
    const test = crypto.scryptSync(password, salt, 64);
    const want = Buffer.from(hash, "hex");
    return want.length === test.length && crypto.timingSafeEqual(want, test);
}
let ready = false;
async function ensureTables(db) {
    if (ready)
        return;
    await db.query(`CREATE TABLE IF NOT EXISTS \`block_orders\` (
    \`id\` VARCHAR(36) PRIMARY KEY, \`orderNo\` VARCHAR(40) NOT NULL UNIQUE, \`orderDate\` VARCHAR(10) NOT NULL, \`dueDate\` VARCHAR(10),
    \`npdId\` VARCHAR(64), \`erp\` VARCHAR(40), \`itemName\` VARCHAR(500), \`partyName\` VARCHAR(500), \`ply\` VARCHAR(20), \`flute\` VARCHAR(40),
    \`colours\` VARCHAR(255), \`artworkUrl\` TEXT, \`blockThickness\` VARCHAR(20), \`blockType\` VARCHAR(40), \`quantity\` DECIMAL(12,2) NOT NULL DEFAULT 1,
    \`supplierId\` VARCHAR(36) NOT NULL, \`supplierName\` VARCHAR(255), \`remarks\` TEXT, \`stage\` VARCHAR(30) NOT NULL DEFAULT 'New',
    \`poId\` VARCHAR(36), \`poNo\` VARCHAR(100), \`placedAt\` VARCHAR(40), \`acceptedAt\` VARCHAR(40), \`vendorNote\` TEXT,
    \`dispatchDate\` VARCHAR(10), \`courier\` VARCHAR(255), \`docketNo\` VARCHAR(100), \`docketPhoto\` TEXT, \`dispatchedAt\` VARCHAR(40),
    \`mrrId\` VARCHAR(36), \`mrrNo\` VARCHAR(100), \`receivedAt\` VARCHAR(40), \`blockLocation\` VARCHAR(255), \`blockNo\` VARCHAR(100), \`closedAt\` VARCHAR(40),
    \`createdBy\` VARCHAR(255), \`createdAt\` VARCHAR(40), \`updatedBy\` VARCHAR(255), \`updateTimestamp\` VARCHAR(40),
    INDEX \`idx_bo_supplier\` (\`supplierId\`), INDEX \`idx_bo_stage\` (\`stage\`))`);
    await db.query(`CREATE TABLE IF NOT EXISTS \`block_order_events\` (
    \`id\` VARCHAR(36) PRIMARY KEY, \`blockOrderId\` VARCHAR(36) NOT NULL, \`stage\` VARCHAR(30), \`note\` TEXT, \`byName\` VARCHAR(255), \`bySide\` VARCHAR(10), \`at\` VARCHAR(40),
    INDEX \`idx_boe_order\` (\`blockOrderId\`))`);
    for (const col of ["materialId VARCHAR(36)", "materialErp VARCHAR(40)", "materialName VARCHAR(500)"]) {
        try {
            await db.query(`ALTER TABLE \`block_orders\` ADD COLUMN ${col}`);
        }
        catch { /* already there */ }
    }
    await db.query(`CREATE TABLE IF NOT EXISTS \`vendor_users\` (
    \`id\` VARCHAR(36) PRIMARY KEY, \`supplierId\` VARCHAR(36) NOT NULL, \`name\` VARCHAR(255) NOT NULL, \`login\` VARCHAR(255) NOT NULL UNIQUE,
    \`passwordHash\` VARCHAR(255), \`setupToken\` VARCHAR(100), \`setupExpires\` VARCHAR(40), \`active\` VARCHAR(5) NOT NULL DEFAULT 'Yes',
    \`lastLogin\` VARCHAR(40), \`createdBy\` VARCHAR(255), \`createdAt\` VARCHAR(40))`);
    ready = true;
    for (const col of ["passwordSetBy VARCHAR(255)", "passwordSetAt VARCHAR(40)"]) {
        try {
            await db.query(`ALTER TABLE \`vendor_users\` ADD COLUMN ${col}`);
        }
        catch { /* already there */ }
    }
}
async function addEvent(db, blockOrderId, stage, note, byName, bySide) {
    await db.query("INSERT INTO `block_order_events` SET ?", [{ id: crypto.randomUUID(), blockOrderId, stage, note: note.slice(0, 2000), byName, bySide, at: nowIso() }]);
}
export function registerBlockOrders(app, deps) {
    if (deps.mode !== "vendor") {
        const erpGuard = async (req, res, next) => {
            const user = await deps.getRequestUser(req);
            if (!user)
                return res.status(401).json({ error: "Unauthorized" });
            if (String(user.role) !== "Admin" && !["/npd-app/block-orders", "/npd-app/npd-items", "/npd-app/npd-item-form"].some((p) => deps.hasPermission(user, p)))
                return res.status(403).json({ error: "Forbidden" });
            req.boUser = user;
            next();
        };
        const adminOnly = (req, res) => {
            if (String(req.boUser?.role) !== "Admin") {
                res.status(403).json({ error: "Only Admin can manage supplier logins." });
                return false;
            }
            return true;
        };
        const who = (req) => t(req.boUser?.name || req.boUser?.email || "User");
        // ---------------- ERP side ----------------
        app.get("/api/block-orders", deps.requireAuth, erpGuard, async (_req, res) => {
            const db = await deps.getPool();
            if (!db)
                return res.status(503).json({ error: "Database unavailable" });
            try {
                await ensureTables(db);
                const [rows] = await db.query("SELECT * FROM `block_orders` ORDER BY `orderNo` DESC");
                const [events] = await db.query("SELECT * FROM `block_order_events` ORDER BY `at`");
                const byOrder = new Map();
                events.forEach((e) => byOrder.set(e.blockOrderId, [...(byOrder.get(e.blockOrderId) || []), e]));
                return res.json({ lateDays: LATE_DAYS_DEFAULT, rows: rows.map((r) => ({ ...r, quantity: Number(r.quantity), late: isLate(r, LATE_DAYS_DEFAULT), history: byOrder.get(r.id) || [] })) });
            }
            catch (error) {
                return res.status(500).json({ error: error.message });
            }
        });
        app.post("/api/block-orders", deps.requireAuth, erpGuard, async (req, res) => {
            const db = await deps.getPool();
            if (!db)
                return res.status(503).json({ error: "Database unavailable" });
            const b = req.body || {};
            try {
                await ensureTables(db);
                if (!t(b.erp) || !t(b.supplierId))
                    return res.status(400).json({ error: "Item (ERP) and supplier are required." });
                const qty = Number(b.quantity);
                if (!Number.isFinite(qty) || qty <= 0)
                    return res.status(400).json({ error: "Quantity must be more than 0." });
                const [sup] = await db.query("SELECT id, name FROM `suppliers` WHERE id = ? LIMIT 1", [t(b.supplierId)]);
                const supplier = sup[0];
                if (!supplier)
                    return res.status(400).json({ error: "Supplier not found." });
                const fields = { dueDate: t(b.dueDate).slice(0, 10) || null, npdId: t(b.npdId), erp: t(b.erp), itemName: t(b.itemName), partyName: t(b.partyName), ply: t(b.ply), flute: t(b.flute), colours: t(b.colours), artworkUrl: t(b.artworkUrl), blockThickness: t(b.blockThickness), blockType: t(b.blockType), quantity: qty, supplierId: supplier.id, supplierName: supplier.name, remarks: t(b.remarks), updatedBy: who(req), updateTimestamp: nowIso() };
                if (t(b.id)) {
                    const [ex] = await db.query("SELECT stage FROM `block_orders` WHERE id = ? LIMIT 1", [t(b.id)]);
                    const cur = ex[0];
                    if (!cur)
                        return res.status(404).json({ error: "Order not found." });
                    if (!["New", "Query"].includes(cur.stage))
                        return res.status(400).json({ error: "Only New or Query orders can be edited." });
                    await db.query("UPDATE `block_orders` SET ? WHERE id = ?", [fields, t(b.id)]);
                    await addEvent(db, t(b.id), cur.stage, "Order details edited", who(req), "erp");
                    deps.publish(["block_orders"]);
                    return res.json({ id: t(b.id) });
                }
                const orderDate = t(b.orderDate).slice(0, 10) || nowIso().slice(0, 10);
                if (!fields.itemName)
                    return res.status(400).json({ error: "Item name is missing for this ERP." });
                // Owner, 02-Jan-2027: each block order uses an Other material "<NPD item name> (PRINTING BLOCK)".
                // Reused when it already exists; otherwise created with the next 6-series ERP (highest + 1, never a used code).
                const conn = await db.getConnection();
                let created;
                try {
                    await conn.query("SELECT GET_LOCK('block_order_numbering', 15)");
                    await conn.beginTransaction();
                    const materialName = blockMaterialName(fields.itemName);
                    const [found] = await conn.query("SELECT id, erpCode, name FROM `materials` WHERE LOWER(TRIM(name)) = LOWER(?) LIMIT 1", [materialName]);
                    let material = found[0];
                    let materialCreated = false;
                    if (!material) {
                        const [mc] = await conn.query("SELECT erpCode FROM `materials`");
                        const [nc] = await conn.query("SELECT erp AS c FROM `npd` UNION ALL SELECT erpItemCode FROM `php_item_master` UNION ALL SELECT erpItemCode FROM `plate_item_master`");
                        const erpCode = nextOtherMaterialErp(mc.map((x) => x.erpCode), nc.map((x) => x.c));
                        const [grp] = await conn.query("SELECT id FROM `material_groups` WHERE UPPER(TRIM(name)) = 'PRINTING BLOCKS' LIMIT 1");
                        let groupId = grp[0]?.id;
                        if (!groupId) {
                            groupId = crypto.randomUUID();
                            await conn.query("INSERT INTO `material_groups` SET ?", [{ id: groupId, name: "PRINTING BLOCKS", updatedBy: who(req), updateTimestamp: nowIso() }]);
                        }
                        material = { id: crypto.randomUUID(), erpCode, name: materialName };
                        await conn.query("INSERT INTO `materials` SET ?", [{ id: material.id, type: "Other", erpCode, name: materialName, uom: "Nos", materialGroupId: groupId, updatedBy: who(req), updateTimestamp: nowIso() }]);
                        materialCreated = true;
                    }
                    const [nos] = await conn.query("SELECT orderNo FROM `block_orders`");
                    const orderNo = nextBlockOrderNo(nos.map((r) => r.orderNo), orderDate);
                    const id = crypto.randomUUID();
                    await conn.query("INSERT INTO `block_orders` SET ?", [{ id, orderNo, orderDate, stage: "New", createdBy: who(req), createdAt: nowIso(), ...fields, materialId: material.id, materialErp: material.erpCode, materialName: material.name }]);
                    await conn.query("INSERT INTO `block_order_events` SET ?", [{ id: crypto.randomUUID(), blockOrderId: id, stage: "New", note: `Order created · block item ${material.erpCode}${materialCreated ? " (new)" : ""}`, byName: who(req), bySide: "erp", at: nowIso() }]);
                    await conn.commit();
                    created = { id, orderNo, materialErp: material.erpCode, materialName: material.name, materialCreated };
                }
                catch (error) {
                    try {
                        await conn.rollback();
                    }
                    catch { /* ignore */ }
                    throw error;
                }
                finally {
                    try {
                        await conn.query("SELECT RELEASE_LOCK('block_order_numbering')");
                    }
                    catch { /* ignore */ }
                    conn.release();
                }
                deps.publish(["block_orders", "materials", "material_groups"]);
                return res.json(created);
            }
            catch (error) {
                return res.status(500).json({ error: error.message });
            }
        });
        // Stage moves by our team: Order Placed (with PO), back from Query, Received (with MRR), Closed, Cancelled.
        app.post("/api/block-orders/:id/stage", deps.requireAuth, erpGuard, async (req, res) => {
            const db = await deps.getPool();
            if (!db)
                return res.status(503).json({ error: "Database unavailable" });
            const to = t(req.body?.to);
            const note = t(req.body?.note);
            try {
                await ensureTables(db);
                const [rows] = await db.query("SELECT * FROM `block_orders` WHERE id = ? LIMIT 1", [t(req.params.id)]);
                const order = rows[0];
                if (!order)
                    return res.status(404).json({ error: "Order not found." });
                if (!canMove(order.stage, to, "erp"))
                    return res.status(400).json({ error: `Cannot move from ${order.stage} to ${to}.` });
                const patch = { stage: to, updatedBy: who(req), updateTimestamp: nowIso() };
                if (to === "Order Placed") {
                    const poId = t(req.body?.poId);
                    if (poId) {
                        const [po] = await db.query("SELECT id, poNo, supplierId FROM `purchase_orders` WHERE id = ? LIMIT 1", [poId]);
                        const p = po[0];
                        if (!p)
                            return res.status(400).json({ error: "PO not found." });
                        if (t(p.supplierId) !== t(order.supplierId))
                            return res.status(400).json({ error: "That PO is for another supplier." });
                        patch.poId = p.id;
                        patch.poNo = p.poNo;
                    }
                    else if (t(req.body?.poNo))
                        patch.poNo = t(req.body.poNo);
                    if (!patch.poNo && !order.poNo)
                        return res.status(400).json({ error: "Attach the PO first." });
                    if (!order.placedAt)
                        patch.placedAt = nowIso();
                }
                if (to === "Received") {
                    const mrrId = t(req.body?.mrrId);
                    if (!mrrId)
                        return res.status(400).json({ error: "Select the MRR." });
                    const [m] = await db.query("SELECT id, transactionNo, supplierId FROM `material_in` WHERE id = ? LIMIT 1", [mrrId]);
                    const mrr = m[0];
                    if (!mrr)
                        return res.status(400).json({ error: "MRR not found." });
                    if (t(mrr.supplierId) !== t(order.supplierId))
                        return res.status(400).json({ error: "That MRR is from another supplier." });
                    patch.mrrId = mrr.id;
                    patch.mrrNo = mrr.transactionNo;
                    patch.receivedAt = nowIso();
                }
                if (to === "Closed") {
                    patch.blockLocation = t(req.body?.blockLocation);
                    patch.blockNo = t(req.body?.blockNo);
                    patch.closedAt = nowIso();
                }
                await db.query("UPDATE `block_orders` SET ? WHERE id = ?", [patch, order.id]);
                await addEvent(db, order.id, to, note || (patch.poNo ? `PO ${patch.poNo}` : patch.mrrNo ? `MRR ${patch.mrrNo}` : ""), who(req), "erp");
                deps.publish(["block_orders"]);
                return res.json({ ok: true });
            }
            catch (error) {
                return res.status(500).json({ error: error.message });
            }
        });
        // Supplier logins (Admin only). The setup link lets the supplier choose their own password.
        app.get("/api/vendor-users", deps.requireAuth, erpGuard, async (req, res) => {
            if (!adminOnly(req, res))
                return;
            const db = await deps.getPool();
            try {
                await ensureTables(db);
                const [rows] = await db.query("SELECT v.id, v.supplierId, s.name AS supplierName, v.name, v.login, v.active, v.lastLogin, v.createdAt, v.passwordSetBy, v.passwordSetAt, (v.passwordHash IS NOT NULL) AS hasPassword FROM `vendor_users` v LEFT JOIN `suppliers` s ON s.id = v.supplierId ORDER BY s.name, v.name");
                return res.json({ rows });
            }
            catch (error) {
                return res.status(500).json({ error: error.message });
            }
        });
        app.post("/api/vendor-users", deps.requireAuth, erpGuard, async (req, res) => {
            if (!adminOnly(req, res))
                return;
            const db = await deps.getPool();
            const b = req.body || {};
            try {
                await ensureTables(db);
                const token = crypto.randomBytes(24).toString("hex");
                const expires = new Date(Date.now() + 7 * 86400000).toISOString();
                if (t(b.id)) {
                    const patch = {};
                    if (b.active === "Yes" || b.active === "No")
                        patch.active = b.active;
                    if (b.resetPassword) {
                        patch.setupToken = token;
                        patch.setupExpires = expires;
                    }
                    // Owner, 02-Jan-2027: Admin may set the supplier's password directly (stored only as a scrypt hash).
                    if (b.newPassword !== undefined) {
                        const pw = String(b.newPassword || "");
                        if (pw.length < 6)
                            return res.status(400).json({ error: "Password must be at least 6 characters." });
                        patch.passwordHash = hashPassword(pw);
                        patch.setupToken = null;
                        patch.setupExpires = null;
                        patch.passwordSetBy = who(req);
                        patch.passwordSetAt = nowIso();
                    }
                    if (!Object.keys(patch).length)
                        return res.status(400).json({ error: "Nothing to change." });
                    await db.query("UPDATE `vendor_users` SET ? WHERE id = ?", [patch, t(b.id)]);
                    return res.json({ ok: true, ...(b.resetPassword ? { setupLink: `${deps.vendorUrl()}/#/set-password?token=${token}` } : {}) });
                }
                if (!t(b.supplierId) || !t(b.name) || !t(b.login))
                    return res.status(400).json({ error: "Supplier, name and mobile/email are required." });
                const [sup] = await db.query("SELECT id FROM `suppliers` WHERE id = ? LIMIT 1", [t(b.supplierId)]);
                if (!sup.length)
                    return res.status(400).json({ error: "Supplier not found." });
                const [dup] = await db.query("SELECT id FROM `vendor_users` WHERE login = ? LIMIT 1", [t(b.login).toLowerCase()]);
                if (dup.length)
                    return res.status(400).json({ error: "This mobile/email already has a login." });
                await db.query("INSERT INTO `vendor_users` SET ?", [{ id: crypto.randomUUID(), supplierId: t(b.supplierId), name: t(b.name), login: t(b.login).toLowerCase(), setupToken: token, setupExpires: expires, active: "Yes", createdBy: who(req), createdAt: nowIso() }]);
                return res.json({ ok: true, setupLink: `${deps.vendorUrl()}/#/set-password?token=${token}` });
            }
            catch (error) {
                return res.status(500).json({ error: error.message });
            }
        });
    }
    if (deps.mode === "erp")
        return;
    // ---------------- Vendor side (/vendor-api, own login, never the ERP token) ----------------
    const vendorAuth = async (req, res, next) => {
        const header = t(req.headers.authorization);
        const payload = header.startsWith("Bearer ") ? deps.verifyToken(header.slice(7)) : null;
        if (!payload || payload.kind !== "vendor" || !payload.vendorUserId)
            return res.status(401).json({ error: "Please log in." });
        const db = await deps.getPool();
        await ensureTables(db);
        const [rows] = await db.query("SELECT id, supplierId, name, active FROM `vendor_users` WHERE id = ? LIMIT 1", [String(payload.vendorUserId)]);
        const vu = rows[0];
        if (!vu || vu.active !== "Yes")
            return res.status(401).json({ error: "Login stopped. Contact LNGRP." });
        req.vendor = vu;
        next();
    };
    app.post("/vendor-api/login", async (req, res) => {
        const db = await deps.getPool();
        if (!db)
            return res.status(503).json({ error: "Service unavailable" });
        try {
            await ensureTables(db);
            const [rows] = await db.query("SELECT v.*, s.name AS supplierName FROM `vendor_users` v LEFT JOIN `suppliers` s ON s.id = v.supplierId WHERE v.login = ? LIMIT 1", [t(req.body?.login).toLowerCase()]);
            const vu = rows[0];
            if (!vu || vu.active !== "Yes" || !checkPassword(String(req.body?.password || ""), vu.passwordHash))
                return res.status(401).json({ error: "Wrong login or password." });
            await db.query("UPDATE `vendor_users` SET lastLogin = ? WHERE id = ?", [nowIso(), vu.id]);
            return res.json({ token: deps.signToken({ kind: "vendor", vendorUserId: vu.id }), name: vu.name, supplierName: vu.supplierName });
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });
    app.post("/vendor-api/set-password", async (req, res) => {
        const db = await deps.getPool();
        try {
            await ensureTables(db);
            const password = String(req.body?.password || "");
            if (password.length < 8)
                return res.status(400).json({ error: "Password must be at least 8 characters." });
            const [rows] = await db.query("SELECT id, setupExpires FROM `vendor_users` WHERE setupToken = ? LIMIT 1", [t(req.body?.token)]);
            const vu = rows[0];
            if (!vu || !t(req.body?.token) || String(vu.setupExpires) < nowIso())
                return res.status(400).json({ error: "This link has expired. Ask LNGRP for a new one." });
            await db.query("UPDATE `vendor_users` SET passwordHash = ?, setupToken = NULL, setupExpires = NULL WHERE id = ?", [hashPassword(password), vu.id]);
            return res.json({ ok: true });
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });
    app.get("/vendor-api/orders", vendorAuth, async (req, res) => {
        const db = await deps.getPool();
        try {
            const [rows] = await db.query("SELECT * FROM `block_orders` WHERE supplierId = ? AND stage <> 'New' ORDER BY orderNo DESC", [req.vendor.supplierId]);
            return res.json({ rows: rows.map(vendorView) });
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });
    app.post("/vendor-api/orders/:id/:action", vendorAuth, async (req, res) => {
        const db = await deps.getPool();
        const vendor = req.vendor;
        const action = t(req.params.action);
        const to = action === "accept" ? "Accepted" : action === "query" ? "Query" : action === "dispatch" ? "Dispatched" : "";
        if (!to)
            return res.status(404).json({ error: "Unknown action." });
        try {
            const [rows] = await db.query("SELECT * FROM `block_orders` WHERE id = ? AND supplierId = ? LIMIT 1", [t(req.params.id), vendor.supplierId]);
            const order = rows[0];
            if (!order)
                return res.status(404).json({ error: "Order not found." });
            if (!canMove(order.stage, to, "vendor"))
                return res.status(400).json({ error: `This order is ${order.stage}; it cannot be marked ${to}.` });
            const patch = { stage: to, updatedBy: `${vendor.name} (supplier)`, updateTimestamp: nowIso() };
            let note = t(req.body?.note);
            if (to === "Accepted")
                patch.acceptedAt = nowIso();
            if (to === "Query") {
                if (!note)
                    return res.status(400).json({ error: "Write your question." });
                patch.vendorNote = note;
            }
            if (to === "Dispatched") {
                const date = t(req.body?.dispatchDate).slice(0, 10);
                if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !t(req.body?.courier))
                    return res.status(400).json({ error: "Enter dispatch date and courier name." });
                patch.dispatchDate = date;
                patch.courier = t(req.body.courier);
                patch.docketNo = t(req.body?.docketNo);
                patch.dispatchedAt = nowIso();
                const photo = String(req.body?.docketPhoto || "");
                const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(photo);
                if (m) {
                    const buf = Buffer.from(m[2], "base64");
                    if (buf.length > 6 * 1024 * 1024)
                        return res.status(400).json({ error: "Photo too large (max 6 MB)." });
                    const filename = `docket-${order.id}-${Date.now()}.${m[1].split("/")[1]}`;
                    await db.query("REPLACE INTO `uploaded_files` (`filename`, `mimeType`, `data`) VALUES (?, ?, ?)", [filename, m[1], buf]);
                    patch.docketPhoto = `${deps.publicUrl()}/uploads/${encodeURIComponent(filename)}`;
                }
                note = note || `Sent by ${patch.courier}${patch.docketNo ? `, docket ${patch.docketNo}` : ""}`;
            }
            await db.query("UPDATE `block_orders` SET ? WHERE id = ?", [patch, order.id]);
            await addEvent(db, order.id, to, note, vendor.name, "vendor");
            deps.publish(["block_orders"]);
            return res.json({ ok: true });
        }
        catch (error) {
            return res.status(500).json({ error: error.message });
        }
    });
}
