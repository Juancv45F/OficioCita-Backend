const { getAuth } = require("@clerk/express");
const { db } = require("../lib/db");
const { syncUser } = require("../modules/me/sync.service");
const { AppError } = require("./error");
async function requireUser(req, res, next) {
  const { userId } = getAuth(req);
  if (!userId) throw new AppError(401, "Inicia sesión para continuar.");
  req.userId = userId;
  req.dbUser = await db.user.findUnique({
    where: { clerkId: userId },
    include: { provider: true },
  });
  if (!req.dbUser) req.dbUser = await syncUser(userId);
  if (req.dbUser.deletedAt) throw new AppError(403, "Cuenta desactivada.");
  res.set("Cache-Control", "no-store");
  next();
}
const requireRole =
  (...roles) =>
  (req, _res, next) => {
    if (!req.dbUser || !roles.includes(req.dbUser.role))
      throw new AppError(403, "No tienes permiso.");
    next();
  };
const requireVerifiedProvider = (req, _res, next) => {
  if (
    req.dbUser?.role !== "prestador" ||
    req.dbUser.provider?.status !== "verificado"
  )
    throw new AppError(403, "Tu perfil debe estar verificado.");
  next();
};
const requireAdminMfa = (req, _res, next) => {
  const fva = getAuth(req).sessionClaims?.fva;
  if (
    !Array.isArray(fva) ||
    typeof fva[1] !== "number" ||
    !Number.isFinite(fva[1]) ||
    fva[1] < 0 ||
    fva[1] > 15
  )
    throw new AppError(403, "Verifica tu segundo factor (máximo 15 minutos).");
  next();
};
module.exports = {
  requireUser,
  requireRole,
  requireVerifiedProvider,
  requireAdminMfa,
};
