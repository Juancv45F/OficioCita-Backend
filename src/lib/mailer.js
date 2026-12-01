// src/lib/mailer.js
const nodemailer = require("nodemailer");
const { env } = require("../config/env");

const transporter = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_PORT === 465, // 465 = SSL directo; 587 = STARTTLS
  auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
});

// Comprueba las credenciales al arrancar (no detiene el servidor si fallan)
async function verifyMailer() {
  try {
    await transporter.verify();
    console.log("SMTP listo");
  } catch (err) {
    console.error("SMTP no disponible:", err.message);
  }
}

// Escapa texto de usuarios/admins antes de meterlo en HTML
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

// Un fallo al enviar NO debe deshacer una aprobación: se registra y se sigue.
async function send(to, subject, html) {
  try {
    await transporter.sendMail({ from: env.EMAIL_FROM, to, subject, html });
    return true;
  } catch (err) {
    console.error(`Error enviando correo "${subject}":`, err.message); // no registres el destinatario
    return false;
  }
}

const sendSubmissionReceived = (to, name) =>
  send(
    to,
    "Recibimos tu solicitud de verificación",
    `
    <h2>Hola, ${esc(name)}</h2>
    <p>Recibimos tu solicitud. Nuestro equipo la revisará y te avisaremos por correo.</p>`,
  );

const sendProviderVerified = (to, name) =>
  send(
    to,
    "¡Tu cuenta de prestador en OficioCita fue verificada! ✅",
    `
    <h2>¡Felicidades, ${esc(name)}!</h2>
    <p>Tu cuenta de prestador de servicios ha sido <strong>verificada exitosamente</strong>.</p>
    <p>Abre la app de OficioCita, configura tu disponibilidad y empieza a recibir citas.</p>
    <p>Equipo OficioCita</p>`,
  );

const sendChangesRequested = (to, name, note) =>
  send(
    to,
    "Necesitamos que corrijas algunos datos",
    `
    <h2>Hola, ${esc(name)}</h2>
    <p>Para continuar con tu verificación necesitamos lo siguiente:</p>
    <blockquote>${esc(note)}</blockquote>
    <p>Abre la app para corregirlo y volver a enviar tu solicitud.</p>`,
  );

const sendProviderRejected = (to, name, reason) =>
  send(
    to,
    "Resultado de tu solicitud en OficioCita",
    `
    <h2>Hola, ${esc(name)}</h2>
    <p>Lamentablemente no pudimos aprobar tu solicitud.</p>
    <p>Motivo: ${esc(reason)}</p>`,
  );

module.exports = {
  verifyMailer,
  sendSubmissionReceived,
  sendProviderVerified,
  sendChangesRequested,
  sendProviderRejected,
};
