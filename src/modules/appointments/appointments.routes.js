// src/modules/appointments/appointments.routes.js
// Cualquier usuario con sesión puede pedir citas (también un prestador cuya
// verificación sigue pendiente). Solo prestadores verificados las reciben.
const { Router } = require("express");
const { z } = require("zod");
const { requireUser } = require("../../middleware/auth");
const { validate } = require("../../middleware/validate");
const { strictLimiter } = require("../../middleware/rateLimit");
const { AppError } = require("../../middleware/error");
const { db } = require("../../lib/db");
const { notifyUser, notifyProvider } = require("../../lib/push");

const appointmentsRouter = Router();
appointmentsRouter.use(requireUser);

const TIME_ZONE = "America/Mexico_City";
const ACTIVE = ["pendiente", "confirmada"];
const SLOT_MS = 60 * 60_000; // una cita ocupa una hora de la agenda del prestador

// v1 acepta nombres en español y fecha + hora locales (Ciudad de México, UTC-6 fijo desde 2022)
const ALIASES = { prestadorId: "providerId", servicio: "service", descripcion: "description", direccion: "address" };
function normalize(body) {
  if (!body || typeof body !== "object") return body;
  const out = { ...body };
  for (const [es, en] of Object.entries(ALIASES))
    if (out[en] === undefined && out[es] !== undefined) out[en] = out[es];
  if (out.scheduledAt === undefined && out.fecha && out.hora)
    out.scheduledAt = `${out.fecha}T${out.hora}:00-06:00`;
  return out;
}
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional();
const fields = {
  service: z.string().trim().min(2).max(60),
  description: z.string().trim().min(10).max(500),
  address: z.string().trim().min(5).max(200),
  scheduledAt: z.coerce.date().refine((d) => !Number.isNaN(d.getTime()), "Fecha inválida"),
};
const pick = (o) =>
  Object.fromEntries(Object.entries(o).filter(([k]) => k in fields || k === "providerId"));
const createBody = z.preprocess(
  normalize,
  z.object({ providerId: z.string().min(1).max(40), ...fields, fecha, hora }).transform(pick),
);
const updateBody = z.preprocess(
  normalize,
  z
    .object({ ...fields, fecha, hora })
    .partial()
    .transform(pick)
    .refine((b) => Object.keys(b).length > 0, "Envía al menos un campo para actualizar"),
);
const statusBody = z.object({
  action: z.enum(["cancelar", "confirmar", "rechazar", "completar"]),
  reason: z.string().trim().max(300).optional(),
});

// Día ("lunes"…) y hora "HH:MM" de la fecha en la zona horaria del servicio
function localSlot(date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("es-MX", {
      timeZone: TIME_ZONE,
      weekday: "long",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  const day = parts.weekday
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
  return { day, time: `${parts.hour}:${parts.minute}` };
}
function withinAvailability(availability, date) {
  const { day, time } = localSlot(date);
  return (availability?.[day] ?? []).some((i) => i.from <= time && time < i.to);
}

const appointmentSelect = {
  id: true,
  folio: true,
  service: true,
  description: true,
  address: true,
  scheduledAt: true,
  status: true,
  statusReason: true,
  createdAt: true,
  review: { select: { id: true } },
};
// La PWA espera reviewId plano
const toApi = ({ review, ...a }) => ({ ...a, reviewId: review?.id ?? null });

function checkWindow(scheduledAt) {
  const now = Date.now();
  if (scheduledAt.getTime() < now + 60 * 60_000)
    throw new AppError(400, "Elige una fecha con al menos una hora de anticipación.");
  if (scheduledAt.getTime() > now + 90 * 24 * 60 * 60_000)
    throw new AppError(400, "Solo puedes agendar con hasta 90 días de anticipación.");
}
async function checkSlotFree(tx, providerId, scheduledAt, exceptId) {
  const busy = await tx.appointment.count({
    where: {
      providerId,
      status: { in: ACTIVE },
      ...(exceptId && { NOT: { id: exceptId } }),
      scheduledAt: {
        gt: new Date(scheduledAt.getTime() - SLOT_MS),
        lt: new Date(scheduledAt.getTime() + SLOT_MS),
      },
    },
  });
  if (busy) throw new AppError(409, "Ese horario ya está ocupado. Elige otro.");
}

async function createAppointment(req, res) {
  const { providerId, scheduledAt, service, ...rest } = req.body;
  checkWindow(scheduledAt);

  const provider = await db.providerProfile.findFirst({
    where: { id: providerId, status: "verificado", user: { deletedAt: null } },
    select: { id: true, userId: true, trades: true, availability: true },
  });
  if (!provider) throw new AppError(404, "Prestador no disponible");
  if (provider.userId === req.dbUser.id)
    throw new AppError(400, "No puedes agendar una cita contigo mismo.");
  if (!provider.trades.includes(service))
    throw new AppError(400, "El prestador no ofrece ese servicio.");
  if (!withinAvailability(provider.availability, scheduledAt))
    throw new AppError(400, "El prestador no atiende en ese día u horario.");

  const appointment = await db.$transaction(
    async (tx) => {
      await checkSlotFree(tx, providerId, scheduledAt);
      const pending = await tx.appointment.count({
        where: { clientId: req.dbUser.id, status: "pendiente" },
      });
      if (pending >= 10)
        throw new AppError(429, "Tienes demasiadas citas pendientes de confirmar.");
      return tx.appointment.create({
        data: { ...rest, service, scheduledAt, providerId, clientId: req.dbUser.id },
        select: appointmentSelect,
      });
    },
    { isolationLevel: "Serializable" },
  );
  await notifyUser(provider.userId, {
    title: "Nueva solicitud de cita",
    body: `${appointment.folio} · ${service}`,
    url: "/citas",
  });
  res.status(201).json(toApi(appointment));
}

// Solo el cliente dueño y solo mientras la cita siga pendiente
async function updateAppointment(req, res) {
  const current = await db.appointment.findUnique({
    where: { id: req.params.id },
    select: {
      id: true,
      clientId: true,
      providerId: true,
      status: true,
      provider: { select: { trades: true, availability: true } },
    },
  });
  if (!current || current.clientId !== req.dbUser.id) throw new AppError(404, "Cita no encontrada");
  if (current.status !== "pendiente")
    throw new AppError(409, "Solo puedes editar citas pendientes de confirmar.");
  const data = req.body;
  if (data.service && !current.provider.trades.includes(data.service))
    throw new AppError(400, "El prestador no ofrece ese servicio.");
  if (data.scheduledAt) {
    checkWindow(data.scheduledAt);
    if (!withinAvailability(current.provider.availability, data.scheduledAt))
      throw new AppError(400, "El prestador no atiende en ese día u horario.");
  }
  const appointment = await db.$transaction(
    async (tx) => {
      if (data.scheduledAt) await checkSlotFree(tx, current.providerId, data.scheduledAt, current.id);
      const changed = await tx.appointment.updateMany({
        where: { id: current.id, clientId: req.dbUser.id, status: "pendiente" },
        data,
      });
      if (!changed.count) throw new AppError(409, "La cita cambió de estado. Actualiza la lista.");
      return tx.appointment.findUnique({ where: { id: current.id }, select: appointmentSelect });
    },
    { isolationLevel: "Serializable" },
  );
  await notifyProvider(current.providerId, {
    title: "Cita modificada",
    body: `${appointment.folio} cambió de fecha o detalles`,
    url: "/citas",
  });
  res.json(toApi(appointment));
}

appointmentsRouter.post("/", strictLimiter, validate(createBody), createAppointment);
appointmentsRouter.patch("/:id", validate(updateBody), updateAppointment);

async function myAppointments(req, res) {
  const asClient = await db.appointment.findMany({
    where: { clientId: req.dbUser.id },
    select: {
      ...appointmentSelect,
      provider: {
        select: {
          id: true,
          user: { select: { firstName: true, lastName: true } },
        },
      },
    },
    orderBy: { scheduledAt: "desc" },
    take: 100,
  });
  const providerId = req.dbUser.provider?.id;
  const asProvider = providerId
    ? await db.appointment.findMany({
        where: { providerId },
        select: {
          ...appointmentSelect,
          client: { select: { firstName: true, lastName: true } },
        },
        orderBy: { scheduledAt: "desc" },
        take: 100,
      })
    : [];
  res.json({ asClient: asClient.map(toApi), asProvider: asProvider.map(toApi) });
}
appointmentsRouter.get("/me", myAppointments);

async function changeStatus(req, res) {
  const { action, reason } = req.body;
  const appointment = await db.appointment.findUnique({
    where: { id: req.params.id },
    select: { id: true, folio: true, clientId: true, providerId: true, status: true, scheduledAt: true },
  });
  if (!appointment) throw new AppError(404, "Cita no encontrada");
  const isClient = appointment.clientId === req.dbUser.id;
  const isProvider =
    req.dbUser.provider?.id === appointment.providerId &&
    req.dbUser.provider.status === "verificado";

  // [estado requerido, estado final, ¿quién puede?]
  const rules = {
    cancelar: [ACTIVE, "cancelada", isClient || isProvider],
    confirmar: [["pendiente"], "confirmada", isProvider],
    rechazar: [["pendiente"], "rechazada", isProvider],
    completar: [["confirmada"], "completada", isProvider],
  };
  const [from, to, allowed] = rules[action];
  if (!allowed) throw new AppError(403, "No puedes modificar esta cita.");
  const past = appointment.scheduledAt.getTime() <= Date.now();
  if (action === "completar" && !past)
    throw new AppError(400, "Podrás marcarla como completada después de la fecha de la cita.");
  if (action === "cancelar" && past)
    throw new AppError(400, "La cita ya pasó; no se puede cancelar.");

  const changed = await db.appointment.updateMany({
    where: { id: appointment.id, status: { in: from } },
    data: { status: to, statusReason: reason || null },
  });
  if (!changed.count)
    throw new AppError(409, "La cita cambió de estado. Actualiza la lista.");
  const message = { title: `Cita ${to}`, body: `${appointment.folio} ahora está ${to}`, url: "/citas" };
  await (isClient
    ? notifyProvider(appointment.providerId, message)
    : notifyUser(appointment.clientId, message));
  res.json({ status: to });
}
appointmentsRouter.patch("/:id/status", validate(statusBody), changeStatus);

// Contrato v1: /api/v1/citas
const citasRouter = Router();
citasRouter.use(requireUser);
citasRouter.post("/", strictLimiter, validate(createBody), createAppointment);
citasRouter.get("/usuario", myAppointments);
citasRouter.put("/:id", validate(updateBody), updateAppointment);
citasRouter.patch("/:id/estado", validate(statusBody), changeStatus);

module.exports = { appointmentsRouter, citasRouter, withinAvailability, createBody, updateBody };
