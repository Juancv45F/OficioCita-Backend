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
const { catalogRouter } = require("./modules/catalog/catalog.routes");
const {
  appointmentsRouter,
} = require("./modules/appointments/appointments.routes");

const app = express();

app.set("trust proxy", env.TRUST_PROXY_HOPS); // detrás de Render/Railway/Fly: req.ip real
app.use(helmet());

// La app móvil no envía Origin, así que CORS no la afecta; solo aplica al panel web admin
app.use(cors());

// El webhook necesita el body CRUDO: va ANTES de express.json()
app.use(
  "/webhooks/clerk",
  express.raw({ type: "application/json" }),
  clerkWebhookRouter,
);

app.use(express.json({ limit: "100kb" }));
app.use(apiLimiter);
app.use(
  clerkMiddleware({
    authorizedParties: env.ADMIN_WEB_ORIGINS.split(",").filter(Boolean),
  }),
);

app.get("/health", (_req, res) => res.json({ ok: true }));

app.use("/me", meRouter);
app.use("/uploads", uploadsRouter);
app.use("/providers", providersRouter);
app.use("/admin", adminRouter);
app.use("/catalog", catalogRouter);
app.use("/appointments", appointmentsRouter);

app.use(notFound);
app.use(errorHandler);

module.exports = { app };
