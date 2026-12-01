// src/modules/uploads/uploads.routes.js
const { Router } = require("express");
const { randomUUID } = require("node:crypto");
const { z } = require("zod");
const { requireUser, requireRole } = require("../../middleware/auth");
const { validate } = require("../../middleware/validate");
const { strictLimiter } = require("../../middleware/rateLimit");
const { cloudinary, requireCloudinary } = require("../../lib/cloudinary");
const { env } = require("../../config/env");
const { DOC_KINDS } = require("../../config/constants");

const uploadsRouter = Router();
uploadsRouter.use(requireUser, strictLimiter);

function signed(params) {
  requireCloudinary();
  const signature = cloudinary.utils.api_sign_request(
    params,
    env.CLOUDINARY_API_SECRET,
  );
  return {
    cloudName: env.CLOUDINARY_CLOUD_NAME,
    publicId: params.public_id,
    // La app debe enviar EXACTAMENTE estos campos (más el archivo)
    fields: { ...params, signature, api_key: env.CLOUDINARY_API_KEY },
  };
}

uploadsRouter.post("/avatar", (req, res) => {
  res.json(
    signed({
      public_id: `oficiocita/avatars/${req.userId}`, // un solo avatar por usuario
      type: "upload",
      allowed_formats: "jpg,jpeg,png,webp",
      overwrite: true,
      invalidate: true,
      timestamp: Math.round(Date.now() / 1000),
    }),
  );
});

uploadsRouter.post(
  "/provider-doc",
  requireRole("prestador"),
  validate(z.object({ kind: z.enum(DOC_KINDS) })),
  (req, res) => {
    res.json(
      signed({
        public_id: `oficiocita/prestadores/${req.userId}/${req.body.kind}_${randomUUID()}`,
        allowed_formats: "jpg,jpeg,png,webp,pdf",
        overwrite: false,
        type: "authenticated", // privado, nunca público
        timestamp: Math.round(Date.now() / 1000),
      }),
    );
  },
);

module.exports = { uploadsRouter };
