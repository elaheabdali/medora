-- CreateTable
CREATE TABLE "doctor_reviews" (
    "id" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT NOT NULL DEFAULT '',
    "createdAt" BIGINT NOT NULL,

    CONSTRAINT "doctor_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "doctor_reviews_appointmentId_key" ON "doctor_reviews"("appointmentId");

-- CreateIndex
CREATE INDEX "doctor_reviews_doctorId_createdAt_idx" ON "doctor_reviews"("doctorId", "createdAt");

-- CreateIndex
CREATE INDEX "doctor_reviews_patientId_idx" ON "doctor_reviews"("patientId");

-- CreateTable
CREATE TABLE "waitlist_entries" (
    "id" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "dateKey" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" BIGINT NOT NULL,
    "notifiedAt" BIGINT,

    CONSTRAINT "waitlist_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "waitlist_entries_doctorId_dateKey_idx" ON "waitlist_entries"("doctorId", "dateKey");

-- CreateIndex
CREATE INDEX "waitlist_entries_patientId_idx" ON "waitlist_entries"("patientId");
