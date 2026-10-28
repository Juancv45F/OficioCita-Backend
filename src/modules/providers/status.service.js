const { db } = require("../../lib/db");
const { AppError } = require("../../middleware/error");
const { enqueueMirror, enqueueMail } = require("../../lib/outbox");
const { REQUIRED_DOCS } = require("../../config/constants");
const transitions = {
  enviado: ["pendiente_documentos", "requiere_correcciones"],
  aprobado: ["en_revision"],
  correcciones: ["en_revision"],
  rechazado: ["en_revision"],
  suspendido: ["verificado"],
};
async function setProviderStatus(o) {
  await db.$transaction(
    async (tx) => {
      const allowed = transitions[o.action];
      if (!allowed) throw new AppError(400, "Acción no válida");
      const changed = await tx.providerProfile.updateMany({
        where: { id: o.providerId, status: { in: allowed } },
        data: {
          status: o.status,
          statusReason: o.note ?? null,
          ...(o.status === "verificado" && {
            verifiedAt: new Date(),
            reviewedById: o.adminId,
          }),
        },
      });
      if (changed.count !== 1)
        throw new AppError(
          409,
          "La solicitud cambió de estado. Actualiza la página.",
        );
      if (o.action === "aprobado") {
        const profile = await tx.providerProfile.findUnique({ where: { id: o.providerId }, include: { documents: true, references: true } });
        const docsOk = REQUIRED_DOCS.every(kind => profile.documents.some(doc => doc.kind === kind && doc.status === "aprobado" && (!doc.expiresAt || doc.expiresAt > new Date())));
        if (!docsOk || profile.references.filter(ref => ref.result === "positiva").length < 2) throw new AppError(409, "La documentación cambió. Revisa de nuevo antes de aprobar.");
      }
      await tx.reviewLog.create({
        data: {
          providerId: o.providerId,
          adminId: o.adminId ?? "system",
          action: o.action,
          note: o.note,
        },
      });
      await enqueueMirror(tx, o.clerkId);
      if (o.email)
        await enqueueMail(
          tx,
          o.email,
          "Actualización de tu solicitud en OficioCita",
          "Estado: " + o.status + (o.note ? "\n" + o.note : ""),
        );
    },
    { isolationLevel: "Serializable" },
  );
}
module.exports = { setProviderStatus, transitions };
