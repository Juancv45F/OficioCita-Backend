# OficioCita · API de autenticación y perfiles

Clerk verifica la identidad. PostgreSQL en Supabase es la autoridad para los roles `cliente`, `prestador` y `admin`, así como para la revisión de prestadores. El cliente usa tokens de sesión de Clerk; no recibe credenciales de la base de datos ni claves secretas.

## Desarrollo local

```powershell
npm install
npm run db:generate
npm start
```

La API escucha en `http://localhost:4000`. El archivo `.env` local fue configurado con Clerk y una conexión limitada a Supabase. No lo publiques ni lo subas a Git. `.env.example` enumera las variables sin incluir secretos.

Proyecto Supabase: [OficioCita](https://supabase.com/dashboard/project/hexdpamlcvbnhpkbzzjv). Aplicación Clerk: [OficioCita, desarrollo](https://dashboard.clerk.com/apps/app_3LFV5CJqkH8ANBsxtqLaclmZepf/instances/ins_3LFV57KzTvoCe4PyokVjSeDf6h4).

Las migraciones iniciales ya se aplicaron mediante el plugin de Supabase. El SQL de las tablas está en `supabase/migrations/`. La cuenta `oficiocita_api` tiene acceso a los datos de estas tablas (incluida `Appointment`, desde `202610280001_appointments_legal.sql`), sin permisos para crear bases, roles ni tablas. No uses esta cuenta para ejecutar futuras migraciones: usa el propietario del proyecto desde Supabase. Conserva `ID_HASH_SECRET`; cambiarlo rompe la detección de identificaciones duplicadas.

## Rutas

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
