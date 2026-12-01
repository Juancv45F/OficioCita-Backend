// src/modules/catalog/catalog.routes.js
// Catálogo público de prestadores verificados (lo usan la PWA, la vista SSR y
// /api/v1/prestadores). Sin sesión también responde: solo expone datos públicos.
const { Router } = require("express");
const { getAuth } = require("@clerk/express");
const { AppError } = require("../../middleware/error");
const { db } = require("../../lib/db");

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
  ratingAverage: true,
  reviewCount: true,
  user: { select: { firstName: true, lastName: true, avatarUrl: true } },
};
const shortName = (user) =>
  [user.firstName, user.lastName?.[0] && `${user.lastName[0]}.`]
    .filter(Boolean)
    .join(" ");
const toPublic = ({ user, coverage, ...p }) => ({
  ...p,
  name: shortName(user),
  avatarUrl: user.avatarUrl,
  city: coverage?.city ?? null,
  radiusKm: coverage?.radiusKm ?? null,
});
const visible = { status: "verificado", user: { deletedAt: null } };

const text = (v, max = 60) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const int = (v, def, min, max) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const lower = (s) => s.toLocaleLowerCase("es");

// Acepta los nombres del frontend (trade, city/zone, minRating) y los del contrato v1 (oficio, zona, calificacion)
function parseQuery(query) {
  const minRating = Number(query.minRating ?? query.calificacion);
  return {
    q: text(query.q),
    trade: text(query.trade ?? query.oficio),
    zone: text(query.zone ?? query.city ?? query.zona),
    minRating: Number.isFinite(minRating) && minRating > 0 ? Math.min(minRating, 5) : 0,
    page: int(query.page, 1, 1, 1000),
    pageSize: int(query.pageSize, 20, 1, 100),
  };
}

// shortcut: filtra y pagina en memoria sobre 500 prestadores; pasar a SQL si el catálogo crece
async function listProviders(query) {
  const { q, trade, zone, minRating, page, pageSize } = parseQuery(query);
  const rows = await db.providerProfile.findMany({
    where: {
      ...visible,
      ...(minRating && { ratingAverage: { gte: minRating } }),
    },
    select: publicSelect,
    orderBy: [{ ratingAverage: { sort: "desc", nulls: "last" } }, { verifiedAt: "desc" }],
    take: 500,
  });
  const items = rows.map(toPublic).filter(
    (p) =>
      (!trade || p.trades.some((t) => lower(t) === lower(trade))) &&
      (!zone || lower(p.city ?? "") === lower(zone)) &&
      (!q ||
        [...p.trades, p.city ?? "", p.name].some((v) => lower(v).includes(lower(q)))),
  );
  return {
    items: items.slice((page - 1) * pageSize, page * pageSize),
    total: items.length,
    page,
    pageSize,
  };
}

async function getProvider(id) {
  const provider = await db.providerProfile.findFirst({
    where: { id, ...visible },
    select: publicSelect,
  });
  if (!provider) throw new AppError(404, "Prestador no disponible");
  return toPublic(provider);
}

async function listReviews(providerId, query, clerkId) {
  await getProvider(providerId);
  const page = int(query.page, 1, 1, 1000);
  const pageSize = int(query.pageSize, 10, 1, 50);
  const [rows, total] = await Promise.all([
    db.review.findMany({
      where: { providerId },
      select: {
        id: true,
        rating: true,
        comment: true,
        createdAt: true,
        author: { select: { clerkId: true, firstName: true, lastName: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.review.count({ where: { providerId } }),
  ]);
  const items = rows.map(({ author, ...r }) => ({
    ...r,
    authorName: shortName(author) || "Cliente de OficioCita",
    isMine: !!clerkId && author.clerkId === clerkId,
  }));
  return { items, total, page, pageSize };
}

async function listTrades() {
  const rows = await db.providerProfile.findMany({ where: visible, select: { trades: true } });
  const counts = new Map();
  for (const t of rows.flatMap((r) => r.trades)) counts.set(t, (counts.get(t) ?? 0) + 1);
  const items = [...counts]
    .map(([trade, count]) => ({ trade, count }))
    .sort((a, b) => b.count - a.count || a.trade.localeCompare(b.trade, "es"));
  return { items };
}

const clerkIdOf = (req) => getAuth(req).userId ?? null;

// Rutas que ya consume la PWA: /catalog/...
const catalogRouter = Router();
catalogRouter.get("/trades", async (_req, res) => res.json(await listTrades()));
catalogRouter.get("/providers", async (req, res) => res.json(await listProviders(req.query)));
catalogRouter.get("/providers/:id", async (req, res) => res.json(await getProvider(req.params.id)));
catalogRouter.get("/providers/:id/reviews", async (req, res) =>
  res.json(await listReviews(req.params.id, req.query, clerkIdOf(req))),
);

// Contrato v1: /api/v1/prestadores/...
const prestadoresRouter = Router();
prestadoresRouter.get("/", async (req, res) => res.json(await listProviders(req.query)));
prestadoresRouter.get("/oficios", async (_req, res) => res.json(await listTrades()));
prestadoresRouter.get("/:id", async (req, res) => res.json(await getProvider(req.params.id)));
prestadoresRouter.get("/:id/resenas", async (req, res) =>
  res.json(await listReviews(req.params.id, req.query, clerkIdOf(req))),
);

module.exports = { catalogRouter, prestadoresRouter, listProviders, parseQuery };
