import { NextResponse } from "next/server";
import { aiSummaryStore } from "@/lib/ai";
import { appointmentStore } from "@/lib/booking";
import { documentStore, recordStore, toDocumentMeta } from "@/lib/patient";
import { ensurePatientSeed } from "@/lib/patient-seed";
import { getClinic, getDoctor, getSpecialty } from "@/lib/seed";
import { requirePatient } from "@/server/booking-api";

/**
 * Medical record API.
 * GET — the signed-in patient's visit history: past appointments from
 * the real booking store, each with its prescription (when one was
 * issued) and its attached documents (metadata only). Everything is
 * filtered by the session's patient id — another patient's record is
 * unreachable through this route by construction.
 */
export async function GET() {
  const auth = await requirePatient();
  if ("response" in auth) return auth.response;
  ensurePatientSeed();
  const now = new Date();
  const visits = appointmentStore
    .listForPatient(auth.user.id)
    .filter((a) => a.status === "completed" || a.status === "cancelled")
    .filter((a) => {
      // History = visits whose slot has passed (completed/cancelled).
      const when = new Date(`${a.dateKey}T${a.time}:00`);
      return !Number.isNaN(when.getTime()) && when <= now || a.status === "completed";
    })
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.time.localeCompare(a.time))
    .map((a) => {
      const doctor = getDoctor(a.doctorId);
      const prescription = recordStore.forAppointment(auth.user.id, a.id);
      // Phase 9: the AI visit summary lives next to the prescription.
      const aiSummary = aiSummaryStore.forAppointment(auth.user.id, a.id);
      return {
        appointment: {
          id: a.id,
          doctorId: a.doctorId,
          clinicId: a.clinicId,
          date: a.dateKey,
          time: a.time,
          visitType: a.visitType,
          status: a.status,
          doctorName: doctor?.name ?? { fa: "", en: "" },
          specialty: doctor ? getSpecialty(doctor.specialtyId).name : { fa: "", en: "" },
          clinicName: doctor ? getClinic(doctor.clinicId).name : { fa: "", en: "" },
        },
        prescription: prescription ?? null,
        aiSummary: aiSummary ? { content: aiSummary.content, provider: aiSummary.provider } : null,
        documents: documentStore.listForAppointment(auth.user.id, a.id).map(toDocumentMeta),
      };
    });
  return NextResponse.json({ visits });
}
