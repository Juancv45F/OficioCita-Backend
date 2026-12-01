// src/modules/ssr/ssr.routes.js
// Vistas generadas en el servidor (SSR) con template strings: directorio público
// de prestadores y comprobante imprimible de una cita.
const { Router } = require("express");
const { requireUser } = require("../../middleware/auth");
const { AppError } = require("../../middleware/error");
const { db } = require("../../lib/db");
const { listProviders } = require("../catalog/catalog.routes");

const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const layout = (title, body) => `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
body{font-family:system-ui,sans-serif;margin:0;background:#f6f7f9;color:#1d2330}
main{max-width:860px;margin:0 auto;padding:24px 16px}
h1{font-size:1.6rem;margin:0 0 4px}p.sub{color:#5b6475;margin:0 0 20px}
form{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:20px}
input,button{font:inherit;padding:8px 10px;border:1px solid #c9ced8;border-radius:8px}
button{background:#1f5eff;color:#fff;border-color:#1f5eff;cursor:pointer}
.card{background:#fff;border:1px solid #e3e6ec;border-radius:12px;padding:16px;margin-bottom:12px}
.card h2{font-size:1.1rem;margin:0 0 4px}.meta{color:#5b6475;font-size:.9rem}
dl{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px}dt{color:#5b6475}dd{margin:0}
@media print{body{background:#fff}form,button{display:none}}
</style></head><body><main>${body}</main></body></html>`;

const rating = (p) =>
  p.reviewCount ? `★ ${p.ratingAverage.toFixed(1)} (${p.reviewCount})` : "Sin valoraciones";
const rate = (r) =>
  !r || r.type === "cotizacion" || r.amount == null
    ? "Precio por cotización"
    : `$${r.amount} MXN por ${r.type === "hora" ? "hora" : "visita"}`;

async function directory(req, res) {
  const { items, total } = await listProviders({ ...req.query, pageSize: 50 });
  const q = req.query;
  const cards = items
    .map(
      (p) => `<article class="card"><h2>${esc(p.name)}</h2>
<div class="meta">${esc(p.trades.join(", "))} · ${esc(p.city ?? "Sin zona")} · ${esc(rating(p))}</div>
<p>${esc(p.bio)}</p><div class="meta">${esc(rate(p.rates))}${p.yearsExperience ? ` · ${p.yearsExperience} años de experiencia` : ""}</div></article>`,
    )
    .join("");
  res.set("Cache-Control", "public, max-age=60").type("html").send(
    layout(
      "Prestadores | OficioCita",
      `<h1>Directorio de prestadores</h1><p class="sub">${total} prestadores verificados · página generada en el servidor</p>
<form method="get"><input name="oficio" placeholder="Oficio" value="${esc(q.oficio)}">
<input name="zona" placeholder="Zona" value="${esc(q.zona)}">
<input name="calificacion" type="number" min="0" max="5" step="0.5" placeholder="Calificación mínima" value="${esc(q.calificacion)}">
<button>Filtrar</button></form>${cards || "<p>No hay prestadores con esos filtros.</p>"}`,
    ),
  );
}

const dateFmt = new Intl.DateTimeFormat("es-MX", { dateStyle: "full", timeStyle: "short", timeZone: "America/Mexico_City" });

async function receipt(req, res) {
  const a = await db.appointment.findUnique({
    where: { id: req.params.id },
    select: {
      folio: true, service: true, description: true, address: true, scheduledAt: true, status: true, createdAt: true, clientId: true,
      client: { select: { firstName: true, lastName: true } },
      provider: { select: { id: true, user: { select: { firstName: true, lastName: true } } } },
    },
  });
  // Solo el cliente o el prestador de la cita
  if (!a || (a.clientId !== req.dbUser.id && a.provider.id !== req.dbUser.provider?.id))
    throw new AppError(404, "Cita no encontrada");
  const name = (u) => [u.firstName, u.lastName].filter(Boolean).join(" ");
  res.type("html").send(
    layout(
      `Comprobante ${a.folio}`,
      `<h1>Comprobante de cita ${esc(a.folio)}</h1><p class="sub">OficioCita</p><div class="card"><dl>
<dt>Estado</dt><dd>${esc(a.status)}</dd><dt>Servicio</dt><dd>${esc(a.service)}</dd>
<dt>Fecha</dt><dd>${esc(dateFmt.format(a.scheduledAt))}</dd><dt>Domicilio</dt><dd>${esc(a.address)}</dd>
<dt>Descripción</dt><dd>${esc(a.description)}</dd><dt>Cliente</dt><dd>${esc(name(a.client))}</dd>
<dt>Prestador</dt><dd>${esc(name(a.provider.user))}</dd><dt>Solicitada</dt><dd>${esc(dateFmt.format(a.createdAt))}</dd>
</dl></div><p class="sub">Imprime esta página o guárdala como PDF desde tu navegador.</p>`,
    ),
  );
}

const ssrRouter = Router();
ssrRouter.get("/", directory);
ssrRouter.get("/prestadores", directory);
ssrRouter.get("/api/v1/citas/:id/comprobante", requireUser, receipt);

module.exports = { ssrRouter, esc };
