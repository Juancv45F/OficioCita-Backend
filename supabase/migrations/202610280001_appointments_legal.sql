-- AlterTable: aceptación de términos y aviso de privacidad
ALTER TABLE "User" ADD COLUMN "legalAcceptedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "legalVersion" TEXT;

-- CreateEnum
CREATE TYPE "AppointmentStatus" AS ENUM ('pendiente', 'confirmada', 'rechazada', 'cancelada', 'completada');

-- CreateTable
CREATE TABLE "Appointment" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "status" "AppointmentStatus" NOT NULL DEFAULT 'pendiente',
    "statusReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Appointment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Appointment_clientId_scheduledAt_idx" ON "Appointment"("clientId", "scheduledAt");

-- CreateIndex
CREATE INDEX "Appointment_providerId_scheduledAt_idx" ON "Appointment"("providerId", "scheduledAt");

-- AddForeignKey
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "ProviderProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE public."Appointment" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."Appointment" FROM anon, authenticated;

-- La API solo manipula datos; las migraciones las corre el propietario del proyecto.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."Appointment" TO oficiocita_api;
