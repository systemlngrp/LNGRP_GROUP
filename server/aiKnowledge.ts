// AI Knowledge Base (owner, 9-Dec-2026): notes written by Admin (or users given the menu)
// that the AI must follow when it reads order, schedule and revised-PO mails, e.g.
// "Delivery at Pacharia = EMAMI LIMITED-(PACHARIA)". A note may be for one party or all.
import crypto from "node:crypto";
import type express from "express";

type Db = { query: (sql: string, params?: any[]) => Promise<any> };
type User = { id?: string; name?: string | null; email?: string | null; role?: string | null; status?: string | null; menuAccess?: string[] | null };
type RouteDeps = { getPool: () => Promise<any>; getRequestUser: (req: express.Request) => Promise<User | null> };

export const AI_KNOWLEDGE_MENU = "/tasks/ai-knowledge";
/** Most text of notes put into one AI prompt. */
const PROMPT_LIMIT = 6000;

export type KnowledgeNote = { id: string; companyId: string; partyName: string; topic: string; note: string; active: string; addedBy: string; addedAt: string; updatedBy: string; updatedAt: string };

export function canUseAiKnowledge(user: User | null | undefined) {
  if (!user) return false;
  if (user.role === "Admin") return true;
  if (String(user.status || "Active") !== "Active") return false;
  const list = user.menuAccess || [];
  return list.includes("*") || list.includes(AI_KNOWLEDGE_MENU);
}

let ready = false;
export async function ensureAiKnowledgeTable(db: Db) {
  if (ready) return;
  await db.query("CREATE TABLE IF NOT EXISTS `ai_knowledge_notes` (id VARCHAR(64) NOT NULL PRIMARY KEY, companyId VARCHAR(64) NULL, partyName VARCHAR(255) NULL, topic VARCHAR(255) NULL, note TEXT NOT NULL, active VARCHAR(5) NOT NULL DEFAULT 'Yes', addedBy VARCHAR(255) NULL, addedAt VARCHAR(40) NULL, updatedBy VARCHAR(255) NULL, updatedAt VARCHAR(40) NULL)");
  ready = true;
}

/** Active notes for these parties plus the notes for all parties. With no parties given, every active note. */
export async function loadKnowledge(db: Db, companyIds?: string[]): Promise<KnowledgeNote[]> {
  try {
    await ensureAiKnowledgeTable(db);
    const [rows] = await db.query("SELECT * FROM `ai_knowledge_notes` WHERE `active` = 'Yes' ORDER BY `addedAt`");
    const ids = new Set((companyIds || []).filter(Boolean));
    return (rows as any[]).map(toNote).filter((note) => note.note && (!companyIds || !note.companyId || ids.has(note.companyId)));
  } catch (error) {
    console.warn("[ai-knowledge] notes not loaded", (error as Error).message);
    return [];
  }
}

const toNote = (row: any): KnowledgeNote => ({
  id: String(row.id), companyId: String(row.companyId || ""), partyName: String(row.partyName || ""), topic: String(row.topic || ""), note: String(row.note || ""),
  active: String(row.active || "Yes"), addedBy: String(row.addedBy || ""), addedAt: String(row.addedAt || ""), updatedBy: String(row.updatedBy || ""), updatedAt: String(row.updatedAt || ""),
});

/** The notes as prompt text, or "" when there are none. Notes come from our own staff, so the AI is told to follow them. */
export function knowledgePrompt(notes: KnowledgeNote[]): string {
  if (!notes.length) return "";
  let text = "";
  for (const note of notes) {
    const line = `- ${note.partyName ? `[${note.partyName}] ` : "[All parties] "}${note.topic ? `${note.topic}: ` : ""}${note.note.replace(/\s+/g, " ").trim()}\n`;
    if (text.length + line.length > PROMPT_LIMIT) break;
    text += line;
  }
  return `\nOUR STAFF'S NOTES (written by Laxmi Narayan Group's own staff in the AI Knowledge Base; follow them whenever they apply to this mail, they override your own guess):\n${text}`;
}

export function registerAiKnowledge(app: express.Express, deps: RouteDeps) {
  const guard = async (req: express.Request, res: express.Response) => {
    const user = await deps.getRequestUser(req).catch(() => null);
    if (!user) { res.status(401).json({ error: "Unauthorized" }); return null; }
    if (!canUseAiKnowledge(user)) { res.status(403).json({ error: "You do not have access to the AI Knowledge Base." }); return null; }
    const db = await deps.getPool().catch(() => null);
    if (!db) { res.status(503).json({ error: "DB connection not available" }); return null; }
    await ensureAiKnowledgeTable(db);
    return { user, db: db as Db };
  };
  const who = (user: User) => String(user.name || user.email || "User").slice(0, 255);
  const readBody = async (db: Db, body: any) => {
    const note = String(body?.note || "").trim().slice(0, 4000);
    if (!note) return { error: "Write the note." };
    const companyId = String(body?.companyId || "").trim();
    let partyName = "";
    if (companyId) {
      const [rows] = await db.query("SELECT `name` FROM `companies` WHERE `id` = ? LIMIT 1", [companyId]);
      partyName = String((rows as any[])[0]?.name || "");
      if (!partyName) return { error: "Party not found in Companies Master." };
    }
    return { companyId: companyId || null, partyName: partyName || null, topic: String(body?.topic || "").trim().slice(0, 255) || null, note, active: String(body?.active || "Yes") === "No" ? "No" : "Yes" };
  };

  app.get("/api/ai-knowledge", async (req, res) => {
    const ctx = await guard(req, res);
    if (!ctx) return;
    try {
      const [rows] = await ctx.db.query("SELECT * FROM `ai_knowledge_notes` ORDER BY `addedAt` DESC");
      return res.json((rows as any[]).map(toNote));
    } catch (error) {
      console.error("[ai-knowledge] list failed", (error as Error).message);
      return res.status(500).json({ error: "Unable to load the notes." });
    }
  });

  app.post("/api/ai-knowledge", async (req, res) => {
    const ctx = await guard(req, res);
    if (!ctx) return;
    try {
      const data = await readBody(ctx.db, req.body);
      if ("error" in data) return res.status(400).json(data);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      await ctx.db.query("INSERT INTO `ai_knowledge_notes` (id, companyId, partyName, topic, note, active, addedBy, addedAt, updatedBy, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [id, data.companyId, data.partyName, data.topic, data.note, data.active, who(ctx.user), now, who(ctx.user), now]);
      return res.json({ ok: true, id });
    } catch (error) {
      console.error("[ai-knowledge] save failed", (error as Error).message);
      return res.status(500).json({ error: "Unable to save the note." });
    }
  });

  app.put("/api/ai-knowledge/:id", async (req, res) => {
    const ctx = await guard(req, res);
    if (!ctx) return;
    try {
      const data = await readBody(ctx.db, req.body);
      if ("error" in data) return res.status(400).json(data);
      const [result] = await ctx.db.query("UPDATE `ai_knowledge_notes` SET companyId = ?, partyName = ?, topic = ?, note = ?, active = ?, updatedBy = ?, updatedAt = ? WHERE id = ?", [data.companyId, data.partyName, data.topic, data.note, data.active, who(ctx.user), new Date().toISOString(), String(req.params.id)]);
      if (!(result as any)?.affectedRows) return res.status(404).json({ error: "Note not found." });
      return res.json({ ok: true });
    } catch (error) {
      console.error("[ai-knowledge] update failed", (error as Error).message);
      return res.status(500).json({ error: "Unable to update the note." });
    }
  });

  app.delete("/api/ai-knowledge/:id", async (req, res) => {
    const ctx = await guard(req, res);
    if (!ctx) return;
    try {
      await ctx.db.query("DELETE FROM `ai_knowledge_notes` WHERE id = ?", [String(req.params.id)]);
      return res.json({ ok: true });
    } catch (error) {
      console.error("[ai-knowledge] delete failed", (error as Error).message);
      return res.status(500).json({ error: "Unable to delete the note." });
    }
  });
}
