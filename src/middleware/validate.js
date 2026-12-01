// src/middleware/validate.js
// Valida y limpia req.body con un esquema de Zod. Si falla, errorHandler responde 400.
const validate = (schema) => (req, _res, next) => {
  req.body = schema.parse(req.body);
  next();
};

module.exports = { validate };
