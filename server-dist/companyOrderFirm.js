export async function companyOrderFirmError(db, companyId, firmId) {
    const cid = String(companyId || "").trim();
    const fid = String(firmId || "").trim();
    if (!cid)
        return null;
    let rows = [];
    try {
        const [result] = await db.query("SELECT c.name, c.orderFirmId, f.firmName FROM `companies` c LEFT JOIN `firms` f ON f.id = c.orderFirmId WHERE c.id = ? LIMIT 1", [cid]);
        rows = result;
    }
    catch {
        return null; // column not there yet: no lock
    }
    const lockedFirm = String(rows[0]?.orderFirmId || "").trim();
    // Owner's rule (3-Dec-2026): LNKI takes orders only for customers whose Allowed Firm
    // (Orders Only By Firm) is LNKI.
    if (fid && lockedFirm !== fid && await isLnkiFirm(db, fid)) {
        return `LNKI takes orders only for customers with Allowed Firm = LNKI in Companies Master. ${rows[0]?.name || "This customer"} is not one of them.`;
    }
    if (!lockedFirm || lockedFirm === fid)
        return null;
    const firmName = String(rows[0]?.firmName || "the assigned firm");
    return `Orders for ${rows[0]?.name || "this customer"} can be taken only by ${firmName}.`;
}
/** LNKI (Laxmi Narayan Kraft Industries), by short name or firm name. */
export async function isLnkiFirm(db, firmId) {
    try {
        const [result] = await db.query("SELECT shortName, firmName FROM `firms` WHERE id = ? LIMIT 1", [firmId]);
        const firm = result[0];
        const short = String(firm?.shortName || "").trim().toUpperCase();
        const name = String(firm?.firmName || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
        return short === "LNKI" || name === "laxminarayankraftindustries";
    }
    catch {
        return false;
    }
}
