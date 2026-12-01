// src/modules/notifications/notifications.routes.js
const { Router } = require("express");
const { z } = require("zod");
const { requireUser } = require("../../middleware/auth");
const { validate } = require("../../middleware/validate");
const { AppError } = require("../../middleware/error");
const { db } = require("../../lib/db");
const { env } = require("../../config/env");
const { notifyUser } = require("../../lib/push");

// Forma exacta de PushSubscription.toJSON() del navegador
const subscriptionBody = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(1000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});

const notificationsRouter = Router();

notificationsRouter.get("/vapid", (_req, res) => {
  if (!env.VAPID_PUBLIC_KEY) throw new AppError(503, "Las notificaciones no están configuradas.");
  res.json({ publicKey: env.VAPID_PUBLIC_KEY });
});

notificationsRouter.post("/suscripcion", requireUser, validate(subscriptionBody), async (req, res) => {
  const { endpoint, keys } = req.body;
  // El endpoint es único por navegador: si cambia de cuenta, pasa al usuario actual
  const data = { userId: req.dbUser.id, p256dh: keys.p256dh, auth: keys.auth };
  await db.pushSubscription.upsert({ where: { endpoint }, create: { endpoint, ...data }, update: data });
  res.status(201).json({ ok: true });
});

notificationsRouter.delete("/suscripcion", requireUser, validate(subscriptionBody.pick({ endpoint: true })), async (req, res) => {
  await db.pushSubscription.deleteMany({ where: { endpoint: req.body.endpoint, userId: req.dbUser.id } });
  res.status(204).end();
});

// Prueba manual: envía un aviso a los navegadores del propio usuario
notificationsRouter.post("/prueba", requireUser, async (req, res) => {
  const sent = await notifyUser(req.dbUser.id, { title: "OficioCita", body: "Las notificaciones funcionan.", url: "/" });
  res.json({ sent });
});

module.exports = { notificationsRouter };
