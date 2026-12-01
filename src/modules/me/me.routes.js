// src/modules/me/me.routes.js
const { Router } = require("express");
const { z } = require("zod");
const { clerkClient } = require("@clerk/express");
const { requireUser } = require("../../middleware/auth");
const { validate } = require("../../middleware/validate");
const { AppError } = require("../../middleware/error");
const { db } = require("../../lib/db");
const { cloudinary, verifyAsset } = require("../../lib/cloudinary");

const { enqueueMirror } = require("../../lib/outbox");
const meRouter = Router();
meRouter.use(requireUser);

meRouter.get("/", async (req, res) => {
  const user = await db.user.findUnique({
    where: { clerkId: req.userId },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      avatarUrl: true,
      role: true,
      legalAcceptedAt: true,
      provider: { select: { status: true, statusReason: true } },
    },
  });
  if (!user) throw new AppError(404, "Usuario aún no sincronizado"); // la app reintenta
  res.json(user);
});

// Guardar foto: el servidor construye la URL, no confía en la que mande la app
meRouter.post(
  "/avatar",
  validate(z.object({ publicId: z.string() })),
  async (req, res) => {
    const expected = `oficiocita/avatars/${req.userId}`;
    if (req.body.publicId !== expected)
      throw new AppError(400, "Imagen inválida");

    const asset = await verifyAsset(expected, "upload", false);
    const url = cloudinary.url(expected, {
      secure: true,
      version: asset.version,
    });
    await db.user.update({
      where: { clerkId: req.userId },
      data: { avatarUrl: url },
    });
    await enqueueMirror(db, req.userId);
    res.json({ avatarUrl: url });
  },
);

// Para quien entró con Google y eligió "Prestador". Solo cliente → prestador.
meRouter.post("/become-provider", async (req, res) => {
  const user = await db.user.findUnique({ where: { clerkId: req.userId } });
  if (!user) throw new AppError(404, "Usuario aún no sincronizado");
  if (user.role === "admin") throw new AppError(403, "Operación no permitida");
  if (user.role === "prestador") return res.json({ ok: true });

  await db.$transaction(
    async (tx) => {
      const changed = await tx.user.updateMany({
        where: { id: user.id, role: "cliente", deletedAt: null },
        data: { role: "prestador" },
      });
      if (!changed.count)
        throw new AppError(409, "La cuenta cambió. Intenta de nuevo.");
      await tx.providerProfile.upsert({
        where: { userId: user.id },
        create: { userId: user.id },
        update: {},
      });
      await enqueueMirror(tx, req.userId);
    },
    { isolationLevel: "Serializable" },
  );
  res.json({ ok: true });
});

module.exports = { meRouter };
