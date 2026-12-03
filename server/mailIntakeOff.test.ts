import assert from "node:assert/strict";
import { it } from "node:test";

delete process.env.MAIL_TASKS;
process.env.MAIL_INTAKE_SECRET = "test-secret";
const intake = await import("./mailIntake.js");

it("mail intake does nothing while the switch is off", async () => {
  const routes: Record<string, (req: any, res: any) => Promise<any>> = {};
  const app = { post: (p: string, h: any) => { routes["POST " + p] = h; }, get: (p: string, h: any) => { routes["GET " + p] = h; } };
  let poolAsked = false;
  intake.registerMailIntake(app as any, async () => { poolAsked = true; return null; });
  const res: any = { statusCode: 200, body: null };
  res.status = (code: number) => { res.statusCode = code; return res; };
  res.json = (body: any) => { res.body = body; return res; };
  await routes["POST /api/mail-intake"]({ headers: { "x-mail-intake-secret": "test-secret" }, body: { mails: [{ uniqueKey: "k" }] } }, res);
  assert.equal(res.statusCode, 503);
  assert.equal(poolAsked, false);
});
