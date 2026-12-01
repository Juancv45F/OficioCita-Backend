-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('cliente', 'prestador', 'admin');

-- CreateEnum
CREATE TYPE "ProviderStatus" AS ENUM ('pendiente_documentos', 'en_revision', 'requiere_correcciones', 'verificado', 'rechazado', 'suspendido');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "clerkId" TEXT NOT NULL,
    "email" TEXT,
    "firstName" TEXT,
    "lastName" TEXT,
    "avatarUrl" TEXT,
    "role" "Role" NOT NULL DEFAULT 'cliente',
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "legalFirstName" TEXT,
    "legalLastName" TEXT,
    "birthDate" TIMESTAMP(3),
    "idType" TEXT,
    "idNumberHash" TEXT,
    "idNumberLast4" TEXT,
    "phone" TEXT,
    "phoneVerifiedAt" TIMESTAMP(3),
    "address" TEXT,
    "city" TEXT,
    "postalCode" TEXT,
    "emergencyContact" JSONB,
    "trades" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "yearsExperience" INTEGER,
    "bio" TEXT,
    "coverage" JSONB,
    "rates" JSONB,
    "availability" JSONB,
    "taxId" TEXT,
    "status" "ProviderStatus" NOT NULL DEFAULT 'pendiente_documentos',
    "statusReason" TEXT,
    "submittedAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "reviewedById" TEXT,

    CONSTRAINT "ProviderProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderDocument" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "publicId" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pendiente',
    "note" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProviderDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderReference" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "relationship" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "contactedAt" TIMESTAMP(3),
    "result" TEXT,

    CONSTRAINT "ProviderReference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewLog" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReviewLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConsentLog" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "userAgent" TEXT NOT NULL,
    "consent" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsentLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentAccessLog" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentAccessLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClerkEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClerkEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Outbox" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "Outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_clerkId_key" ON "User"("clerkId");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderProfile_userId_key" ON "ProviderProfile"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderProfile_idNumberHash_key" ON "ProviderProfile"("idNumberHash");

-- CreateIndex
CREATE INDEX "ProviderProfile_status_submittedAt_idx" ON "ProviderProfile"("status", "submittedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderDocument_publicId_key" ON "ProviderDocument"("publicId");

-- CreateIndex
CREATE INDEX "ProviderDocument_providerId_kind_idx" ON "ProviderDocument"("providerId", "kind");

-- CreateIndex
CREATE INDEX "ProviderReference_providerId_idx" ON "ProviderReference"("providerId");

-- CreateIndex
CREATE INDEX "ReviewLog_providerId_idx" ON "ReviewLog"("providerId");

-- CreateIndex
CREATE INDEX "ConsentLog_providerId_idx" ON "ConsentLog"("providerId");

-- CreateIndex
CREATE INDEX "DocumentAccessLog_documentId_idx" ON "DocumentAccessLog"("documentId");

-- CreateIndex
CREATE INDEX "Outbox_sentAt_createdAt_idx" ON "Outbox"("sentAt", "createdAt");

-- AddForeignKey
ALTER TABLE "ProviderProfile" ADD CONSTRAINT "ProviderProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderDocument" ADD CONSTRAINT "ProviderDocument_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "ProviderProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderReference" ADD CONSTRAINT "ProviderReference_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "ProviderProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewLog" ADD CONSTRAINT "ReviewLog_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "ProviderProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsentLog" ADD CONSTRAINT "ConsentLog_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "ProviderProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentAccessLog" ADD CONSTRAINT "DocumentAccessLog_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "ProviderDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE public."User" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."User" FROM anon, authenticated;
ALTER TABLE public."ProviderProfile" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."ProviderProfile" FROM anon, authenticated;
ALTER TABLE public."ProviderDocument" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."ProviderDocument" FROM anon, authenticated;
ALTER TABLE public."ProviderReference" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."ProviderReference" FROM anon, authenticated;
ALTER TABLE public."ReviewLog" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."ReviewLog" FROM anon, authenticated;
ALTER TABLE public."ConsentLog" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."ConsentLog" FROM anon, authenticated;
ALTER TABLE public."DocumentAccessLog" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."DocumentAccessLog" FROM anon, authenticated;
ALTER TABLE public."ClerkEvent" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."ClerkEvent" FROM anon, authenticated;
ALTER TABLE public."Outbox" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."Outbox" FROM anon, authenticated;