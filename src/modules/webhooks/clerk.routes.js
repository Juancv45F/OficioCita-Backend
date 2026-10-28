const { Router } = require("express");
const { verifyWebhook } = require("@clerk/express/webhooks");
const { env } = require("../../config/env");
const { db } = require("../../lib/db");
const { syncUser } = require("../me/sync.service");
const clerkWebhookRouter = Router();
clerkWebhookRouter.post("/", async (req, res) => {
  if (!env.CLERK_WEBHOOK_SIGNING_SECRET)
    return res.status(503).json({ error: "Webhook no configurado." });
  let evt;
  const id = req.header("svix-id");
  try {
    evt = await verifyWebhook(req, {
      signingSecret: env.CLERK_WEBHOOK_SIGNING_SECRET,
    });
  } catch {
    return res.status(400).json({ error: "Firma inválida." });
  }
  if (await db.clerkEvent.findUnique({ where: { id } }))
    return res.json({ ok: true });
  if (evt.type === "user.deleted")
    await db.user.upsert({
      where: { clerkId: evt.data.id },
      create: { clerkId: evt.data.id, deletedAt: new Date() },
      update: {
        deletedAt: new Date(),
        email: null,
        firstName: null,
        lastName: null,
        avatarUrl: null,
      },
    });
  else if (["user.created", "user.updated"].includes(evt.type)) {
    try {
      await syncUser(evt.data.id);
    } catch (e) {
      if (![403, 404].includes(e.status)) throw e;
    }
  }
  await db.clerkEvent.upsert({
    where: { id },
    create: { id, type: evt.type },
    update: {},
  });
  res.json({ ok: true });
});
module.exports = { clerkWebhookRouter };
