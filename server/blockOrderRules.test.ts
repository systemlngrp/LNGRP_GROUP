import { test } from "node:test";
import assert from "node:assert/strict";
import { canMove, isLate, nextBlockOrderNo, vendorView } from "./blockOrderRules";

test("order numbers run per financial year", () => {
  assert.equal(nextBlockOrderNo([], "2027-01-02"), "BO/26-27/0001");
  assert.equal(nextBlockOrderNo(["BO/26-27/0007", "BO/25-26/0099"], "2027-01-02"), "BO/26-27/0008");
  assert.equal(nextBlockOrderNo(["BO/26-27/0007"], "2027-04-01"), "BO/27-28/0001");
});
test("stage rules: no skipping, right party", () => {
  assert.equal(canMove("Order Placed", "Accepted", "vendor"), true);
  assert.equal(canMove("Order Placed", "Dispatched", "vendor"), false); // must accept first
  assert.equal(canMove("Accepted", "Dispatched", "erp"), false); // only the supplier dispatches
  assert.equal(canMove("Dispatched", "Received", "vendor"), false); // only stores receive
  assert.equal(canMove("Received", "Closed", "erp"), true);
});
test("late flag after the allowed days, only before dispatch", () => {
  const now = new Date("2027-01-10T12:00:00Z");
  assert.equal(isLate({ stage: "Order Placed", placedAt: "2027-01-05T10:00:00Z" }, 3, now), true);
  assert.equal(isLate({ stage: "Order Placed", placedAt: "2027-01-09T10:00:00Z" }, 3, now), false);
  assert.equal(isLate({ stage: "Dispatched", placedAt: "2027-01-01T10:00:00Z" }, 3, now), false);
});
test("vendor never sees price or internal fields", () => {
  const v = vendorView({ id: "1", orderNo: "BO/26-27/0001", rate: 500, supplierId: "s1", createdBy: "x", quantity: 2 });
  assert.equal("rate" in v, false); assert.equal("supplierId" in v, false); assert.equal(v.quantity, 2);
});

import { blockMaterialName, nextOtherMaterialErp } from "./blockOrderRules";
test("block material name", () => { assert.equal(blockMaterialName(" CBB 5Ply Brownie "), "CBB 5Ply Brownie (PRINTING BLOCK)"); });
test("next Other material ERP = highest 6-series + 1, unique", () => {
  assert.equal(nextOtherMaterialErp(["60000149", "60000150", "77000178", "99970404"]), "60000151");
  assert.equal(nextOtherMaterialErp(["60000150"], ["60000151"]), "60000152");
  assert.equal(nextOtherMaterialErp([]), "60000001");
});
