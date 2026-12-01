const { clerkClient } = require("@clerk/express");
const { db } = require("../../lib/db");
const { AppError } = require("../../middleware/error");
const { env } = require("../../config/env");
const initialRole = (value) =>
  value === "prestador" ? "prestador" : "cliente";
async function syncUser(clerkId) {
  const current = await clerkClient.users.getUser(clerkId);
  const email = current.emailAddresses.find(
    (e) => e.id === current.primaryEmailAddressId,
  );
  if (email?.verification?.status !== "verified")
    throw new AppError(403, "Verifica tu correo antes de continuar.");
  const role = initialRole(current.unsafeMetadata?.requestedRole);
  const existing = await db.user.findUnique({ where: { clerkId } });
  if (existing?.deletedAt) return existing;
  // Clerk guarda cuándo se aceptaron términos y aviso de privacidad al registrarse.
  const legal =
    current.legalAcceptedAt && !existing?.legalAcceptedAt
      ? {
          legalAcceptedAt: new Date(current.legalAcceptedAt),
          legalVersion: env.CONSENT_VERSION,
        }
      : {};
  return db.user.upsert({
    where: { clerkId },
    create: {
      clerkId,
      email: email.emailAddress.toLowerCase(),
      firstName: current.firstName,
      lastName: current.lastName,
      role,
      ...legal,
      ...(role === "prestador" && { provider: { create: {} } }),
    },
    // Profile synchronization never changes authorization or revives deleted accounts.
    update: {
      email: email.emailAddress.toLowerCase(),
      firstName: current.firstName,
      lastName: current.lastName,
      ...legal,
    },
    include: { provider: true },
  });
}
module.exports = { syncUser, initialRole };
