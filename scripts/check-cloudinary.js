// Loads the backend configuration without printing credential values.
const { env } = require("../src/config/env");
const { cloudinary, verifyAsset } = require("../src/lib/cloudinary");
const { randomUUID } = require("node:crypto");

async function main() {
  const configured = Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);
  const legalUrlsConfigured = Boolean(env.TERMS_URL && env.PRIVACY_URL);
  if (!configured) {
    console.log(JSON.stringify({ cloudinaryConfigured: false, legalUrlsConfigured }));
    return;
  }
  try {
    await cloudinary.api.ping();
    console.log(JSON.stringify({ cloudinaryConfigured: true, connectionVerified: true, legalUrlsConfigured }));
    if (process.argv.includes("--upload-test")) {
      const publicId = `oficiocita/connection-checks/${randomUUID()}`;
      try {
        // Synthetic one-pixel PNG: no user data is used in this check.
        const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
        await cloudinary.uploader.upload(png, { public_id: publicId, type: "authenticated", overwrite: false, resource_type: "image" });
        await verifyAsset(publicId, "authenticated", false);
        console.log(JSON.stringify({ privateUploadVerified: true }));
      } finally {
        const deleted = await cloudinary.uploader.destroy(publicId, { type: "authenticated", resource_type: "image", invalidate: true });
        if (!["ok", "not found"].includes(deleted.result)) throw new Error("Test cleanup failed");
        console.log(JSON.stringify({ testAssetRemoved: true }));
      }
    }
  } catch {
    console.log(JSON.stringify({ cloudinaryConfigured: true, checkPassed: false, legalUrlsConfigured }));
    process.exitCode = 1;
  }
}
main().catch(() => { console.error("No se pudo comprobar la configuración."); process.exitCode = 1; });
