// src/modules/kyc/kyc.routes.js
// POST /api/v1/kyc: el prestador envía la foto de su INE o carta de antecedentes
// como multipart/form-data (campo "archivo" o "file", y "tipo"/"kind").
// El archivo va a Cloudinary como privado (type authenticated), igual que /providers/me/documents.
const { Router } = require("express");
const { randomUUID } = require("node:crypto");
const { z } = require("zod");
const { requireUser, requireRole } = require("../../middleware/auth");
const { strictLimiter } = require("../../middleware/rateLimit");
const { AppError } = require("../../middleware/error");
const { db } = require("../../lib/db");
const { cloudinary, requireCloudinary } = require("../../lib/cloudinary");
const { DOC_KINDS, EDITABLE_STATUSES } = require("../../config/constants");

const TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
// Vercel limita el cuerpo de la petición a 4.5 MB
const MAX_BYTES = 4 * 1024 * 1024;
// Alias en español para los tipos del formulario de la PWA
const KIND_ALIASES = { ine: "id_front", ine_reverso: "id_back", antecedentes: "criminal_record" };
const kindSchema = z.enum(DOC_KINDS);

// multipart/form-data con el parser nativo de Node (Request.formData), sin dependencias
async function parseUpload(req) {
  if (!/^multipart\/form-data/i.test(req.get("content-type") ?? ""))
    throw new AppError(415, "Envía el archivo como multipart/form-data.");
  if (Number(req.get("content-length") ?? 0) > MAX_BYTES + 64 * 1024)
    throw new AppError(413, "El archivo supera 4 MB.");
  let form;
  try {
    form = await new Request("http://local/", {
      method: "POST",
      headers: { "content-type": req.get("content-type") },
      body: req,
      duplex: "half",
    }).formData();
  } catch {
    throw new AppError(400, "Formulario inválido.");
  }
  const file = form.get("archivo") ?? form.get("file");
  if (!file || typeof file === "string")
    throw new AppError(400, "Adjunta la imagen en el campo 'archivo'.");
  if (!TYPES.includes(file.type)) throw new AppError(400, "Usa una imagen JPG, PNG, WEBP o un PDF.");
  if (file.size > MAX_BYTES) throw new AppError(413, "El archivo supera 4 MB.");
  return { file, kind: String(form.get("tipo") ?? form.get("kind") ?? "ine") };
}

function uploadToCloudinary(buffer, publicId) {
  return new Promise((resolve, reject) =>
    cloudinary.uploader
      .upload_stream({ public_id: publicId, type: "authenticated", resource_type: "image", overwrite: false }, (err, r) =>
        err ? reject(new AppError(502, "No se pudo guardar el archivo. Intenta de nuevo.")) : resolve(r),
      )
      .end(buffer),
  );
}

const kycRouter = Router();
kycRouter.post("/", requireUser, requireRole("prestador"), strictLimiter, async (req, res) => {
  requireCloudinary();
  const { file, kind: rawKind } = await parseUpload(req);
  const kind = kindSchema.parse(KIND_ALIASES[rawKind] ?? rawKind);

  const provider = req.dbUser.provider;
  if (!provider) throw new AppError(404, "Perfil de prestador no encontrado");
  if (!EDITABLE_STATUSES.includes(provider.status))
    throw new AppError(409, "La solicitud no se puede editar ahora");

  const asset = await uploadToCloudinary(
    Buffer.from(await file.arrayBuffer()),
    `oficiocita/prestadores/${req.userId}/${kind}_${randomUUID()}`,
  );
  const doc = await db.$transaction(
    async (tx) => {
      const locked = await tx.providerProfile.updateMany({
        where: { id: provider.id, status: { in: EDITABLE_STATUSES } },
        data: { status: provider.status },
      });
      if (!locked.count) throw new AppError(409, "La solicitud ya no admite documentos");
      return tx.providerDocument.create({
        data: { providerId: provider.id, kind, publicId: asset.public_id, format: asset.format },
        select: { id: true, kind: true, status: true, createdAt: true },
      });
    },
    { isolationLevel: "Serializable" },
  );
  res.status(201).json(doc);
});

module.exports = { kycRouter };
