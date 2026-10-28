// src/modules/admin/admin.routes.js
const { Router } = require("express");
const { z } = require("zod");
const {
  requireUser,
  requireRole,
  requireAdminMfa,
} = require("../../middleware/auth");
const { validate } = require("../../middleware/validate");
const { AppError } = require("../../middleware/error");
const { db } = require("../../lib/db");
const { cloudinary, requireCloudinary } = require("../../lib/cloudinary");
const { REQUIRED_DOCS } = require("../../config/constants");
const { setProviderStatus } = require("../providers/status.service");

const adminRouter = Router();
adminRouter.use(requireUser, requireRole("admin"), requireAdminMfa);

async function reviewItem(model, id, data, adminId) {
  await db.$transaction(async tx => {
    const item = await tx[model].findUnique({ where: { id } });
    if (!item) throw new AppError(404, "No existe");
    // Lock the parent so document edits and final approval cannot cross.
    const locked = await tx.providerProfile.updateMany({ where: { id: item.providerId, status: "en_revision" }, data: { status: "en_revision" } });
    if (!locked.count) throw new AppError(409, "Solo se revisan solicitudes en revisión");
    await tx[model].update({ where: { id }, data });
    await tx.reviewLog.create({ data: { providerId: item.providerId, adminId, action: model === "providerDocument" ? "documento_revisado" : "referencia_revisada", note: data.note || data.result || data.status } });
  }, { isolationLevel: "Serializable" });
}

// Cola de revisión
adminRouter.get("/providers", async (req, res) => {
  const status = z
    .enum([
      "en_revision",
      "pendiente_documentos",
      "requiere_correcciones",
      "verificado",
      "rechazado",
      "suspendido",
    ])
    .parse(req.query.status ?? "en_revision");
  const skip = z.coerce
    .number()
    .int()
    .min(0)
    .max(100000)
    .parse(req.query.offset ?? 0);
  const items = await db.providerProfile.findMany({
    where: { status },
    take: 50,
    skip,
    orderBy: { submittedAt: "asc" },
    select: {
      id: true,
      legalFirstName: true,
      legalLastName: true,
      trades: true,
      city: true,
      submittedAt: true,
      status: true,
    },
  });
  res.json(items);
});

// Detalle con URLs temporales (5 min) para ver los documentos privados
adminRouter.get("/providers/:id", async (req, res) => {
  const p = await db.providerProfile.findUnique({
    where: { id: req.params.id },
    include: {
      documents: true,
      references: true,
      reviewLogs: true,
      user: { select: { email: true } },
    },
  });
  if (!p) throw new AppError(404, "No existe");

  if (p.documents.length) requireCloudinary();
  const expires_at = Math.floor(Date.now() / 1000) + 300;
  const documents = await Promise.all(
    p.documents.map(async (d) => {
      await db.documentAccessLog.create({
        data: { documentId: d.id, adminId: req.userId },
      }); // auditoría
      return {
        id: d.id,
        kind: d.kind,
        status: d.status,
        note: d.note,
        expiresAt: d.expiresAt,
        url: cloudinary.utils.private_download_url(d.publicId, d.format, {
          resource_type: "image",
          type: "authenticated",
          expires_at,
        }),
      };
    }),
  );
  const { idNumberHash, ...safe } = p;
  res.json({ ...safe, documents });
});

adminRouter.patch(
  "/documents/:id",
  validate(
    z.object({
      status: z.enum(["aprobado", "rechazado"]),
      note: z.string().max(300).optional(),
    }),
  ),
  async (req, res) => {
    await reviewItem("providerDocument", req.params.id, req.body, req.userId);
    res.json({ ok: true });
  },
);

adminRouter.patch(
  "/references/:id",
  validate(
    z.object({ result: z.enum(["positiva", "negativa", "sin_respuesta"]) }),
  ),
  async (req, res) => {
    await reviewItem("providerReference", req.params.id, { result: req.body.result, contactedAt: new Date() }, req.userId);
    res.json({ ok: true });
  },
);

async function loadForAction(id) {
  const p = await db.providerProfile.findUnique({
    where: { id },
    include: { user: true, documents: true, references: true },
  });
  if (!p) throw new AppError(404, "No existe");
  return p;
}

adminRouter.post("/providers/:id/approve", async (req, res) => {
  const p = await loadForAction(req.params.id);
  if (p.status !== "en_revision")
    throw new AppError(409, "Solo se aprueban solicitudes en revisión");

  const docsOk = REQUIRED_DOCS.every((k) =>
    p.documents.some(
      (d) =>
        d.kind === k &&
        d.status === "aprobado" &&
        (!d.expiresAt || d.expiresAt > new Date()),
    ),
  );
  if (!docsOk)
    throw new AppError(400, "Hay documentos obligatorios sin aprobar");

  const refsOk =
    p.references.filter((r) => r.result === "positiva").length >= 2;
  if (!refsOk) throw new AppError(400, "Se requieren 2 referencias positivas");

  await setProviderStatus({
    providerId: p.id,
    clerkId: p.user.clerkId,
    email: p.user.email,
    status: "verificado",
    action: "aprobado",
    adminId: req.userId,
  });
  res.json({ ok: true });
});

adminRouter.post(
  "/providers/:id/request-changes",
  validate(z.object({ note: z.string().min(10).max(500) })),
  async (req, res) => {
    const p = await loadForAction(req.params.id);
    await setProviderStatus({
      providerId: p.id,
      clerkId: p.user.clerkId,
      email: p.user.email,
      status: "requiere_correcciones",
      action: "correcciones",
      adminId: req.userId,
      note: req.body.note,
    });
    res.json({ ok: true });
  },
);

adminRouter.post(
  "/providers/:id/reject",
  validate(z.object({ reason: z.string().min(10).max(500) })),
  async (req, res) => {
    const p = await loadForAction(req.params.id);
    await setProviderStatus({
      providerId: p.id,
      clerkId: p.user.clerkId,
      email: p.user.email,
      status: "rechazado",
      action: "rechazado",
      adminId: req.userId,
      note: req.body.reason,
    });
    res.json({ ok: true });
  },
);

adminRouter.post(
  "/providers/:id/suspend",
  validate(z.object({ reason: z.string().min(10).max(500) })),
  async (req, res) => {
    const p = await loadForAction(req.params.id);
    await setProviderStatus({
      providerId: p.id,
      clerkId: p.user.clerkId,
      email: p.user.email,
      status: "suspendido",
      action: "suspendido",
      adminId: req.userId,
      note: req.body.reason,
    });
    res.json({ ok: true });
  },
);

module.exports = { adminRouter };
