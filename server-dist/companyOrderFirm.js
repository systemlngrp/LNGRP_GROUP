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
    if (!lockedFirm || lockedFirm === fid)
        return null;
    const firmName = String(rows[0]?.firmName || "the assigned firm");
    return `Orders for ${rows[0]?.name || "this customer"} can be taken only by ${firmName}.`;
}
