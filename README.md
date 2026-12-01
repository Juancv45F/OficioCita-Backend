# OficioCita · API REST (Node.js + Express + Supabase)

**Producción:** https://oficiocita-backend.vercel.app (Vercel, HTTPS)

Clerk verifica la identidad. PostgreSQL en Supabase es la autoridad para los roles `cliente`, `prestador` y `admin`, así como para la revisión de prestadores. El cliente usa tokens de sesión de Clerk; no recibe credenciales de la base de datos ni claves secretas.

## Desarrollo local

```powershell
npm install          # postinstall ejecuta prisma generate
npm start            # http://localhost:4000
npm test
```

### Variables de entorno

| Variable | Uso |
|---|---|
| `DATABASE_URL` / `DIRECT_URL` | Postgres de Supabase con el rol `oficiocita_api` (pooler IPv4; Vercel no tiene IPv6). En Vercel: modo transacción `:6543?pgbouncer=true&connection_limit=1` |
| `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Verificación del `Authorization: Bearer <token>` |
| `ADMIN_WEB_ORIGINS` | Orígenes autorizados para los tokens de Clerk (`authorizedParties`), p. ej. `https://oficiocita.expo.app,http://localhost:8081` |
| `ID_HASH_SECRET` | HMAC de identificaciones (no cambiar) |
| `CLOUDINARY_*` | Archivos KYC privados |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web Push. Generar con `npx web-push generate-vapid-keys` |
| `TRUST_PROXY_HOPS` | `1` en Vercel |

### Base de datos

```powershell
supabase db query --remote=hexdpamlcvbnhpkbzzjv -f supabase/schema.sql   # tablas citas, resenas, suscripciones_push
supabase db query --remote=hexdpamlcvbnhpkbzzjv -f supabase/seed.sql     # 5 prestadores, citas y reseñas de ejemplo
```

Ambos scripts son idempotentes y ya se aplicaron. `schema.sql` reemplaza a la antigua migración `202610280001` (nunca aplicada).

### Despliegue (Vercel)

`api/index.js` exporta la app y `vercel.json` redirige todas las rutas a esa función (`framework: null` y `outputDirectory: public` evitan publicar el código fuente como archivos estáticos). Variables cargadas en el proyecto `oficiocita-backend` de Vercel (producción).

```powershell
vercel --prod
```

## API v1

Autenticación: `Authorization: Bearer <token de Clerk>` salvo donde dice *Público*. Errores: `{ "error": "mensaje", "details"?: [{ "path", "message" }] }`.

| Método y ruta | Acceso | Respuesta |
|---|---|---|
| `GET /health` | Público | `{ "ok": true }` |
| `GET /` y `GET /prestadores` | Público | HTML generado en el servidor (SSR), filtros `?oficio=&zona=&calificacion=` |
| `GET /api/v1/prestadores?oficio=&zona=&calificacion=&q=&page=&pageSize=` | Público | `{ items: Prestador[], total, page, pageSize }` |
| `GET /api/v1/prestadores/oficios` | Público | `{ items: [{ trade, count }] }` |
| `GET /api/v1/prestadores/:id` | Público | `Prestador` |
| `GET /api/v1/prestadores/:id/resenas?page=&pageSize=` | Público | `{ items: Resena[], total, page, pageSize }` |
| `POST /api/v1/citas` | Sesión | `201 Cita` con `folio` (`OC-0101`) y `status: "pendiente"` |
| `GET /api/v1/citas/usuario` | Sesión | `{ asClient: Cita[], asProvider: Cita[] }` |
| `PUT /api/v1/citas/:id` | Cliente dueño, cita pendiente | `Cita` (409 si ya no está pendiente) |
| `PATCH /api/v1/citas/:id/estado` | Cliente o prestador | `{ status }` (`cancelar`, `confirmar`, `rechazar`, `completar`) |
| `GET /api/v1/citas/:id/comprobante` | Cliente o prestador | HTML SSR imprimible |
| `POST /api/v1/resenas` | Cliente de una cita completada | `201 { id, rating, comment, createdAt, providerId }` |
| `GET /api/v1/resenas/usuario` | Sesión | `[{ id, rating, comment, createdAt, providerId, providerName, authorName, isMine }]` |
| `DELETE /api/v1/resenas/:id` | Autor | `204`; recalcula `ratingAverage` y `reviewCount` |
| `POST /api/v1/kyc` | Prestador | `multipart/form-data`: `archivo` (JPG/PNG/WEBP/PDF ≤ 4 MB) y `tipo` (`ine`, `ine_reverso`, `antecedentes` o un `kind`) → `201 { id, kind, status }` |
| `GET /api/v1/notificaciones/vapid` | Público | `{ publicKey }` |
| `POST /api/v1/notificaciones/suscripcion` | Sesión | Cuerpo = `PushSubscription.toJSON()` → `201 { ok: true }` |
| `DELETE /api/v1/notificaciones/suscripcion` | Sesión | `{ endpoint }` → `204` |
| `POST /api/v1/notificaciones/prueba` | Sesión | Envía un push de prueba → `{ sent }` |

`POST /api/v1/citas` acepta `{ providerId|prestadorId, service|servicio, description|descripcion, address|direccion }` más `scheduledAt` (ISO) o `fecha` (`AAAA-MM-DD`) + `hora` (`HH:MM`, hora de Ciudad de México). `PUT` acepta los mismos campos, todos opcionales. Crear, editar o cambiar el estado de una cita envía un Web Push a la otra parte.

Ejemplos:

```json
// Prestador
{ "id": "seed_p1", "name": "Luis H.", "trades": ["Plomería"], "city": "Centro", "radiusKm": 8,
  "ratingAverage": 4.5, "reviewCount": 2, "rates": { "type": "visita", "amount": 350 },
  "availability": { "lunes": [{ "from": "09:00", "to": "18:00" }] }, "yearsExperience": 12, "bio": "…", "avatarUrl": null }
// Cita
{ "id": "cm…", "folio": "OC-0105", "service": "Plomería", "description": "…", "address": "…",
  "scheduledAt": "2026-12-02T16:00:00.000Z", "status": "pendiente", "statusReason": null, "reviewId": null }
// Reseña
{ "id": "seed_r1", "rating": 5, "comment": "…", "createdAt": "…", "authorName": "Carla R.", "isMine": false }
```

### Rutas que ya usa la PWA (se mantienen)

`GET /catalog/trades`, `GET /catalog/providers`, `GET /catalog/providers/:id`, `GET /catalog/providers/:id/reviews`, `POST /appointments`, `GET /appointments/me`, `PATCH /appointments/:id`, `PATCH /appointments/:id/status`, `POST /appointments/:id/review`, `DELETE /reviews/:id`, `GET /reviews/me`. Comparten la lógica con `/api/v1`.

CORS: `https://*.expo.app`, `http://localhost:*` y los orígenes de `ADMIN_WEB_ORIGINS`.

La API escucha en `http://localhost:4000`. El archivo `.env` local fue configurado con Clerk y una conexión limitada a Supabase. No lo publiques ni lo subas a Git. `.env.example` enumera las variables sin incluir secretos.

Proyecto Supabase: [OficioCita](https://supabase.com/dashboard/project/hexdpamlcvbnhpkbzzjv). Aplicación Clerk: [OficioCita, desarrollo](https://dashboard.clerk.com/apps/app_3LFV5CJqkH8ANBsxtqLaclmZepf/instances/ins_3LFV57KzTvoCe4PyokVjSeDf6h4).

Las migraciones iniciales ya se aplicaron mediante el plugin de Supabase. El SQL de las tablas está en `supabase/migrations/`. La cuenta `oficiocita_api` tiene acceso a los datos de estas tablas (incluidas `citas`, `resenas` y `suscripciones_push`, desde `supabase/schema.sql`), sin permisos para crear bases, roles ni tablas. No uses esta cuenta para ejecutar futuras migraciones: usa el propietario del proyecto desde Supabase. Conserva `ID_HASH_SECRET`; cambiarlo rompe la detección de identificaciones duplicadas.

## Rutas de autenticación y perfiles

| Ruta | Acceso |
|---|---|
| `GET /health` | Público |
| `GET /me` | Sesión válida; crea el perfil local al primer acceso |
| `POST /me/become-provider` | Solo cliente → prestador |
| `POST /me/avatar` | Propietario, archivo verificado en Cloudinary |
| `POST /uploads/avatar` | Firma limitada al avatar del usuario |
| `POST /uploads/provider-doc` | Prestador; archivo privado |
| `GET /providers/me` | Prestador propietario |
| `PUT /providers/me/draft` | Prestador; borrador o correcciones |
| `POST /providers/me/documents` | Prestador; comprueba propiedad y archivo real |
| `POST /providers/me/submit` | Validación completa, teléfono, documentos y consentimiento |
| `/admin/providers`, `/admin/documents`, `/admin/references` | Administrador en BD y segundo factor de hace ≤15 minutos |
| `POST /webhooks/clerk` | Firma de Clerk obligatoria, cuerpo sin transformar |

La autorización no usa `unsafeMetadata` ni los roles aportados por el navegador. `requestedRole` solo puede iniciar un registro como cliente o prestador. Cambiar el estado desde la interfaz nunca concede el rol administrador. Las transiciones de revisión se comprueban en el servidor.

## Asignar el primer administrador

La persona debe crear su cuenta e ingresar una vez. Obtén su `user_ID` en Clerk y ejecuta:

```powershell
npm run admin:grant -- user_ID
```

Después, esa persona activa la autenticación en dos pasos desde **Perfil → Verificación en dos pasos** y vuelve a iniciar sesión. No se creó ni se elevó ninguna cuenta durante la implementación.

## Integraciones pendientes

- **Cloudinary:** configura `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` y `CLOUDINARY_API_SECRET` localmente en el `.env` de este backend; reinicia `npm start` después. Ejecuta `node scripts/check-cloudinary.js` para comprobar la configuración y conexión sin imprimir secretos ni cargar documentos. Las fotografías usan firmas del servidor y `type: authenticated`; solo un administrador autorizado recibe enlaces temporales de cinco minutos. El backend comprueba el tipo, la propiedad, el formato y el tamaño real antes de registrarlas. Los archivos están en Cloudinary; los datos de la solicitud y las referencias a esos archivos, en Supabase. No se necesita una carga sin firma ni publicar la clave secreta en Expo.
- **SMTP:** continúa pendiente. Configura `SMTP_*` y `EMAIL_FROM` cuando dispongas del servicio.
- **Avisos legales:** publica los textos definitivos y configura `TERMS_URL`, `PRIVACY_URL` y `CONSENT_VERSION`, además de las URL públicas equivalentes en la app. Mientras falten, los borradores se guardan, pero el envío final está deshabilitado. Las referencias deben autorizar compartir sus datos.
- **Webhook público:** el receptor está implementado y sus firmas se probaron, pero aún no hay una URL pública de esta API. Tras desplegar, registra `https://TU_API/webhooks/clerk` en Clerk para `user.created`, `user.updated` y `user.deleted`; coloca la clave de ese endpoint en `CLERK_WEBHOOK_SIGNING_SECRET`. No uses una clave inventada ni la clave secreta general como firma.
- **Producción:** esta configuración utiliza la instancia de desarrollo de Clerk. No se desplegó la API ni la PWA. Antes de desplegar, configura una instancia de producción, HTTPS, los dominios permitidos y una política de conservación/eliminación de documentos.

El primer inicio de sesión no depende del webhook: sincroniza el usuario directamente desde Clerk. Mientras no exista el webhook público, los cambios externos pueden reconciliarse manualmente:

```powershell
node scripts/reconcile-users.js
```

Los cambios de estado y sus avisos se registran en `Outbox`. El servidor procesa esa cola cada minuto. Sin SMTP, los correos quedan pendientes. Ejecuta **un solo servidor/worker** en esta versión; la cola puede reenviar un correo si el proceso termina justo después de enviarlo. Para reintentar manualmente con el servidor detenido: `npm run jobs:run`. Revisa registros con 20 intentos para investigar fallos persistentes.

## Validación

```powershell
npm test
npx prisma validate
node scripts/check-database.js
node scripts/check-cloudinary.js
```

Las pruebas cubren asignación segura de roles, correo principal verificado, cuentas desactivadas, permisos de prestadores, vigencia de MFA, validación del borrador, transiciones concurrentes y firmas/deduplicación de webhooks. No crean usuarios reales.

Opcionalmente, `node scripts/check-cloudinary.js --upload-test` comprueba también la carga autenticada con una imagen sintética y la elimina al terminar. No utiliza documentos personales ni crea registros de prestadores.

La comprobación de base de datos prueba las relaciones y los permisos reales dentro de una transacción que siempre se revierte. También se verificó que las nueve tablas tengan RLS y nieguen el acceso a `anon` y `authenticated`; los asesores de seguridad de Supabase no reportaron incidencias en esta revisión.
