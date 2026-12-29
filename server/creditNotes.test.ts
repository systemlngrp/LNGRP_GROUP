import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildNarration, foldDeductions, parsePayments } from "./aiReceipts.js";
import { linkSure, notesProblem, pendingAmount, readNotes, type CreditNote } from "./creditNotes.js";

const note = (no: string, total: number, over: Partial<CreditNote> = {}): CreditNote => ({ key: `Unit-II|CN|2026-2027|${no}`, firm: "Unit-II", no, date: "2026-12-10", reference: "", originalInvoiceNo: "", total, open: total, ...over });
const asks = (written: string, amount: number) => readNotes({ items: [{ written, amount }] });
const linked = (written: string, amount: number, notes: CreditNote[]) => linkSure(asks(written, amount), notes).items[0].no;

describe("credit notes against deductions", () => {
  it("links by our number, its last number, or the customer's note no., only at the same amount", () => {
    const notes = [note("LNCB2/CN/26-27/00025", 5000), note("LNCB2/CN/26-27/00026", 700, { reference: "DN-9081" })];
    assert.equal(linked("lncb2-cn-26-27-00025", 5000, notes), "LNCB2/CN/26-27/00025"); assert.equal(linked("CN-25", 5000, notes), "LNCB2/CN/26-27/00025"); assert.equal(linked("DN 9081", 700, notes), "LNCB2/CN/26-27/00026");
    assert.equal(linked("CN-25", 4999, notes), ""); assert.equal(linked("CN-99", 5000, notes), "");
  });
  it("never when it is used, or when two fit", () => {
    assert.equal(linked("CN-25", 5000, [note("A/25", 5000, { open: 0 })]), ""); assert.equal(linked("25", 5000, [note("A/25", 5000), note("B/25", 5000)]), "");
    const twice = linkSure(readNotes({ items: [{ written: "CN-25", amount: 5000 }, { written: "CN-25", amount: 5000 }] }), [note("CN-25", 5000)]);
    assert.deepEqual(twice.items.map((item) => Boolean(item.key)), [true, false]);
  });
  it("shows what is pending, unless none is needed", () => {
    const part = linkSure(asks("CN-25", 5000), [note("CN-25", 5000)]);
    assert.equal(pendingAmount({ deductions: 5200, creditNotes: part }), 200); assert.equal(pendingAmount({ deductions: 5200, creditNotes: { ...part, none: true } }), 0); assert.equal(pendingAmount({ deductions: 10 }), 10);
  });
  it("refuses more than the deduction or than is left on the credit note", () => {
    const line = (deductions: number, amount: number) => ({ deductions, creditNotes: readNotes({ items: [{ key: "Unit-II|CN|2026-2027|CN-25", no: "CN-25", amount }] }) });
    assert.equal(notesProblem([line(5000, 5000)], [note("CN-25", 5000)]), ""); assert.match(notesProblem([line(100, 5000)], [note("CN-25", 5000)]), /more than the deduction/);
    assert.match(notesProblem([line(5000, 5000), line(5000, 5000)], [note("CN-25", 5000)]), /already used/); assert.match(notesProblem([line(5000, 5000)], []), /not found/);
  });
  it("reads the note from the advice, keeps it through folding, and puts it in the narration", () => {
    const [payment] = parsePayments(JSON.stringify({ payments: [{ net: 95000, lines: [{ invoiceNo: "101", amount: 100000, net: 100000 }, { invoiceNo: "101", amount: -5000, net: -5000, deductionReason: "Rejection", creditNotes: [{ no: "CN-25", amount: 5000 }] }] }] }));
    assert.equal(payment.lines.length, 1); assert.deepEqual(readNotes(payment.lines[0].creditNotes).items.map((item) => [item.written, item.amount]), [["CN-25", 5000]]);
    const line = { ...payment.lines[0], tallyInvNo: "101" };
    assert.match(buildNarration({ companyName: "ABC" }, [line]), /less ₹5,000 \(Rejection, CN-25\)/);
    assert.match(buildNarration({ companyName: "ABC" }, [{ ...line, creditNotes: linkSure(readNotes(line.creditNotes), [note("LNCB2/CN/26-27/00025", 5000)]) }]), /less Credit Note LNCB2\/CN\/26-27\/00025 ₹5,000/);
    assert.equal(foldDeductions([{ invoiceNo: "1", amount: 10, tds: 0, deductions: 0, net: 10 }]).length, 1);
  });
});
