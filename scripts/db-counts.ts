/**
 * Print row counts for every Medora table (Phase 8 verification).
 * Run through the tunnel runner so DATABASE_URL stays out of logs:
 *   python3 ~/workspace/custom-connectors/custom.neon/bin/run_with_local_db.py \
 *     fancy-dream-32677208 neondb neondb_owner 15434 -- \
 *     ./node_modules/.bin/tsx scripts/db-counts.ts
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const counts = {
    cities: await prisma.city.count(),
    insurances: await prisma.insurance.count(),
    specialties: await prisma.specialty.count(),
    clinics: await prisma.clinic.count(),
    doctors: await prisma.doctor.count(),
    users: await prisma.user.count(),
    otpChallenges: await prisma.otpChallenge.count(),
    appointments: await prisma.appointment.count(),
    paymentIntents: await prisma.paymentIntent.count(),
    ledgerEntries: await prisma.ledgerEntry.count(),
    plans: await prisma.subscriptionPlan.count(),
    subscriptions: await prisma.clinicSubscription.count(),
    profiles: await prisma.patientProfile.count(),
    documents: await prisma.medicalDocument.count(),
    prescriptions: await prisma.prescription.count(),
    notifications: await prisma.notification.count(),
    visitRooms: await prisma.visitRoom.count(),
    chatMessages: await prisma.chatMessage.count(),
  };
  console.log("NEON ROW COUNTS:", JSON.stringify(counts, null, 2));
  const paid = await prisma.appointment.findMany({
    where: { paymentStatus: { in: ["paid", "refunded"] } },
    select: { id: true, status: true, paymentStatus: true },
  });
  console.log("PAID/REFUNDED APPOINTMENTS:", JSON.stringify(paid));
  const ledger = await prisma.ledgerEntry.findMany({
    select: { kind: true, status: true, idempotencyKey: true },
  });
  console.log("LEDGER:", JSON.stringify(ledger));
}

main()
  .catch((error: unknown) => {
    console.error("db-counts failed:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
