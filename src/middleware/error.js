// src/middleware/error.js
const { ZodError } = require("zod");

class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function notFound(_req, res) {
  res.status(404).json({ error: "Ruta no encontrada" });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, _req, res, _next) {
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: "Datos inválidos",
      details: err.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
    });
  }
  if (err instanceof AppError)
    return res.status(err.status).json({ error: err.message });
  if (err.code === "P2034")
    return res
      .status(409)
      .json({
        error: "La solicitud cambió durante la operación. Intenta de nuevo.",
      });

  // JSON mal formado o cuerpo demasiado grande (body-parser)
  if (err.expose && err.status >= 400 && err.status < 500)
    return res.status(err.status).json({ error: "Solicitud inválida" });
  if (err.code === "P2002")
    return res.status(409).json({ error: "El registro ya existe." });
  if (err.code === "P2025")
    return res.status(404).json({ error: "Registro no encontrado." });
  console.error("API error:", err.name, err.code ?? ""); // en producción: Sentry u otro
  res.status(500).json({ error: "Error interno" }); // no expongas err.message
}

module.exports = { AppError, notFound, errorHandler };
