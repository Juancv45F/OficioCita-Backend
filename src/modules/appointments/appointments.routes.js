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

const appointmentsRouter = Router();
appointmentsRouter.use(requireUser);

const TIME_ZONE = "America/Mexico_City";
const ACTIVE = ["pendiente", "confirmada"];
const SLOT_MS = 60 * 60_000; // una cita ocupa una hora de la agenda del prestador

const createBody = z.object({
  providerId: z.string().min(1).max(40),
  service: z.string().trim().min(2).max(60),
  description: z.string().trim().min(10).max(500),
  address: z.string().trim().min(5).max(200),
  scheduledAt: z.coerce.date(),
});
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
  service: true,
  description: true,
  address: true,
  scheduledAt: true,
  status: true,
  statusReason: true,
  createdAt: true,
};

appointmentsRouter.post("/", strictLimiter, validate(createBody), async (req, res) => {
  const { providerId, scheduledAt, service, ...rest } = req.body;
  const now = Date.now();
  if (scheduledAt.getTime() < now + 60 * 60_000)
    throw new AppError(400, "Elige una fecha con al menos una hora de anticipación.");
  if (scheduledAt.getTime() > now + 90 * 24 * 60 * 60_000)
    throw new AppError(400, "Solo puedes agendar con hasta 90 días de anticipación.");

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
      const busy = await tx.appointment.count({
        where: {
          providerId,
          status: { in: ACTIVE },
          scheduledAt: {
            gt: new Date(scheduledAt.getTime() - SLOT_MS),
            lt: new Date(scheduledAt.getTime() + SLOT_MS),
          },
        },
      });
      if (busy)
        throw new AppError(409, "Ese horario ya está ocupado. Elige otro.");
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
  res.status(201).json(appointment);
});

appointmentsRouter.get("/me", async (req, res) => {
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
  res.json({ asClient, asProvider });
});

appointmentsRouter.patch("/:id/status", validate(statusBody), async (req, res) => {
  const { action, reason } = req.body;
  const appointment = await db.appointment.findUnique({
    where: { id: req.params.id },
    select: { id: true, clientId: true, providerId: true, status: true, scheduledAt: true },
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
  res.json({ status: to });
});

module.exports = { appointmentsRouter, withinAvailability };
