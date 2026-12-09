/**
 * Medora Prisma seed (Phase 8).
 *
 * The source of truth for demo data is the app's own in-memory seed
 * modules (src/lib/seed.ts, src/lib/users.ts, src/lib/subscriptions.ts
 * and src/lib/patient-seed.ts) — this script loads them into memory
 * exactly as the running app does, then upserts every row into Neon.
 * That guarantees the database holds the same demo the app has served
 * since Phase 1: 14 doctors, 8 specialties, 3 clinics, 5 cities,
 * 5 insurers, 4 demo accounts, the patient history (2 completed
 * visits + prescriptions + 1 lab document), the 3 clinic
 * subscriptions (Pars = Clinic auto-renew, Sina = Starter,
 * Mehr = expired on first read) and the imminent online visit.
 *
 * Upserts by id make the script re-runnable: re-seeding refreshes the
 * derived dates (history/visit slots are computed from "now") without
 * duplicating rows. Run: `npm run db:seed` (needs DATABASE_URL).
 */
import { PrismaClient } from "@prisma/client";
import { appointmentStore } from "../src/lib/booking";
import { dateKeyOf } from "../src/lib/dates";
import { documentStore, profileStore, recordStore } from "../src/lib/patient";
import { ensurePatientSeed, ensureVisitSeed } from "../src/lib/patient-seed";
import { CITIES, CLINICS, DOCTORS, INSURANCES, SPECIALTIES } from "../src/lib/seed";
import { seedSubscriptions, SUBSCRIPTION_PLANS, SubscriptionStore } from "../src/lib/subscriptions";
import { USERS } from "../src/lib/users";

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const now = new Date();

  // Reference data (cities, insurers, specialties, clinics, doctors).
  for (const city of CITIES) {
    await prisma.city.upsert({
      where: { id: city.id },
      update: { nameFa: city.name.fa, nameEn: city.name.en },
      create: { id: city.id, nameFa: city.name.fa, nameEn: city.name.en },
    });
  }
  for (const insurance of INSURANCES) {
    await prisma.insurance.upsert({
      where: { id: insurance.id },
      update: { nameFa: insurance.name.fa, nameEn: insurance.name.en },
      create: { id: insurance.id, nameFa: insurance.name.fa, nameEn: insurance.name.en },
    });
  }
  for (const specialty of SPECIALTIES) {
    await prisma.specialty.upsert({
      where: { id: specialty.id },
      update: { nameFa: specialty.name.fa, nameEn: specialty.name.en, icon: specialty.icon },
      create: { id: specialty.id, nameFa: specialty.name.fa, nameEn: specialty.name.en, icon: specialty.icon },
    });
  }
  for (const clinic of CLINICS) {
    await prisma.clinic.upsert({
      where: { id: clinic.id },
      update: {
        nameFa: clinic.name.fa,
        nameEn: clinic.name.en,
        cityId: clinic.cityId,
        cityFa: clinic.city.fa,
        cityEn: clinic.city.en,
        addressFa: clinic.address.fa,
        addressEn: clinic.address.en,
        phone: clinic.phone,
        rating: clinic.rating,
        insurances: clinic.insurances,
      },
      create: {
        id: clinic.id,
        nameFa: clinic.name.fa,
        nameEn: clinic.name.en,
        cityId: clinic.cityId,
        cityFa: clinic.city.fa,
        cityEn: clinic.city.en,
        addressFa: clinic.address.fa,
        addressEn: clinic.address.en,
        phone: clinic.phone,
        rating: clinic.rating,
        insurances: clinic.insurances,
      },
    });
  }
  for (const doctor of DOCTORS) {
    await prisma.doctor.upsert({
      where: { id: doctor.id },
      update: {
        nameFa: doctor.name.fa,
        nameEn: doctor.name.en,
        specialtyId: doctor.specialtyId,
        clinicId: doctor.clinicId,
        cityId: doctor.cityId,
        cityFa: doctor.city.fa,
        cityEn: doctor.city.en,
        insurances: doctor.insurances,
        visitTypes: doctor.visitTypes,
        rating: 0, // vestigial column — the UI reads real review rows (see lib/reviews.ts)
        reviewsCount: 0,
        feeToman: BigInt(doctor.feeToman),
        experienceYears: doctor.experienceYears,
        bioFa: doctor.bio.fa,
        bioEn: doctor.bio.en,
        photoUrl: doctor.photoUrl ?? null,
        active: doctor.active !== false,
        weeklySchedule: doctor.weeklySchedule as unknown as object,
        bookedSeed: doctor.bookedSeed,
      },
      create: {
        id: doctor.id,
        nameFa: doctor.name.fa,
        nameEn: doctor.name.en,
        specialtyId: doctor.specialtyId,
        clinicId: doctor.clinicId,
        cityId: doctor.cityId,
        cityFa: doctor.city.fa,
        cityEn: doctor.city.en,
        insurances: doctor.insurances,
        visitTypes: doctor.visitTypes,
        rating: 0, // vestigial column — the UI reads real review rows (see lib/reviews.ts)
        reviewsCount: 0,
        feeToman: BigInt(doctor.feeToman),
        experienceYears: doctor.experienceYears,
        bioFa: doctor.bio.fa,
        bioEn: doctor.bio.en,
        photoUrl: doctor.photoUrl ?? null,
        active: doctor.active !== false,
        weeklySchedule: doctor.weeklySchedule as unknown as object,
        bookedSeed: doctor.bookedSeed,
      },
    });
  }

  // Demo accounts.
  for (const user of USERS) {
    await prisma.user.upsert({
      where: { id: user.id },
      update: {
        phone: user.phone,
        role: user.role,
        nameFa: user.name.fa,
        nameEn: user.name.en,
        clinicId: user.clinicId ?? null,
        doctorId: user.doctorId ?? null,
      },
      create: {
        id: user.id,
        phone: user.phone,
        role: user.role,
        nameFa: user.name.fa,
        nameEn: user.name.en,
        clinicId: user.clinicId ?? null,
        doctorId: user.doctorId ?? null,
      },
    });
  }

  // Subscription plans + the three seeded clinic subscriptions.
  for (const plan of SUBSCRIPTION_PLANS) {
    await prisma.subscriptionPlan.upsert({
      where: { id: plan.id },
      update: { nameFa: plan.name.fa, nameEn: plan.name.en, priceToman: BigInt(plan.priceToman), doctorCap: plan.doctorCap, active: plan.active },
      create: { id: plan.id, nameFa: plan.name.fa, nameEn: plan.name.en, priceToman: BigInt(plan.priceToman), doctorCap: plan.doctorCap, active: plan.active },
    });
  }
  const subscriptionStore = new SubscriptionStore();
  seedSubscriptions(subscriptionStore, now);
  for (const sub of subscriptionStore.all()) {
    await prisma.clinicSubscription.upsert({
      where: { clinicId: sub.clinicId },
      update: {
        planId: sub.planId,
        status: sub.status,
        periodStart: sub.periodStart,
        periodEnd: sub.periodEnd,
        autoRenew: sub.autoRenew,
        lastPricePaid: BigInt(sub.lastPricePaid),
        lastIntentId: sub.lastIntentId ?? null,
      },
      create: {
        id: sub.id,
        clinicId: sub.clinicId,
        planId: sub.planId,
        status: sub.status,
        periodStart: sub.periodStart,
        periodEnd: sub.periodEnd,
        autoRenew: sub.autoRenew,
        lastPricePaid: BigInt(sub.lastPricePaid),
        lastIntentId: sub.lastIntentId ?? null,
      },
    });
  }

  // Patient history + the imminent online visit, via the app's own
  // seeders (dates derive from "now", exactly as the app does).
  ensurePatientSeed(now);
  ensureVisitSeed(now);
  for (const appointment of appointmentStore.all()) {
    await prisma.appointment.upsert({
      where: { id: appointment.id },
      update: {
        patientId: appointment.patientId,
        doctorId: appointment.doctorId,
        clinicId: appointment.clinicId,
        dateKey: appointment.dateKey,
        time: appointment.time,
        visitType: appointment.visitType,
        status: appointment.status,
        feeToman: BigInt(appointment.feeToman),
        paymentStatus: appointment.paymentStatus,
        createdAt: BigInt(appointment.createdAt),
        updatedAt: BigInt(appointment.updatedAt),
      },
      create: {
        id: appointment.id,
        patientId: appointment.patientId,
        doctorId: appointment.doctorId,
        clinicId: appointment.clinicId,
        dateKey: appointment.dateKey,
        time: appointment.time,
        visitType: appointment.visitType,
        status: appointment.status,
        feeToman: BigInt(appointment.feeToman),
        paymentStatus: appointment.paymentStatus,
        createdAt: BigInt(appointment.createdAt),
        updatedAt: BigInt(appointment.updatedAt),
      },
    });
  }
  for (const profile of [profileStore.get("u_patient")].filter(Boolean)) {
    await prisma.patientProfile.upsert({
      where: { patientId: profile!.patientId },
      update: {
        fullNameFa: profile!.fullName.fa,
        fullNameEn: profile!.fullName.en,
        nationalCode: profile!.nationalCode ?? null,
        birthDate: profile!.birthDate ?? null,
        gender: profile!.gender ?? null,
        bloodType: profile!.bloodType ?? null,
        allergies: profile!.allergies ?? null,
        medicalNotes: profile!.medicalNotes ?? null,
      },
      create: {
        patientId: profile!.patientId,
        fullNameFa: profile!.fullName.fa,
        fullNameEn: profile!.fullName.en,
        nationalCode: profile!.nationalCode ?? null,
        birthDate: profile!.birthDate ?? null,
        gender: profile!.gender ?? null,
        bloodType: profile!.bloodType ?? null,
        allergies: profile!.allergies ?? null,
        medicalNotes: profile!.medicalNotes ?? null,
      },
    });
  }
  for (const rx of recordStore.listForPatient("u_patient")) {
    await prisma.prescription.upsert({
      where: { id: rx.id },
      update: {
        appointmentId: rx.appointmentId,
        patientId: rx.patientId,
        doctorId: rx.doctorId,
        clinicId: rx.clinicId,
        items: rx.items as unknown as object,
        notesFa: rx.notes.fa,
        notesEn: rx.notes.en,
        issuedAt: BigInt(rx.issuedAt),
      },
      create: {
        id: rx.id,
        appointmentId: rx.appointmentId,
        patientId: rx.patientId,
        doctorId: rx.doctorId,
        clinicId: rx.clinicId,
        items: rx.items as unknown as object,
        notesFa: rx.notes.fa,
        notesEn: rx.notes.en,
        issuedAt: BigInt(rx.issuedAt),
      },
    });
  }
  for (const doc of documentStore.listForPatient("u_patient")) {
    await prisma.medicalDocument.upsert({
      where: { id: doc.id },
      update: {
        patientId: doc.patientId,
        kind: doc.kind,
        name: doc.name,
        mime: doc.mime,
        size: doc.size,
        dataUrl: doc.dataUrl,
        appointmentId: doc.appointmentId ?? null,
        uploadedAt: BigInt(doc.uploadedAt),
      },
      create: {
        id: doc.id,
        patientId: doc.patientId,
        kind: doc.kind,
        name: doc.name,
        mime: doc.mime,
        size: doc.size,
        dataUrl: doc.dataUrl,
        appointmentId: doc.appointmentId ?? null,
        uploadedAt: BigInt(doc.uploadedAt),
      },
    });
  }

  const counts = {
    cities: await prisma.city.count(),
    insurances: await prisma.insurance.count(),
    specialties: await prisma.specialty.count(),
    clinics: await prisma.clinic.count(),
    doctors: await prisma.doctor.count(),
    users: await prisma.user.count(),
    plans: await prisma.subscriptionPlan.count(),
    subscriptions: await prisma.clinicSubscription.count(),
    appointments: await prisma.appointment.count(),
    profiles: await prisma.patientProfile.count(),
    prescriptions: await prisma.prescription.count(),
    documents: await prisma.medicalDocument.count(),
  };
  console.log(`Medora seed complete (${dateKeyOf(now)}):`, counts);
}

main()
  .catch((error: unknown) => {
    console.error("Medora seed failed:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
