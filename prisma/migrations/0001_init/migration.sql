-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "cities" (
    "id" TEXT NOT NULL,
    "nameFa" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,

    CONSTRAINT "cities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insurances" (
    "id" TEXT NOT NULL,
    "nameFa" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,

    CONSTRAINT "insurances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "specialties" (
    "id" TEXT NOT NULL,
    "nameFa" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "icon" TEXT NOT NULL,

    CONSTRAINT "specialties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinics" (
    "id" TEXT NOT NULL,
    "nameFa" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "cityId" TEXT NOT NULL,
    "cityFa" TEXT NOT NULL,
    "cityEn" TEXT NOT NULL,
    "addressFa" TEXT NOT NULL,
    "addressEn" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "rating" DOUBLE PRECISION NOT NULL,
    "insurances" TEXT[],

    CONSTRAINT "clinics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doctors" (
    "id" TEXT NOT NULL,
    "nameFa" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "specialtyId" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "cityId" TEXT NOT NULL,
    "cityFa" TEXT NOT NULL,
    "cityEn" TEXT NOT NULL,
    "insurances" TEXT[],
    "visitTypes" TEXT[],
    "rating" DOUBLE PRECISION NOT NULL,
    "reviewsCount" INTEGER NOT NULL,
    "feeToman" BIGINT NOT NULL,
    "experienceYears" INTEGER NOT NULL,
    "bioFa" TEXT NOT NULL,
    "bioEn" TEXT NOT NULL,
    "photoUrl" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "weeklySchedule" JSONB NOT NULL,
    "bookedSeed" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "doctors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "nameFa" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "clinicId" TEXT,
    "doctorId" TEXT,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "otp_challenges" (
    "phone" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" BIGINT NOT NULL,
    "attempts" INTEGER NOT NULL,

    CONSTRAINT "otp_challenges_pkey" PRIMARY KEY ("phone")
);

-- CreateTable
CREATE TABLE "appointments" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "dateKey" TEXT NOT NULL,
    "time" TEXT NOT NULL,
    "visitType" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "feeToman" BIGINT NOT NULL,
    "paymentStatus" TEXT NOT NULL,
    "createdAt" BIGINT NOT NULL,
    "updatedAt" BIGINT NOT NULL,

    CONSTRAINT "appointments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_intents" (
    "id" TEXT NOT NULL,
    "authority" TEXT,
    "payUrl" TEXT,
    "provider" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "payerUserId" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "locale" TEXT NOT NULL,
    "planId" TEXT,
    "quote" JSONB,
    "status" TEXT NOT NULL,
    "gatewayRefId" TEXT,
    "createdAt" BIGINT NOT NULL,
    "updatedAt" BIGINT NOT NULL,

    CONSTRAINT "payment_intents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "patientId" TEXT,
    "amount" BIGINT NOT NULL,
    "status" TEXT NOT NULL,
    "authority" TEXT,
    "gatewayRef" TEXT,
    "memo" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" BIGINT NOT NULL,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_plans" (
    "id" TEXT NOT NULL,
    "nameFa" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "priceToman" BIGINT NOT NULL,
    "doctorCap" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "subscription_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinic_subscriptions" (
    "id" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "periodStart" TEXT NOT NULL,
    "periodEnd" TEXT NOT NULL,
    "autoRenew" BOOLEAN NOT NULL,
    "lastPricePaid" BIGINT NOT NULL,
    "lastIntentId" TEXT,

    CONSTRAINT "clinic_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_profiles" (
    "patientId" TEXT NOT NULL,
    "fullNameFa" TEXT NOT NULL,
    "fullNameEn" TEXT NOT NULL,
    "nationalCode" TEXT,
    "birthDate" TEXT,
    "gender" TEXT,
    "bloodType" TEXT,
    "allergies" TEXT,
    "medicalNotes" TEXT,

    CONSTRAINT "patient_profiles_pkey" PRIMARY KEY ("patientId")
);

-- CreateTable
CREATE TABLE "medical_documents" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "dataUrl" TEXT NOT NULL,
    "appointmentId" TEXT,
    "uploadedAt" BIGINT NOT NULL,

    CONSTRAINT "medical_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prescriptions" (
    "id" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "notesFa" TEXT NOT NULL,
    "notesEn" TEXT NOT NULL,
    "issuedAt" BIGINT NOT NULL,

    CONSTRAINT "prescriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "appointmentId" TEXT,
    "titleFa" TEXT NOT NULL,
    "titleEn" TEXT NOT NULL,
    "bodyFa" TEXT NOT NULL,
    "bodyEn" TEXT NOT NULL,
    "read" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" BIGINT NOT NULL,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visit_rooms" (
    "appointmentId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "patientPresent" BOOLEAN NOT NULL DEFAULT false,
    "doctorPresent" BOOLEAN NOT NULL DEFAULT false,
    "patientJoinedAt" BIGINT,
    "doctorJoinedAt" BIGINT,
    "liveAt" BIGINT,
    "endedAt" BIGINT,

    CONSTRAINT "visit_rooms_pkey" PRIMARY KEY ("appointmentId")
);

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "senderRole" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" BIGINT NOT NULL,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "doctors_clinicId_idx" ON "doctors"("clinicId");

-- CreateIndex
CREATE INDEX "doctors_specialtyId_idx" ON "doctors"("specialtyId");

-- CreateIndex
CREATE UNIQUE INDEX "users_phone_key" ON "users"("phone");

-- CreateIndex
CREATE INDEX "appointments_patientId_idx" ON "appointments"("patientId");

-- CreateIndex
CREATE INDEX "appointments_doctorId_dateKey_idx" ON "appointments"("doctorId", "dateKey");

-- CreateIndex
CREATE INDEX "appointments_clinicId_dateKey_idx" ON "appointments"("clinicId", "dateKey");

-- CreateIndex
CREATE UNIQUE INDEX "payment_intents_authority_key" ON "payment_intents"("authority");

-- CreateIndex
CREATE INDEX "payment_intents_payerUserId_idx" ON "payment_intents"("payerUserId");

-- CreateIndex
CREATE INDEX "payment_intents_refId_idx" ON "payment_intents"("refId");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entries_idempotencyKey_key" ON "ledger_entries"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ledger_entries_clinicId_idx" ON "ledger_entries"("clinicId");

-- CreateIndex
CREATE INDEX "ledger_entries_refId_idx" ON "ledger_entries"("refId");

-- CreateIndex
CREATE UNIQUE INDEX "clinic_subscriptions_clinicId_key" ON "clinic_subscriptions"("clinicId");

-- CreateIndex
CREATE INDEX "medical_documents_patientId_idx" ON "medical_documents"("patientId");

-- CreateIndex
CREATE INDEX "medical_documents_appointmentId_idx" ON "medical_documents"("appointmentId");

-- CreateIndex
CREATE INDEX "prescriptions_patientId_idx" ON "prescriptions"("patientId");

-- CreateIndex
CREATE INDEX "prescriptions_appointmentId_idx" ON "prescriptions"("appointmentId");

-- CreateIndex
CREATE INDEX "notifications_patientId_createdAt_idx" ON "notifications"("patientId", "createdAt");

-- CreateIndex
CREATE INDEX "chat_messages_appointmentId_createdAt_idx" ON "chat_messages"("appointmentId", "createdAt");

-- AddForeignKey
ALTER TABLE "doctors" ADD CONSTRAINT "doctors_specialtyId_fkey" FOREIGN KEY ("specialtyId") REFERENCES "specialties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctors" ADD CONSTRAINT "doctors_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "clinics"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "doctors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinic_subscriptions" ADD CONSTRAINT "clinic_subscriptions_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "visit_rooms"("appointmentId") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Phase 8: the no-overlap invariant as a DB backstop. Only booked and
-- checked_in appointments hold a slot, so the uniqueness is partial:
-- a cancelled/completed row must NOT block re-booking the same slot.
-- (Prisma cannot express partial indexes in the schema; it lives here.)
CREATE UNIQUE INDEX "appointments_no_overlap_idx" ON "appointments"("doctorId", "dateKey", "time") WHERE "status" IN ('booked', 'checked_in');
