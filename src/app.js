// src/app.js
const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const { clerkMiddleware } = require("@clerk/express");
const { env } = require("./config/env");
const { apiLimiter } = require("./middleware/rateLimit");
const { notFound, errorHandler } = require("./middleware/error");
const { clerkWebhookRouter } = require("./modules/webhooks/clerk.routes");
const { meRouter } = require("./modules/me/me.routes");
const { uploadsRouter } = require("./modules/uploads/uploads.routes");
const { providersRouter } = require("./modules/providers/providers.routes");
const { adminRouter } = require("./modules/admin/admin.routes");
const { catalogRouter, prestadoresRouter } = require("./modules/catalog/catalog.routes");
const { appointmentsRouter, citasRouter } = require("./modules/appointments/appointments.routes");
const { reviewsRouter, appointmentReviewHandler } = require("./modules/reviews/reviews.routes");
const { notificationsRouter } = require("./modules/notifications/notifications.routes");
const { kycRouter } = require("./modules/kyc/kyc.routes");
const { ssrRouter } = require("./modules/ssr/ssr.routes");

const app = express();

app.set("trust proxy", env.TRUST_PROXY_HOPS); // detrás de Vercel/Render: req.ip real
app.use(helmet());

const allowedOrigins = env.ADMIN_WEB_ORIGINS.split(",").filter(Boolean);
// PWA en EAS Hosting (*.expo.app), desarrollo local y orígenes configurados.
// La app nativa no envía Origin, así que CORS no la afecta.
const isAllowedOrigin = (origin) =>
  !origin ||
  allowedOrigins.includes(origin) ||
  /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.expo\.app$/i.test(origin) ||
  /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
app.use(cors({ origin: (origin, cb) => cb(null, isAllowedOrigin(origin)) }));

// El webhook necesita el body CRUDO: va ANTES de express.json()
app.use(
  "/webhooks/clerk",
  express.raw({ type: "application/json" }),
  clerkWebhookRouter,
);

app.use(express.json({ limit: "100kb" }));
app.use(apiLimiter);
app.use(clerkMiddleware({ authorizedParties: allowedOrigins }));

app.get("/health", (_req, res) => res.json({ ok: true }));

// Vista SSR (/ y /prestadores) y comprobante /api/v1/citas/:id/comprobante
app.use(ssrRouter);

// Contrato v1
app.use("/api/v1/prestadores", prestadoresRouter);
app.use("/api/v1/citas", citasRouter);
app.use("/api/v1/resenas", reviewsRouter);
app.use("/api/v1/notificaciones", notificationsRouter);
app.use("/api/v1/kyc", kycRouter);

// Rutas que ya consume la PWA
app.use("/me", meRouter);
app.use("/uploads", uploadsRouter);
app.use("/providers", providersRouter);
app.use("/admin", adminRouter);
app.use("/catalog", catalogRouter);
app.post("/appointments/:id/review", ...appointmentReviewHandler);
app.use("/appointments", appointmentsRouter);
app.use("/reviews", reviewsRouter);

app.use(notFound);
app.use(errorHandler);

module.exports = { app, isAllowedOrigin };
