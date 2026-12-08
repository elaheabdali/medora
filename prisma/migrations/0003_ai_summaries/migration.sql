-- CreateTable
CREATE TABLE "ai_visit_summaries" (
    "id" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "complaintFa" TEXT NOT NULL,
    "complaintEn" TEXT NOT NULL,
    "findingsFa" TEXT NOT NULL,
    "findingsEn" TEXT NOT NULL,
    "recommendationsFa" TEXT NOT NULL,
    "recommendationsEn" TEXT NOT NULL,
    "prescriptionFa" TEXT,
    "prescriptionEn" TEXT,
    "provider" TEXT NOT NULL,
    "createdAt" BIGINT NOT NULL,

    CONSTRAINT "ai_visit_summaries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_visit_summaries_appointmentId_key" ON "ai_visit_summaries"("appointmentId");

-- CreateIndex
CREATE INDEX "ai_visit_summaries_patientId_idx" ON "ai_visit_summaries"("patientId");
