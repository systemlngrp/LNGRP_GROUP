import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fixScheduleParty, scheduleLinkReason, splitPoNumbers, type ReasonOrder } from "./scheduleLinkReason.js";

const order = (over: Partial<ReasonOrder>): ReasonOrder => ({ id: "o", orderNo: "ORD/1", status: "Pending Scheduling", companyId: "c1", companyName: "EMAMI LIMITED-(PACHARIA)", itemId: "i1", poNumber: "6500667932", left: 0, ...over });
const input = { companyId: "c1", companyName: "EMAMI LIMITED-(PACHARIA)", itemId: "i1", itemName: "PML-ZP-RG-LQ-650ML", poNumber: "6500667932", qty: 2000 };

describe("AI Reason on Pending Schedule Linking", () => {
  it("splits a PO field with several POs", () => {
    assert.deepEqual(splitPoNumbers("4500879276,4500879974"), ["4500879276", "4500879974"]);
    assert.deepEqual(splitPoNumbers("PO-4521"), ["PO-4521"]);
  });

  it("says when the order on the PO is fully scheduled", () => {
    const text = scheduleLinkReason(input, [order({ orderNo: "LNCB-2/ORD/26-27/10961", status: "Scheduled" })]);
    assert.match(text, /LNCB-2\/ORD\/26-27\/10961 on PO 6500667932 is already fully scheduled/);
    assert.match(text, /To raise LNCB-2\/ORD\/26-27\/10961 by 2,000, enter 2,000 in Link; it links itself once Admin approves/);
  });

  it("says when the order has too little left", () => {
    const short = scheduleLinkReason(input, [order({ orderNo: "ORD/9", left: 60 })]);
    assert.match(short, /Order ORD\/9 on PO 6500667932 has only 60 left to schedule; this schedule asks 2,000/);
    assert.match(short, /To raise ORD\/9 by 1,940, enter 2,000 in Link/);
  });

  it("says when several orders could take it", () => {
    assert.match(scheduleLinkReason(input, [order({ orderNo: "A", left: 3000 }), order({ id: "b", orderNo: "B", left: 2500 })]), /^2 orders could take it \(A: 3,000 left, B: 2,500 left\)/);
  });

  it("says when the mail's total was too big for the one order", () => {
    assert.match(scheduleLinkReason({ ...input, mailTotal: 5000 }, [order({ left: 3000 })]), /not for the mail's total of 5,000/);
  });

  it("finds the order under another party", () => {
    const text = scheduleLinkReason({ ...input, companyId: "c9", companyName: "EMAMI LIMITED" }, [order({ orderNo: "ORD/5", left: 2000 })]);
    assert.match(text, /Party not matched: order ORD\/5 .* under "EMAMI LIMITED-\(PACHARIA\)", but the AI read the party as "EMAMI LIMITED"/);
  });

  it("covers no order, other items, an unmatched item and two POs", () => {
    assert.equal(scheduleLinkReason(input, []), "No order found for PO 6500667932.");
    assert.match(scheduleLinkReason(input, [order({ itemId: "i2" })]), /has orders for other items, but none for this item/);
    assert.match(scheduleLinkReason({ ...input, itemId: "" }, []), /not matched to an ERP item/);
    assert.match(scheduleLinkReason({ ...input, poNumber: "4500879276,4500879974" }, []), /The PO field has 2 POs/);
    assert.match(scheduleLinkReason(input, [order({ status: "Pending PH" })]), /is in Pending PH, not yet in Pending Scheduling/);
  });
});

describe("AI Reason when the item was not matched", () => {
  it("finds the item on the PO under the other party and explains the party mismatch", () => {
    const text = scheduleLinkReason(
      { companyId: "c63", companyName: "EMAMI LIMITED", itemId: "", itemName: "PML-ZP-RG-LQ-650ML-MB+DUAL ADD", poNumber: "6500667932", qty: 2000 },
      [
        order({ id: "a", orderNo: "LNCB-2/ORD/26-27/10961", companyId: "c64", itemId: "i86", itemName: "PML-ZP-RG-LQ-650ML-MB+DUAL ADD 151037168", status: "Scheduled" }),
        order({ id: "b", orderNo: "LNCB-2/ORD/26-27/11159", companyId: "c64", itemId: "i71", itemName: "PML-ZP-RG-LO-200ML-MB+DUAL ADD 151037170", left: 101 }),
      ],
    );
    assert.match(text, /^Party mismatch: the AI read the party as "EMAMI LIMITED", but PO 6500667932 and this item are under "EMAMI LIMITED-\(PACHARIA\)"/);
    assert.match(text, /LNCB-2\/ORD\/26-27\/10961 on PO 6500667932 is already fully scheduled/);
    assert.doesNotMatch(text, /11159/);
  });
});

describe("schedules saved under the wrong one of two parties sharing a GSTIN", () => {
  const am = { id: "abcd63", name: "EMAMI LIMITED" };
  const pa = { id: "abcd64", name: "EMAMI LIMITED-(PACHARIA)" };
  const items = [
    { id: "n1", erp: "90130064", itemName: "PML-ZCP 450 GM MBOX -151008171", companyId: "abcd64" },
    { id: "n2", erp: "90130001", itemName: "PML-ZP-RG-LQ-650ML-MB+DUAL ADD", companyId: "abcd64" },
    { id: "n3", erp: "90130002", itemName: "PML-ZP-RG-LQ-650ML-MB+DUAL ADD", companyId: "abcd63" },
  ];
  it("splits slash-separated POs only when each piece is a long number", () => {
    assert.deepEqual(splitPoNumbers("6500676276/6500671997/6500667923"), ["6500676276", "6500671997", "6500667923"]);
    assert.deepEqual(splitPoNumbers("PO/26-27/15"), ["PO/26-27/15"]);
  });
  it("moves it to the party the PO's orders are under and matches that party's item", () => {
    const fix = fixScheduleParty({ companyId: "abcd63", itemId: "", itemName: "PML-ZP-RG-LQ-650ML-MB+DUAL ADD" }, [am, pa], ["abcd64", "abcd64"], items);
    assert.equal(fix?.company.id, "abcd64");
    assert.equal(fix?.item?.id, "n2");
    assert.match(fix?.why || "", /PO's orders/);
  });
  it("takes the one item that starts with the mail's name", () => {
    assert.equal(fixScheduleParty({ companyId: "abcd63", itemId: "", itemName: "PML-ZCP 450 GM MBOX" }, [am, pa], ["abcd64"], items)?.item?.id, "n1");
  });
  it("with no order on the PO, uses the one party that has the item; both or neither leaves it", () => {
    assert.equal(fixScheduleParty({ companyId: "abcd63", itemId: "", itemName: "PML-ZCP 450 GM MBOX" }, [am, pa], [], items)?.company.id, "abcd64");
    assert.equal(fixScheduleParty({ companyId: "abcd63", itemId: "", itemName: "PML-ZP-RG-LQ-650ML-MB+DUAL ADD" }, [am, pa], [], items), null);
    assert.equal(fixScheduleParty({ companyId: "abcd63", itemId: "", itemName: "NEW ITEM" }, [am, pa], [], items), null);
  });
  it("moves the party even when the item is not found, and leaves a right row alone", () => {
    const fix = fixScheduleParty({ companyId: "abcd63", itemId: "", itemName: "NEW ITEM" }, [am, pa], ["abcd64"], items);
    assert.equal(fix?.company.id, "abcd64");
    assert.equal(fix?.item, undefined);
    assert.equal(fixScheduleParty({ companyId: "abcd64", itemId: "n2", itemName: "PML-ZP-RG-LQ-650ML-MB+DUAL ADD" }, [am, pa], ["abcd64"], items), null);
    assert.equal(fixScheduleParty({ companyId: "c1", itemId: "", itemName: "X" }, [{ id: "c1", name: "ONE" }], [], items), null);
  });
  it("for a single party, finds an unmatched item again, e.g. a liner in the Plate Item Master", () => {
    const brit = { id: "abcd40", name: "BRITANNIA INDUSTRIES LIMITED" };
    const plate = [{ id: "p1", erp: "77000104", itemName: "LIN2P GD BUTTER 200+25.5G(225.5G) 20P RC_2011740", companyId: "abcd40", source: "PLATE" }];
    const fix = fixScheduleParty({ companyId: "abcd40", itemId: "", itemName: "LIN2P GD BUTTER 200+25.5G(225.5G) 20P RC" }, [brit], [], plate);
    assert.equal(fix?.item?.id, "p1");
    assert.equal(fix?.item?.source, "PLATE");
    // ROE is not the NE liner: no match.
    assert.equal(fixScheduleParty({ companyId: "abcd40", itemId: "", itemName: "Liner 3 ply MG 277g+21.6=298.6g ROE" }, [brit], [], [{ id: "p2", erp: "77000066", itemName: "Liner 3 ply MG 277g +21.6g 298.6g NE 2011214", companyId: "abcd40", source: "PLATE" }]), null);
  });
});
