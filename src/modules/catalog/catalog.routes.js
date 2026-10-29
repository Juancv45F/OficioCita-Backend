// src/modules/catalog/catalog.routes.js
// Catálogo de prestadores verificados. Lo puede consultar cualquier usuario
// con sesión, incluidos prestadores cuya solicitud sigue en revisión.
const { Router } = require("express");
const { requireUser } = require("../../middleware/auth");
const { AppError } = require("../../middleware/error");
const { db } = require("../../lib/db");

const catalogRouter = Router();
catalogRouter.use(requireUser);

// Solo datos públicos: nunca documentos, domicilio, teléfono ni identificación.
const publicSelect = {
  id: true,
  trades: true,
  yearsExperience: true,
  bio: true,
  coverage: true,
  rates: true,
  availability: true,
  verifiedAt: true,
  user: { select: { firstName: true, lastName: true, avatarUrl: true } },
};
const toPublic = ({ user, coverage, ...p }) => ({
  ...p,
  name: [user.firstName, user.lastName?.[0] && `${user.lastName[0]}.`]
    .filter(Boolean)
    .join(" "),
  avatarUrl: user.avatarUrl,
  city: coverage?.city ?? null,
  radiusKm: coverage?.radiusKm ?? null,
});
const visible = (req) => ({
  status: "verificado",
  user: { deletedAt: null },
  // Un prestador no se ve a sí mismo en el catálogo
  NOT: { userId: req.dbUser.id },
});

catalogRouter.get("/providers", async (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 60) : "";
  const providers = await db.providerProfile.findMany({
    where: visible(req),
    select: publicSelect,
    orderBy: { verifiedAt: "desc" },
    take: 100,
  });
  const needle = q.toLocaleLowerCase("es");
  const matches = (p) =>
    !needle ||
    p.trades.some((t) => t.toLocaleLowerCase("es").includes(needle)) ||
    (p.coverage?.city ?? "").toLocaleLowerCase("es").includes(needle);
  res.json(providers.filter(matches).map(toPublic));
});

catalogRouter.get("/providers/:id", async (req, res) => {
  const provider = await db.providerProfile.findFirst({
    where: { id: req.params.id, ...visible(req) },
    select: publicSelect,
  });
  if (!provider) throw new AppError(404, "Prestador no disponible");
  res.json(toPublic(provider));
});

module.exports = { catalogRouter };
