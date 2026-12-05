// What has reached the WhatsApp webhook since the server started, for the Dashboard.
// Kept apart so both the intake and the task routes can use it without importing each other.
export const waSeen = {
    calls: 0, lastCallAt: "",
    badSignature: 0, lastBadSignatureAt: "",
    otherNumber: 0, lastOtherNumberId: "",
    stored: 0, lastStoredAt: "",
    nothingUseful: 0,
    lastError: "", lastErrorAt: "",
};
