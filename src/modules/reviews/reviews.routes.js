// src/modules/reviews/reviews.routes.js
// Reseñas: solo el cliente de una cita completada puede escribirla, una por cita.
const { Router } = require("express");
const { z } = require("zod");
const { requireUser } = require("../../middleware/auth");
const { validate } = require("../../middleware/validate");
const { strictLimiter } = require("../../middleware/rateLimit");
const { AppError } = require("../../middleware/error");
const { db } = require("../../lib/db");

const reviewFields = {
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().min(3).max(500),
};
// v1 acepta también citaId / calificacion / comentario
const es = (b) =>
  b && typeof b === "object"
    ? {
        appointmentId: b.appointmentId ?? b.citaId,
        rating: b.rating ?? b.calificacion,
        comment: b.comment ?? b.comentario,
      }
    : b;
const createBody = z.preprocess(
  es,
  z.object({ appointmentId: z.string().min(1).max(40), ...reviewFields }),
);
const legacyBody = z.preprocess(es, z.object(reviewFields));

async function recalcRating(tx, providerId) {
  const { _avg, _count } = await tx.review.aggregate({
    where: { providerId },
    _avg: { rating: true },
    _count: true,
  });
  await tx.providerProfile.update({
    where: { id: providerId },
    data: { ratingAverage: _avg.rating, reviewCount: _count },
  });
}

async function createReview(dbUser, appointmentId, { rating, comment }) {
  const appointment = await db.appointment.findUnique({
    where: { id: appointmentId },
    select: { id: true, clientId: true, providerId: true, status: true },
  });
  if (!appointment || appointment.clientId !== dbUser.id)
    throw new AppError(404, "Cita no encontrada");
  if (appointment.status !== "completada")
    throw new AppError(400, "Solo puedes reseñar citas completadas.");
  // appointmentId es único: una segunda reseña responde 409 (P2002)
  return db.$transaction(async (tx) => {
    const review = await tx.review.create({
      data: {
        appointmentId,
        providerId: appointment.providerId,
        authorId: dbUser.id,
        rating,
        comment,
      },
      select: { id: true, rating: true, comment: true, createdAt: true, providerId: true },
    });
    await recalcRating(tx, appointment.providerId);
    return review;
  });
}

async function deleteReview(req, res) {
  const review = await db.review.findUnique({
    where: { id: req.params.id },
    select: { id: true, authorId: true, providerId: true },
  });
  // Ajena o inexistente: 404 para no revelar reseñas de otros
  if (!review || review.authorId !== req.dbUser.id)
    throw new AppError(404, "Reseña no encontrada");
  await db.$transaction(async (tx) => {
    await tx.review.delete({ where: { id: review.id } });
    await recalcRating(tx, review.providerId);
  });
  res.status(204).end();
}

async function myReviews(req, res) {
  const rows = await db.review.findMany({
    where: { authorId: req.dbUser.id },
    select: {
      id: true,
      rating: true,
      comment: true,
      createdAt: true,
      providerId: true,
      provider: { select: { user: { select: { firstName: true, lastName: true } } } },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  const authorName = [req.dbUser.firstName, req.dbUser.lastName].filter(Boolean).join(" ");
  res.json(
    rows.map(({ provider, ...r }) => ({
      ...r,
      authorName,
      isMine: true,
      providerName: [provider.user.firstName, provider.user.lastName].filter(Boolean).join(" "),
    })),
  );
}

// /api/v1/resenas y /reviews (PWA)
const reviewsRouter = Router();
reviewsRouter.use(requireUser);
reviewsRouter.post("/", strictLimiter, validate(createBody), async (req, res) => {
  const { appointmentId, ...review } = req.body;
  res.status(201).json(await createReview(req.dbUser, appointmentId, review));
});
reviewsRouter.get("/usuario", myReviews);
reviewsRouter.get("/me", myReviews);
reviewsRouter.delete("/:id", deleteReview);

// POST /appointments/:id/review (contrato que ya usa la PWA)
const appointmentReviewHandler = [
  requireUser,
  strictLimiter,
  validate(legacyBody),
  async (req, res) => res.status(201).json(await createReview(req.dbUser, req.params.id, req.body)),
];

module.exports = { reviewsRouter, appointmentReviewHandler };
