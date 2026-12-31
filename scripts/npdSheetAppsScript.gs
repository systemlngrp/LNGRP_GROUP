// LNGRP ERP → NPD sheet sync (Owner, 31-Dec-2026). PHP, Plate, NPD and Companies: a new ERP (company: new
// GST / name) is added as a row; an existing one is updated (blank and changed cells). Pulls PHP / Plate items (and fills new columns of
// NPD and Companies) from system.lngrp.in. Rules: match by ERP, never change a sheet ID, new ERP = new
// row with a new unique ID, add missing columns, never touch formulas, never blank a filled cell.
// Run lngrpErpSync() once by hand (to allow access), then lngrpInstallTrigger() to run it every 5 minutes.
const LNGRP_API = 'https://system.lngrp.in/api/sheet-export?table=';
const LNGRP_SKIP = /^(id|syncsource|syncstatus|synchash|syncerror|syncedat|lastsyncedat|sheetrow.*|sheetrownumber|updatedby|updatetimestamp|npdupdatetimestamp|tallytimestamp)$/i;
const LNGRP_STOCK = /^(opening|openingqty|receipt|production|productionoutputqty|invoiced|balance|closing|stock.*|.*stock)$/i;
const LNGRP_TABS = [
  { tab: 'PHP ITEM MASTER', table: 'php', idHeader: 'phpid', idColumn: 'phpId', keyColumn: 'erpItemCode', mode: 'full', map: [["Timestamp", "timestamp"], ["NPD_ID", "npdId"], ["ERP Item Code", "erpItemCode"], ["Master Item Name ERP Code", "masterItemNameErpCode"], ["Item Name", "itemName"], ["Company", "company"], ["Rate", "rate"], ["Length", "length"], ["Breadth", "breadth"], ["Height", "height"], ["Creasor 1", "creasor1"], ["Creasor 2", "creasor2"], ["No. of Ply", "noOfPly"], ["Number of Holes in PHP", "numberOfHolesInPhp"], ["Number of Sets/ Pcs per Box", "numberOfSetsPerBox"], ["Flute Type", "fluteType"], ["Take Up", "takeUp"], ["L1", "l1"], ["L1 BF", "l1Bf"], ["F1", "f1"], ["F1 BF", "f1Bf"], ["L2", "l2"], ["L2 BF", "l2Bf"], ["F2", "f2"], ["F2 BF", "f2Bf"], ["L3", "l3"], ["L3 BF", "l3Bf"], ["Board GSM (req) GM/m2", "boardGsmReq"], ["Brusting Strength (Req) KG/cm2", "brustingStrengthReq"], ["Weight Per Pc/ Set (req)", "weightPerPcReq"], ["Calculated Weight Per PC/Set(req)", "calculatedWeightPerPcReq"], ["Item Id", "itemId"], ["phpid", "phpId"], ["PHPID", "phpId"], ["php_id", "phpId"], ["PHP ID", "phpId"], ["php id", "phpId"], ["CATEGORY", "category"], ["Holes Oreintation (L )", "holesOrientationL"], ["Holes Oreintation (W)", "holesOrientationW"], ["No. of Length Plates", "noOfLengthPlates"], ["No. of Length  Plates", "noOfLengthPlates"], ["No. of Width Plates", "noOfWidthPlates"], ["No. of Width  Plates", "noOfWidthPlates"], ["No. of Ups for RAPC", "noOfUpsForRapc"], ["RAPC", "rapc"], ["No. of Ups for Cutting Length (Length piece)", "noOfUpsForCuttingLengthPiece"], ["Cutting Size (Length Piece)", "cuttingSizeLengthPiece"], ["No. of Ups for Cutting Length (Width Piece)", "noOfUpsForCuttingWidthPiece"], ["Cutting Size (Width Piece)", "cuttingSizeWidthPiece"], ["Plan Qty", "planQty"], ["Sheet Required to Produce (Length Piece)", "sheetRequiredLengthPiece"], ["Sheet Required to Produce (Width Piece)", "sheetRequiredWidthPiece"], ["Cutter Location", "cutterLocation"], ["FOC or non FOC", "focOrNonFoc"], ["If Non FOC then Rate", "nonFocRate"], ["Deviation", "deviation"], ["Approval Timestamp", "approvalTimestamp"], ["Approval Email", "approvalEmail"], ["BOX TYPE", "boxType"], ["SYNC IN ITEM MASTER", "syncInItemMaster"], ["Total Weight (Grams", "totalWeightGrams"], ["Total Weight (Grams)", "totalWeightGrams"], ["Calculated B GSM", "calculatedBGsm"], ["Calcuted B GSM", "calculatedBGsm"], ["Calculted B GSM", "calculatedBGsm"], ["9001", "item9001"], ["9002", "item9002"], ["9003", "item9003"], ["9004", "item9004"], ["Hostinger Sync", "hostingerSync"]] },
  { tab: 'PLATE ITEM MASTER', table: 'plate', idHeader: 'plateid', idColumn: 'plateId', keyColumn: 'erpItemCode', mode: 'full', map: [["Timestamp", "timestamp"], ["NPD_ID", "npdId"], ["ERP Item Code", "erpItemCode"], ["Master Item Name ERP Code", "masterItemNameErpCode"], ["Item Name", "itemName"], ["Company", "company"], ["Rate", "rate"], ["Type of Plate", "typeOfPlate"], ["Length", "length"], ["Breadth", "breadth"], ["Height", "height"], ["Creasor 1", "creasor1"], ["Creasor 2", "creasor2"], ["No. of Ply", "noOfPly"], ["Number of Sets/ Pcs per Box", "numberOfSetsPerBox"], ["Flute Type", "fluteType"], ["Take Up", "takeUp"], ["L1", "l1"], ["L1 BF", "l1Bf"], ["F1", "f1"], ["F1 BF", "f1Bf"], ["L2", "l2"], ["L2 BF", "l2Bf"], ["F2", "f2"], ["F2 BF", "f2Bf"], ["L3", "l3"], ["L3 BF", "l3Bf"], ["Board GSM (req) GM/m2", "boardGsmReq"], ["Brusting Strength (Req) KG/cm2", "brustingStrengthReq"], ["Weight Per Pc/ Set (req)", "weightPerPcReq"], ["Calculated Weight Per PC/Set(req)", "calculatedWeightPerPcReq"], ["Item Id", "itemId"], ["plateid", "plateId"], ["Plate ID", "plateId"], ["plate id", "plateId"], ["CATEGORY", "category"], ["No. of Ups for RAPC", "noOfUpsForRapc"], ["RAPC", "rapc"], ["No. of Ups for Cutting", "noOfUpsForCutting"], ["Cutting Size (Length Piece)", "cuttingSizeLengthPiece"], ["Plan Qty", "planQty"], ["Sheet Required to Produce (Length Piece)", "sheetRequiredLengthPiece"], ["Cutter Location", "cutterLocation"], ["FOC or non FOC", "focOrNonFoc"], ["If Non FOC then Rate", "nonFocRate"], ["Deviation", "deviation"], ["Approval Timestamp", "approvalTimestamp"], ["Approval Email", "approvalEmail"], ["BOX TYPE", "boxType"], ["SYNC IN ITEM MASTER", "syncInItemMaster"], ["Calculated B GSM", "calculatedBGsm"], ["Calcuted B GSM", "calculatedBGsm"], ["Calculted B GSM", "calculatedBGsm"], ["Total Weight (Grams", "totalWeightGrams"], ["Total Weight (Grams)", "totalWeightGrams"], ["9001", "item9001"], ["9002", "item9002"], ["9003", "item9003"], ["9004", "item9004"], ["Hostinger Sync", "hostingerSync"]] },
  { tab: 'NPD', table: 'npd', idHeader: 'NPD ID', idColumn: 'npdId', keyColumn: 'erp', mode: 'full', alwaysUpdate: ['hsnCode'], map: [["HSN Code", "hsnCode"], ["NPD ID", "npdId"], ["Timestamp", "timestamp"], ["Date", "date"], ["BOX TYPE", "boxType"], ["Company Id", "companyId"], ["Customer Name", "customerName"], ["Contact Person", "contactPerson"], ["Contact Number", "contactNumber"], ["Email", "email"], ["Item Name", "itemName"], ["ERP", "erp"], ["Rate", "rate"], ["Last Approved Order rate", "rate"], ["UOM", "uom"], ["Flute Type", "fluteType"], ["Ply", "ply"], ["No Of Parts", "noOfParts"], ["No Of Ups", "noOfUps"], ["Id to Od 2", "idToOd2"], ["Open Length", "openLength"], ["Open Width", "openWidth"], ["Length (ID)", "lengthId"], ["Breadth (ID)", "breadthId"], ["Height (ID)", "heightId"], ["Length (OD)", "lengthOd"], ["Breadth (OD)", "breadthOd"], ["Height (OD)", "heightOd"], ["PS-L1", "psL1"], ["PS L1-BF", "psL1Bf"], ["PS F1", "psF1"], ["PS F1-BF", "psF1Bf"], ["PS L2", "psL2"], ["PS L2-BF", "psL2Bf"], ["PS F2", "psF2"], ["PS F2-BF", "psF2Bf"], ["PS L3", "psL3"], ["PS L3-BF", "psL3Bf"], ["Material Weight inside in One Box", "materialWeightInsideInOneBox"], ["Stack Height", "stackHeight"], ["Safety Factor", "safetyFactor"], ["CS (Kg) Std", "csKgStd"], ["CS (Kg) Target", "csKgTarget"], ["BS (kg/cm2) Std", "bsKgCm2Std"], ["BS (kg/cm2) Calculated", "bsKgCm2Calculated"], ["Take up Factor", "takeUpFactor"], ["UPS", "ups"], ["Internal UPS", "internalUps"], ["Internal RAPC", "internalRapc"], ["Internal Rapc", "internalRapc"], ["RAPC Internal", "internalRapc"], ["Rapc Internal", "internalRapc"], ["RAPC", "rapc"], ["Opening", "opening"], ["Receipt", "receipt"], ["Production", "production"], ["Invoiced", "invoiced"], ["Balance", "balance"], ["GST Rate", "gstRate"], ["Part", "part"], ["Cutting with Trimming", "cuttingWithTrimming"], ["Standard Weight(gms)", "standardWeightGms"], ["Calculated Weight per Box", "calculatedWeightPerBox"], ["Standard B GSM", "standardBGsm"], ["Calculated B GSM", "calculatedBGsm"], ["Stitching/Gluing", "stitchingGluing"], ["RSL1", "rsl1"], ["RSL1-BF", "rsl1Bf"], ["RSF2", "rsf2"], ["RSF2-BF", "rsf2Bf"], ["RSL3", "rsl3"], ["RSL3-BF", "rsl3Bf"], ["RSF4", "rsf4"], ["RSF4-BF", "rsf4Bf"], ["RSL5", "rsl5"], ["RSF5-BF", "rsf5Bf"], ["Flap Size", "flapSize"], ["Deckle Size", "deckleSize"], ["Top Paper Shade", "topPaperShade"], ["Color Id 1", "colorId1"], ["Printing Colour 1", "printingColour1"], ["Color Id 2", "colorId2"], ["Printing Colour 2", "printingColour2"], ["Printing Colour 3", "printingColour3"], ["PLAIN BOX", "plainBox"], ["Whether Plate Applicable", "whetherPlateApplicable"], ["Whether PHP Applicable", "whetherPhpApplicable"], ["Dimensions Approved", "dimensionsApproved"], ["Artwork Approved", "artworkApproved"], ["Artwork Upload", "artworkUpload"], ["URL", "url"], ["SEPC CARD", "artworkUpload"], ["SPEC CARD", "artworkUpload"], ["Spec Card", "artworkUpload"], ["ARTWORK", "url"], ["PO Date", "poDate"], ["PO Number", "poNumber"], ["Supplier", "supplier"], ["Printing Block Item Name", "printingBlockItemName"], ["Block Size (Sq Inch)", "blockSizeSqInch"], ["Approved Rate of Supplier", "approvedRateOfSupplier"], ["PO PDF", "poPdf"], ["Chargeable to Customer", "chargeableToCustomer"], ["Amount", "amount"], ["PO PDF Approval", "poPdfApproval"], ["Email Sent to Supplier", "emailSentToSupplier"], ["Email Timestamp", "emailTimestamp"], ["Invoice No.", "invoiceNo"], ["Invoice Date", "invoiceDate"], ["Invoice Amount", "invoiceAmount"], ["GE No.", "geNo"], ["MRR No.", "mrrNo"], ["Date of Receipt", "dateOfReceipt"], ["Supplier Invoice No.(MRR)", "supplierInvoiceNoMrr"], ["Item Value (MRR)", "itemValueMrr"], ["Invoice Value (MRR)", "invoiceValueMrr"], ["Approval Status", "approvalStatus"], ["Debit Note No.", "debitNoteNo"], ["Debit Note Date", "debitNoteDate"], ["Debit Note Amount", "debitNoteAmount"], ["Customer PO No.", "customerPoNo"], ["Customer PO Date", "customerPoDate"], ["Order Quantity", "orderQuantity"], ["Order Rate", "orderRate"], ["Customer PO Amount", "customerPoAmount"], ["No. of Boxes per Sheet in case of Die Cut Box", "boxesPerSheetDieCut"], ["Reel Size", "reelSize"], ["Cutting Size", "cuttingSize"], ["Rapc for single box", "rapcForSingleBox"], ["No Of Die Cut Ups(No Of Boxes In One Die Sheet)", "dieCutUps"], ["SYNC IN ITEM MASTER", "syncInItemMaster"], ["PLATE/PHP WEIGHT", "platePhpWeight"], ["NPD Update Timestamp", "npdUpdateTimestamp"], ["GSM Least Cost", "gsmLeastCost"], ["Backing Paper Shade", "backingPaperShade"], ["9001", "item9001"], ["9002", "item9002"], ["9003", "item9003"], ["9004", "item9004"], ["Artwork", "artwork"], ["Spec", "spec"]] },
  { tab: 'Companies', table: 'companies', idHeader: 'Id', idColumn: 'id', keyColumn: 'companies', mode: 'full', map: [["Id", "id"], ["Company", "name"], ["Address", "address"], ["District", "district"], ["State", "state"], ["GST NO", "gstNo"], ["Email", "email"], ["Contact Person", "contactPerson"], ["Contact Number", "contactNumber"], ["PIN", "pin"], ["NPD Hostinger Sync", "npdHostingerSync"], ["Sales Person", "salesPerson"], ["GST Type", "gstType"], ["PAN No", "panNo"], ["PAYMENT TERMS", "paymentTerms"], ["OPENING BALANCE", "openingBalance"], ["OVERDUES", "overdues"], ["TARGET", "target"], ["REFF. PERSON", "reffPerson"], ["Priority", "priority"], ["Followup Frequency", "followupFrequency"], ["Auto Email", "autoEmail"], ["Followup Approval", "followupApproval"]] },
];

function lngrpErpSync() {
  const ss = SpreadsheetApp.openById('11t8tbmpCv_YsWKKQ1iedj2XBpJJUdpeLY5_-lce3g0I');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  const log = [];
  try {
    Session.getActiveUser().getEmail(); // asks for the email permission the ERP checks
    const token = ScriptApp.getOAuthToken();
    for (const cfg of LNGRP_TABS) {
      const sh = ss.getSheetByName(cfg.tab);
      if (!sh) { log.push(cfg.tab + ': tab not found'); continue; }
      const resp = UrlFetchApp.fetch(LNGRP_API + cfg.table, { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
      if (resp.getResponseCode() !== 200) { log.push(cfg.tab + ': ERP ' + resp.getResponseCode() + ' ' + resp.getContentText().slice(0, 200)); continue; }
      const db = JSON.parse(resp.getContentText());
      log.push(lngrpSyncTab_(sh, db, cfg));
    }
  } catch (e) {
    log.push('Failed: ' + e.message);
  } finally {
    lock.releaseLock();
  }
  const msg = new Date().toLocaleString() + ' | ' + log.join(' | ');
  console.log(msg);
  const runLog = ss.getSheetByName('Run Log');
  if (runLog) runLog.appendRow([new Date(), 'ERP → Sheet sync', log.join(' | ')]);
  return msg;
}

function lngrpSyncTab_(sh, db, cfg) {
  const str = (v) => (v === null || v === undefined ? '' : (v instanceof Date ? v.toISOString() : String(v))).trim();
  const tz = Session.getScriptTimeZone();
  // Sheet dates come back as Date objects: compare them by day (and minute when the ERP value has a time).
  const same = (a, b) => {
    if (a instanceof Date) {
      const y = str(b); if (!y) return false;
      const hasTime = /\d{2}:\d{2}/.test(y);
      const sheetText = Utilities.formatDate(a, tz, hasTime ? 'yyyy-MM-dd HH:mm' : 'yyyy-MM-dd');
      const dbDate = new Date(y.replace(' ', 'T'));
      const dbText = isNaN(dbDate.getTime()) ? y.slice(0, hasTime ? 16 : 10) : Utilities.formatDate(dbDate, tz, hasTime ? 'yyyy-MM-dd HH:mm' : 'yyyy-MM-dd');
      return sheetText === dbText || sheetText === y.slice(0, hasTime ? 16 : 10).replace('T', ' ');
    }
    if (typeof a === 'boolean') return String(a).toUpperCase() === str(b).toUpperCase() || (a ? /^(yes|y|1|true)$/i : /^(no|n|0|false|)$/i).test(str(b));
    const x = str(a), y = str(b); if (x === y) return true; const n = /^-?\d+(\.\d+)?$/; return n.test(x) && n.test(y) && Number(x) === Number(y);
  };
  const lastCol = Math.max(sh.getLastColumn(), 1), lastRow = sh.getLastRow();
  const header = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(str);
  const body = lastRow > 1 ? sh.getRange(2, 1, lastRow - 1, lastCol) : null;
  const values = body ? body.getValues() : [];
  const formulas = body ? body.getFormulas() : [];
  // DB column -> sheet header
  const byCol = {};
  cfg.map.forEach(([h, c]) => { (byCol[c] = byCol[c] || []).push(h); });
  const colHeader = {};
  db.columns.forEach((c) => {
    if (LNGRP_SKIP.test(c) || LNGRP_STOCK.test(c)) return;
    const opts = byCol[c] || [];
    const present = opts.find((h) => header.indexOf(str(h)) >= 0);
    colHeader[c] = present ? str(present) : str(opts[0] || c);
  });
  const added = [];
  Object.values(colHeader).forEach((h) => { if (header.indexOf(h) < 0) { header.push(h); added.push(h); } });
  if (added.length) {
    if (sh.getMaxColumns() < header.length) sh.insertColumnsAfter(sh.getMaxColumns(), header.length - sh.getMaxColumns());
    sh.getRange(1, lastCol + 1, 1, added.length).setValues([added]);
  }
  const at = (h) => header.indexOf(h);
  const idAt = at(str(cfg.idHeader));
  const isCo = cfg.keyColumn === 'companies';
  const gst = (v) => str(v).replace(/\s+/g, '').toUpperCase(), nm = (v) => str(v).replace(/\s+/g, ' ').toUpperCase();
  // sheet lookups
  const byKey = {}, byId = {}, byGst = {}, byName = {};
  const keyAt = isCo ? -1 : at(colHeader[cfg.keyColumn]);
  values.forEach((r, i) => {
    const id = str(r[idAt]); if (id && byId[id] === undefined) byId[id] = i;
    if (isCo) { const g = gst(r[at(colHeader.gstNo)]); if (g) (byGst[g] = byGst[g] || []).push(i); const n = nm(r[at(colHeader.name)]); if (n && byName[n] === undefined) byName[n] = i; return; }
    const k = str(r[keyAt]); if (k && byKey[k] === undefined) byKey[k] = i;
  });
  const dbKey = (d) => (isCo ? nm(d.name) : str(d[cfg.keyColumn]));
  const count = {}; db.rows.forEach((d) => { const k = dbKey(d); if (k) count[k] = (count[k] || 0) + 1; });
  const taken = {}; values.forEach((r) => { const id = str(r[idAt]); if (id) taken[id] = 1; });
  const newId = () => { let id; do { id = Utilities.getUuid().replace(/-/g, '').slice(0, 8); } while (taken[id]); taken[id] = 1; return id; };
  let updatedRows = 0, updatedCells = 0, skipped = 0, repeated = 0;
  const appends = [], cellWrites = [], samples = [];
  for (const d of db.rows) {
    const k = dbKey(d);
    if (!k) { skipped++; continue; }
    if (count[k] > 1) { repeated++; continue; }
    let row;
    if (isCo) { const l = byGst[gst(d.gstNo)]; row = l && l.length === 1 ? l[0] : byName[nm(d.name)]; }
    else { row = byKey[k]; if (row === undefined) { const r2 = byId[str(d[cfg.idColumn])]; if (r2 !== undefined && !str(values[r2][keyAt])) row = r2; } }
    if (row !== undefined) {
      let changed = 0;
      Object.keys(colHeader).forEach((c) => {
        const h = colHeader[c], ci = at(h);
        if (ci === idAt || c === 'timestamp') return;
        if ((cfg.mode === 'columns' || cfg.mode === 'add') && added.indexOf(h) < 0 && !(cfg.alwaysUpdate || []).includes(c)) return;
        const v = d[c];
        if (ci < lastCol && formulas[row] && formulas[row][ci]) return;
        const cur = ci < lastCol ? values[row][ci] : '';
        if (!str(v) && str(cur)) return;
        if (same(cur, v)) return;
        if (samples.length < 6) samples.push(h + ' [' + (cur instanceof Date ? 'Date ' + Utilities.formatDate(cur, tz, 'yyyy-MM-dd HH:mm') : typeof cur + ' ' + str(cur).slice(0, 40)) + '] -> [' + str(v).slice(0, 40) + ']');
        cellWrites.push([row + 2, ci + 1, str(v)]); changed++;
      });
      if (changed) { updatedRows++; updatedCells += changed; }
    } else if (cfg.mode === 'full' || cfg.mode === 'add') {
      const r = new Array(header.length).fill('');
      Object.keys(colHeader).forEach((c) => { r[at(colHeader[c])] = str(d[c]); });
      const own = str(d[cfg.idColumn]);
      r[idAt] = own && !taken[own] ? (taken[own] = 1, own) : newId();
      appends.push(r); byKey[k] = -1; if (isCo) byName[k] = -1;
    }
  }
  // write changed cells, grouped by row into one range per row segment
  // Columns without formulas are written in one go; columns with formulas cell by cell.
  const byColumn = {};
  cellWrites.forEach(([r, c, v]) => { (byColumn[c] = byColumn[c] || []).push([r, v]); });
  Object.keys(byColumn).forEach((cKey) => {
    const c = Number(cKey), list = byColumn[c], ci = c - 1;
    const hasFormula = ci < lastCol && formulas.some((fr) => fr[ci]);
    if (hasFormula || list.length < 20 || values.length === 0) { list.forEach(([r, v]) => sh.getRange(r, c).setValue(v)); return; }
    const col = values.map((vr) => [ci < lastCol ? vr[ci] : '']);
    list.forEach(([r, v]) => { col[r - 2][0] = v; });
    sh.getRange(2, c, col.length, 1).setValues(col);
  });
  if (appends.length) sh.getRange(sh.getLastRow() + 1, 1, appends.length, header.length).setValues(appends);
  return cfg.tab + ': ' + updatedRows + ' rows updated (' + updatedCells + ' cells), ' + appends.length + ' added, ' + added.length + ' new columns' + (skipped ? ', ' + skipped + ' without ERP' : '') + (repeated ? ', ' + repeated + ' repeated ERP skipped' : '') + (samples.length ? ' | changes e.g.: ' + samples.join(' ; ') : '');
}

function lngrpInstallTrigger() {
  ScriptApp.getProjectTriggers().filter((t) => t.getHandlerFunction() === 'lngrpErpSync').forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('lngrpErpSync').timeBased().everyMinutes(5).create();
  return 'Runs every 5 minutes';
}
