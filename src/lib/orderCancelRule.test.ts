import test from "node:test";
import assert from "node:assert/strict";
import { orderScheduleTotals } from "./orderCancelRule";

test("from 17-11-2026 a schedule cancel frees the qty back to the order", () => {
  const t = orderScheduleTotals({ qty: 10000, orderDate: "2026-11-20" }, [{ qty: 5000, canceledQty: 1000 }]);
  assert.equal(t.yetToSchedule, 6000);
  assert.equal(t.cancelledQty, 0);
  const withOrderCancel = orderScheduleTotals({ qty: 10000, orderDate: "2026-11-20", cancelledQty: 2000 }, [{ qty: 5000, canceledQty: 1000 }]);
  assert.equal(withOrderCancel.yetToSchedule, 4000);
  assert.equal(withOrderCancel.cancelledQty, 2000);
});

test("older orders keep the old rule", () => {
  const t = orderScheduleTotals({ qty: 10000, orderDate: "2026-11-16" }, [{ qty: 5000, canceledQty: 1000 }]);
  assert.equal(t.yetToSchedule, 5000);
  assert.equal(t.cancelledQty, 1000);
});
