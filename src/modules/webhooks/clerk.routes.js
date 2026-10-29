const { Router } = require("express");
const { verifyWebhook } = require("@clerk/express/webhooks");
const { env } = require("../../config/env");
const { db } = require("../../lib/db");
const { cloudinary } = require("../../lib/cloudinary");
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
  if (evt.type === "user.deleted") {
    const user = await db.user.findUnique({
      where: { clerkId: evt.data.id },
      include: { provider: { include: { documents: true } } },
    });
    const provider = user?.provider;
    const documents = provider?.documents ?? [];

    // Delete private Cloudinary files before removing their database records.
    // The Clerk webhook is retried if Cloudinary is temporarily unavailable.
    if (
      documents.length &&
      env.CLOUDINARY_CLOUD_NAME &&
      env.CLOUDINARY_API_KEY &&
      env.CLOUDINARY_API_SECRET
    ) {
      const publicIds = documents.map((document) => document.publicId);
      for (let i = 0; i < publicIds.length; i += 100) {
        await cloudinary.api.delete_resources(publicIds.slice(i, i + 100), {
          resource_type: "image",
          type: "authenticated",
          invalidate: true,
        });
      }
    }
    if (
      env.CLOUDINARY_CLOUD_NAME &&
      env.CLOUDINARY_API_KEY &&
      env.CLOUDINARY_API_SECRET
    ) {
      await cloudinary.uploader.destroy(`oficiocita/avatars/${evt.data.id}`, {
        resource_type: "image",
        type: "upload",
        invalidate: true,
      });
    }

    await db.$transaction(async (tx) => {
      // Las citas recibidas se borran en cascada con el perfil; las pedidas
      // como cliente quedan canceladas para que el prestador lo vea.
      if (user) {
        await tx.appointment.updateMany({
          where: { clientId: user.id, status: { in: ["pendiente", "confirmada"] } },
          data: { status: "cancelada", statusReason: "Cuenta eliminada" },
        });
      }
      if (provider) {
        const documentIds = documents.map((document) => document.id);
        if (documentIds.length) {
          await tx.documentAccessLog.deleteMany({
            where: { documentId: { in: documentIds } },
          });
          await tx.providerDocument.deleteMany({
            where: { id: { in: documentIds } },
          });
        }
        await tx.providerReference.deleteMany({
          where: { providerId: provider.id },
        });
        await tx.reviewLog.deleteMany({ where: { providerId: provider.id } });
        await tx.consentLog.deleteMany({ where: { providerId: provider.id } });
        await tx.providerProfile.deleteMany({ where: { id: provider.id } });
      }
      await tx.user.upsert({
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
      await tx.clerkEvent.upsert({
        where: { id },
        create: { id, type: evt.type },
        update: {},
      });
    });
    return res.json({ ok: true });
  } else if (["user.created", "user.updated"].includes(evt.type)) {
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
