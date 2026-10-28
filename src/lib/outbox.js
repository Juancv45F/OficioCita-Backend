const { db } = require("./db");
const { clerkClient } = require("@clerk/express");
const nodemailer = require("nodemailer");
const { env } = require("../config/env");
let processing = false;

async function enqueueMirror(tx, clerkId) {
  return tx.outbox.create({
    data: { kind: "clerk_metadata", payload: { clerkId } },
  });
}
async function enqueueMail(tx, to, subject, text) {
  if (to)
    await tx.outbox.create({
      data: { kind: "email", payload: { to, subject, text } },
    });
}
async function processOutbox() {
  if (processing) return;
  processing = true;
  try {
    const jobs = await db.outbox.findMany({
      where: { sentAt: null, attempts: { lt: 20 }, ...(!env.SMTP_HOST && { kind: { not: "email" } }) },
      orderBy: { createdAt: "asc" },
      take: 25,
    });
    for (const job of jobs) {
      if (job.kind === "email" && !env.SMTP_HOST) continue;
      try {
        if (job.kind === "clerk_metadata") {
          // Read current authority, never replay stale authorization from a queued payload.
          const user = await db.user.findUnique({
            where: { clerkId: job.payload.clerkId },
            include: { provider: true },
          });
          if (user && !user.deletedAt)
            await clerkClient.users.updateUserMetadata(user.clerkId, {
              publicMetadata: {
                role: user.role,
                providerStatus: user.provider?.status ?? null,
                avatarUrl: user.avatarUrl,
              },
            });
        } else if (job.kind === "email") {
          const transport = nodemailer.createTransport({
            host: env.SMTP_HOST,
            port: env.SMTP_PORT,
            secure: env.SMTP_PORT === 465,
            requireTLS: env.SMTP_PORT !== 465,
            auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
          });
          await transport.sendMail({
            from: env.EMAIL_FROM,
            ...job.payload,
            messageId: `<${job.id}@oficiocita.local>`,
          });
        } else throw Error("Unknown job");
        await db.outbox.update({
          where: { id: job.id },
          data: { sentAt: new Date(), attempts: { increment: 1 } },
        });
      } catch {
        await db.outbox.update({
          where: { id: job.id },
          data: { attempts: { increment: 1 } },
        });
        console.error("Tarea pendiente de reintento:", job.kind);
      }
    }
  } finally {
    processing = false;
  }
}
module.exports = { enqueueMirror, enqueueMail, processOutbox };
