-- OficioCita: citas, reseñas y notificaciones push.
-- Se aplica DESPUÉS de migrations/202610260001_auth_profiles.sql. Es idempotente:
--   supabase db query --remote=<project-ref> -f supabase/schema.sql
-- Reemplaza a la antigua migración 202610280001 (tabla "Appointment"), que nunca se aplicó.

-- Aceptación de términos y aviso de privacidad
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "legalAcceptedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "legalVersion" TEXT;

-- Promedio de reseñas (lo recalcula la API)
ALTER TABLE "ProviderProfile" ADD COLUMN IF NOT EXISTS "ratingAverage" DOUBLE PRECISION;
ALTER TABLE "ProviderProfile" ADD COLUMN IF NOT EXISTS "reviewCount" INTEGER NOT NULL DEFAULT 0;

DO $$ BEGIN
  CREATE TYPE "AppointmentStatus" AS ENUM ('pendiente', 'confirmada', 'rechazada', 'cancelada', 'completada');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Folio legible: OC-0101, OC-0102…
CREATE SEQUENCE IF NOT EXISTS citas_folio_seq START 101;

CREATE TABLE IF NOT EXISTS "citas" (
    "id" TEXT PRIMARY KEY,
    "folio" TEXT NOT NULL UNIQUE DEFAULT ('OC-' || lpad(nextval('citas_folio_seq')::text, 4, '0')),
    "clientId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "providerId" TEXT NOT NULL REFERENCES "ProviderProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "service" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "status" "AppointmentStatus" NOT NULL DEFAULT 'pendiente',
    "statusReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS "citas_clientId_scheduledAt_idx" ON "citas"("clientId", "scheduledAt");
CREATE INDEX IF NOT EXISTS "citas_providerId_scheduledAt_idx" ON "citas"("providerId", "scheduledAt");

CREATE TABLE IF NOT EXISTS "resenas" (
    "id" TEXT PRIMARY KEY,
    "appointmentId" TEXT NOT NULL UNIQUE REFERENCES "citas"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "providerId" TEXT NOT NULL REFERENCES "ProviderProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "authorId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "rating" INTEGER NOT NULL CHECK ("rating" BETWEEN 1 AND 5),
    "comment" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "resenas_providerId_createdAt_idx" ON "resenas"("providerId", "createdAt");
CREATE INDEX IF NOT EXISTS "resenas_authorId_idx" ON "resenas"("authorId");

CREATE TABLE IF NOT EXISTS "suscripciones_push" (
    "id" TEXT PRIMARY KEY,
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "endpoint" TEXT NOT NULL UNIQUE,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "suscripciones_push_userId_idx" ON "suscripciones_push"("userId");

-- Solo la API accede a los datos: nada para anon/authenticated (PostgREST)
DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY['citas', 'resenas', 'suscripciones_push'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
  END LOOP;
END $$;

-- Rol de la API: solo datos, sin permisos de esquema
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oficiocita_api') THEN
    GRANT USAGE ON SCHEMA public TO oficiocita_api;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO oficiocita_api;
    GRANT USAGE, SELECT ON SEQUENCE citas_folio_seq TO oficiocita_api;
  END IF;
END $$;

-- Con RLS activo, la API solo ve filas si tiene política (igual que "backend_access" en las demás tablas)
DO $$ DECLARE t TEXT; BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oficiocita_api') THEN
    FOREACH t IN ARRAY ARRAY['citas', 'resenas', 'suscripciones_push'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'backend_access') THEN
        EXECUTE format('CREATE POLICY backend_access ON public.%I FOR ALL TO oficiocita_api USING (true) WITH CHECK (true)', t);
      END IF;
    END LOOP;
  END IF;
END $$;
