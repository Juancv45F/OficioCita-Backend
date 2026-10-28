const { v2: cloudinary } = require("cloudinary");
const { env } = require("../config/env");
const { AppError } = require("../middleware/error");
cloudinary.config({
  cloud_name: env.CLOUDINARY_CLOUD_NAME,
  api_key: env.CLOUDINARY_API_KEY,
  api_secret: env.CLOUDINARY_API_SECRET,
  secure: true,
});
function requireCloudinary() {
  if (
    !env.CLOUDINARY_CLOUD_NAME ||
    !env.CLOUDINARY_API_KEY ||
    !env.CLOUDINARY_API_SECRET
  )
    throw new AppError(
      503,
      "La carga de archivos todavía no está configurada.",
    );
}
async function verifyAsset(publicId, type, allowPdf = true) {
  requireCloudinary();
  let asset;
  try {
    asset = await cloudinary.api.resource(publicId, {
      resource_type: "image",
      type,
    });
  } catch {
    throw new AppError(400, "No se pudo verificar el archivo subido.");
  }
  const formats = allowPdf
    ? ["jpg", "jpeg", "png", "webp", "pdf"]
    : ["jpg", "jpeg", "png", "webp"];
  if (
    asset.type !== type ||
    !formats.includes(asset.format) ||
    asset.bytes > 10 * 1024 * 1024
  )
    throw new AppError(
      400,
      "Archivo inválido. Usa una imagen o PDF de hasta 10 MB.",
    );
  return asset;
}
module.exports = { cloudinary, requireCloudinary, verifyAsset };
