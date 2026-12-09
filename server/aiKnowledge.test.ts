import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canUseAiKnowledge, knowledgePrompt, type KnowledgeNote } from "./aiKnowledge.js";
import { buildExtractionPrompt, buildMatchPrompt } from "./aiOrders.js";

const note = (over: Partial<KnowledgeNote>): KnowledgeNote => ({ id: "n", companyId: "", partyName: "", topic: "", note: "", active: "Yes", addedBy: "PKJ", addedAt: "", updatedBy: "", updatedAt: "", ...over });

describe("AI Knowledge Base", () => {
  it("is open to Admin and to users given the menu only", () => {
    assert.equal(canUseAiKnowledge({ role: "Admin" }), true);
    assert.equal(canUseAiKnowledge({ role: "User", status: "Active", menuAccess: ["/tasks/ai-knowledge"] }), true);
    assert.equal(canUseAiKnowledge({ role: "User", status: "Active", menuAccess: ["/tasks/my"] }), false);
    assert.equal(canUseAiKnowledge({ role: "User", status: "Inactive", menuAccess: ["/tasks/ai-knowledge"] }), false);
  });
  it("puts the notes, tagged by party, into the AI prompts", () => {
    const text = knowledgePrompt([note({ partyName: "EMAMI LIMITED", note: "Delivery at Pacharia = EMAMI LIMITED-(PACHARIA)" }), note({ note: "Ignore samples" })]);
    assert.match(text, /\[EMAMI LIMITED\] Delivery at Pacharia/);
    assert.match(text, /\[All parties\] Ignore samples/);
    assert.equal(knowledgePrompt([]), "");
    assert.match(buildExtractionPrompt({ sender: "a", subject: "b", bodyText: "c", receivedAt: "" }, [], "new_order", text), /OUR STAFF'S NOTES[\s\S]*Pacharia[\s\S]*MAIL START/);
    assert.match(buildMatchPrompt([], [], text), /Ignore samples/);
  });
});
