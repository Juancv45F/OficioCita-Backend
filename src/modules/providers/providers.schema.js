// src/modules/providers/providers.schema.js
const { z } = require("zod");
const { DOC_KINDS } = require("../../config/constants");

const isAdult = (d) => {
  const limit = new Date();
  limit.setFullYear(limit.getFullYear() - 18);
  return d <= limit;
};

const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{7,20}$/, "Introduce un teléfono válido");
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Usa HH:MM");
const interval = z
  .object({ from: time, to: time })
  .refine(
    (v) => v.from < v.to,
    "La hora final debe ser posterior a la inicial",
  );
const providerBase = z.object({
  legalFirstName: z.string().trim().min(2).max(60),
  legalLastName: z.string().trim().min(2).max(80),
  birthDate: z.coerce.date().refine(isAdult, "Debes ser mayor de 18 años"),
  idType: z.string().min(2).max(30), // catálogo de tu país
  idNumber: z.string().trim().min(5).max(30),
  address: z.string().trim().min(5).max(200),
  city: z.string().trim().min(2).max(80),
  postalCode: z.string().trim().min(3).max(12),
  emergencyContact: z.object({
    name: z.string().trim().min(2).max(100),
    phone,
  }),
  trades: z.array(z.string().trim().min(2).max(60)).min(1).max(3),
  yearsExperience: z.number().int().min(0).max(60),
  bio: z.string().trim().min(100).max(500),
  coverage: z.object({
    city: z.string().min(2),
    radiusKm: z.number().min(1).max(100),
  }),
  rates: z
    .object({
      type: z.enum(["visita", "hora", "cotizacion"]),
      amount: z.number().min(0).max(1000000).optional(),
    })
    .refine(
      (v) => v.type === "cotizacion" || v.amount != null,
      "Indica una tarifa",
    ),
  availability: z
    .record(
      z
        .enum([
          "lunes",
          "martes",
          "miercoles",
          "jueves",
          "viernes",
          "sabado",
          "domingo",
        ])
        .or(
          z
            .string()
            .regex(/^(lunes|martes|miercoles|jueves|viernes|sabado|domingo)$/),
        ),
      z.array(interval).min(1).max(3),
    )
    .refine((v) => Object.keys(v).length > 0, "Indica al menos un día"),
  taxId: z.string().trim().max(30).optional(),
  references: z
    .array(
      z.object({
        name: z.string().trim().min(2).max(100),
        relationship: z.string().trim().min(2).max(100),
        phone,
      }),
    )
    .max(5)
    .default([]),
  consent: z.object({
    terms: z.literal(true),
    privacy: z.literal(true),
    conduct: z.literal(true),
    truthful: z.literal(true),
    backgroundCheck: z.literal(true),
  }),
});

// borrador: todo opcional. En zod 4, partial() conserva .default([]) y un borrador
// sin "references" borraría las referencias guardadas; por eso se quita el default.
const providerDraft = providerBase
  .partial()
  .extend({ references: providerBase.shape.references.removeDefault().optional() });
// Los datos de referencia son voluntarios en la solicitud final.
const providerSubmit = providerBase.extend({ references: providerBase.shape.references.optional() });

const documentBody = z.object({
  kind: z.enum(DOC_KINDS),
  publicId: z.string().min(1).max(300),
  format: z.enum(["jpg", "jpeg", "png", "webp", "pdf"]),
  expiresAt: z.coerce.date().optional(),
});

module.exports = { providerDraft, providerSubmit, documentBody };
