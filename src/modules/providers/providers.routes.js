// src/modules/providers/providers.routes.js
const { Router } = require("express");
const { createHmac } = require("node:crypto");
const { clerkClient } = require("@clerk/express");
const { requireUser, requireRole } = require("../../middleware/auth");
const { validate } = require("../../middleware/validate");
const { strictLimiter } = require("../../middleware/rateLimit");
const { AppError } = require("../../middleware/error");
const { db } = require("../../lib/db");
const { env } = require("../../config/env");
const { EDITABLE_STATUSES, REQUIRED_DOCS } = require("../../config/constants");
const { enqueueMirror, enqueueMail } = require("../../lib/outbox");
const { verifyAsset } = require("../../lib/cloudinary");
const {
  providerDraft,
  providerSubmit,
  documentBody,
} = require("./providers.schema");

const providersRouter = Router();
providersRouter.use(requireUser, requireRole("prestador"));

// HMAC con secreto: nadie puede reconstruir números de documento desde la BD
const hashId = (v) =>
  createHmac("sha256", env.ID_HASH_SECRET)
    .update(v.replace(/\s+/g, "").toUpperCase())
    .digest("hex");

async function myProvider(clerkId) {
  const user = await db.user.findUnique({
    where: { clerkId },
    select: { id: true, email: true, firstName: true },
  });
  if (!user) throw new AppError(404, "Usuario no sincronizado");
  const provider = await db.providerProfile.findUnique({
    where: { userId: user.id },
  });
  if (!provider) throw new AppError(404, "Perfil de prestador no encontrado");
  return { user, provider };
}

providersRouter.get("/me", async (req, res) => {
  const { provider } = await myProvider(req.userId);
  const full = await db.providerProfile.findUnique({
    where: { id: provider.id },
    include: {
      documents: { select: { id: true, kind: true, status: true, note: true } },
      references: true,
    },
  });
  const { idNumberHash, ...safe } = full; // nunca devuelvas el hash
  res.json(safe);
});

providersRouter.put("/me/draft", validate(providerDraft), async (req, res) => {
  const { provider } = await myProvider(req.userId);
  if (!EDITABLE_STATUSES.includes(provider.status)) {
    throw new AppError(409, "La solicitud no se puede editar ahora");
  }

  const { idNumber, references, consent, ...rest } = req.body;
  const saveDraft = () =>
    db.$transaction(async (tx) => {
      const changed = await tx.providerProfile.updateMany({
        where: { id: provider.id, status: { in: EDITABLE_STATUSES } },
        // status explícito: con data vacía (p. ej. solo references) Prisma
        // no ejecuta el UPDATE y devuelve count 0, lo que daba un falso 409.
        data: {
          status: provider.status,
          ...rest,
          ...(idNumber && {
            idNumberHash: hashId(idNumber),
            idNumberLast4: idNumber.slice(-4),
          }),
        },
      });
      if (!changed.count)
        throw new AppError(409, "La solicitud ya no se puede editar");
      if (references !== undefined) {
        await tx.providerReference.deleteMany({
          where: { providerId: provider.id },
        });
        if (references.length > 0) {
          await tx.providerReference.createMany({
            data: references.map((r) => ({ ...r, providerId: provider.id })),
          });
        }
      }
    });

  // Prisma reports serialization/deadlock conflicts as P2034. Draft updates
  // replace the same fields and references transactionally, so retry briefly.
  for (let attempt = 0; ; attempt += 1) {
    try {
      await saveDraft();
      break;
    } catch (error) {
      if (error.code !== "P2034" || attempt >= 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)));
    }
  }
  res.json({ ok: true });
});

providersRouter.post(
  "/me/documents",
  strictLimiter,
  validate(documentBody),
  async (req, res) => {
    const { provider } = await myProvider(req.userId);
    if (!EDITABLE_STATUSES.includes(provider.status)) {
      throw new AppError(409, "La solicitud no se puede editar ahora");
    }

    // El archivo debe estar dentro de la carpeta de ESTE usuario
    const prefix = `oficiocita/prestadores/${req.userId}/${req.body.kind}_`;
    if (!req.body.publicId.startsWith(prefix))
      throw new AppError(400, "Archivo inválido");

    const asset = await verifyAsset(
      req.body.publicId,
      "authenticated",
      req.body.kind !== "portfolio",
    );
    const doc = await db.$transaction(
      async (tx) => {
        const locked = await tx.providerProfile.updateMany({
          where: { id: provider.id, status: { in: EDITABLE_STATUSES } },
          data: { status: provider.status },
        });
        if (!locked.count)
          throw new AppError(409, "La solicitud ya no admite documentos");
        return tx.providerDocument.create({
          data: {
            providerId: provider.id,
            kind: req.body.kind,
            publicId: req.body.publicId,
            format: asset.format,
            expiresAt: req.body.expiresAt,
          },
        });
      },
      { isolationLevel: "Serializable" },
    );
    res.status(201).json({ id: doc.id });
  },
);

providersRouter.post(
  "/me/submit",
  strictLimiter,
  validate(providerSubmit),
  async (req, res) => {
    const { user, provider } = await myProvider(req.userId);
    if (!EDITABLE_STATUSES.includes(provider.status)) {
      throw new AppError(409, "La solicitud ya fue enviada");
    }

    if (!env.TERMS_URL || !env.PRIVACY_URL)
      throw new AppError(
        503,
        "El envío se habilitará cuando estén publicados los términos y el aviso de privacidad.",
      );

    // 1) Teléfono verificado en Clerk
    const clerkUser = await clerkClient.users.getUser(req.userId);
    const verifiedPhone = clerkUser.phoneNumbers.find(
      (p) => p.verification?.status === "verified",
    );
    if (!verifiedPhone) throw new AppError(400, "Debes verificar tu teléfono");

    // 2) Documentos obligatorios y portafolio
    const docs = await db.providerDocument.findMany({
      where: { providerId: provider.id },
    });
    const missing = REQUIRED_DOCS.filter(
      (k) =>
        !docs.some(
          (d) =>
            d.kind === k &&
            d.status !== "rechazado" &&
            (!d.expiresAt || d.expiresAt > new Date()),
        ),
    );
    if (missing.length)
      throw new AppError(400, `Faltan documentos: ${missing.join(", ")}`);
    if (
      docs.filter(
        (d) =>
          d.kind === "portfolio" &&
          d.status !== "rechazado" &&
          (!d.expiresAt || d.expiresAt > new Date()),
      ).length < 3
    ) {
      throw new AppError(400, "Sube al menos 3 fotos de trabajos");
    }

    // 3) Documento de identidad no duplicado en otra cuenta
    const idHash = hashId(req.body.idNumber);
    const dup = await db.providerProfile.findFirst({
      where: { idNumberHash: idHash, NOT: { id: provider.id } },
    });
    if (dup)
      throw new AppError(
        409,
        "Este documento ya está registrado. Contacta a soporte.",
      );

    // 4) Datos finales + consentimientos (con fecha e IP)
    const { idNumber, references, consent, ...rest } = req.body;
    await db.$transaction(
      async (tx) => {
        const changed = await tx.providerProfile.updateMany({
          where: { id: provider.id, status: { in: EDITABLE_STATUSES } },
          data: {
            ...rest,
            idNumberHash: idHash,
            idNumberLast4: idNumber.slice(-4),
            phone: verifiedPhone.phoneNumber,
            phoneVerifiedAt: new Date(),
            status: "en_revision",
            statusReason: null,
            submittedAt: new Date(),
          },
        });
        if (!changed.count)
          throw new AppError(409, "La solicitud ya fue enviada");
        await tx.providerReference.deleteMany({
          where: { providerId: provider.id },
        });
        if (references?.length) await tx.providerReference.createMany({
          data: references.map((r) => ({ ...r, providerId: provider.id })),
        });
        await tx.consentLog.create({
          data: {
            providerId: provider.id,
            ip: req.ip ?? "",
            userAgent: (req.get("user-agent") ?? "").slice(0, 500),
            consent: {
              ...consent,
              version: env.CONSENT_VERSION,
              // Si no hay URL pública, los textos viven dentro de la app.
              termsUrl: env.TERMS_URL || "/terminos",
              privacyUrl: env.PRIVACY_URL || "/privacidad",
            },
          },
        });
        await tx.reviewLog.create({
          data: {
            providerId: provider.id,
            adminId: "system",
            action: "enviado",
          },
        });
        await enqueueMirror(tx, req.userId);
        await enqueueMail(
          tx,
          user.email,
          "Recibimos tu solicitud de OficioCita",
          "Tu solicitud está en revisión. Te avisaremos cuando haya una actualización.",
        );
      },
      { isolationLevel: "Serializable" },
    );
    res.json({ status: "en_revision" });
  },
);

module.exports = { providersRouter };
