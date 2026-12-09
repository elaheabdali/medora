import { NextResponse } from "next/server";
import { appointmentStore, type Appointment } from "@/lib/booking";
import { recordStore } from "@/lib/patient";
import { ensureVisitSeed } from "@/lib/patient-seed";
import { getClinic, getDoctor, getSpecialty } from "@/lib/seed";
import {
  assertOnline,
  roomSideFor,
  roomWindow,
  toRoomView,
  visitRoomStore,
  VisitError,
  type RoomSide,
  type VisitErrorCode,
} from "@/lib/visit";
import { findUserById, type User } from "@/lib/users";
import { getSession } from "./auth";

/**
 * Shared helpers for the Phase 7 visit-room API routes.
 *
 * Every room route resolves the caller the same way, in this order:
 * session (401 when absent) → user record → appointment (404 when
 * unknown) → online-only (409 `not_online`) → party check (403
 * `not_owner` / `forbidden` for anyone who is not the appointment's
 * own patient or own doctor). Identity and scope always come from the
 * verified session + the appointment record — a patientId, doctorId or
 * clinicId in the request is never read, let alone trusted.
 */

const VISIT_ERROR_STATUS: Record<VisitErrorCode, number> = {
  not_found: 404,
  not_owner: 403,
  forbidden: 403,
  not_online: 409,
  wrong_state: 409,
  too_early: 409,
  invalid_message: 400,
};

/** The VisitError code of an error, however it was thrown (see booking-api). */
export function visitErrorCode(error: unknown): VisitErrorCode | undefined {
  if (error instanceof VisitError) return error.code;
  if (error instanceof Error && error.name === "VisitError") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code in VISIT_ERROR_STATUS) return code as VisitErrorCode;
  }
  return undefined;
}

export function visitErrorResponse(error: unknown): NextResponse | undefined {
  const code = visitErrorCode(error);
  if (code) return NextResponse.json({ error: code }, { status: VISIT_ERROR_STATUS[code] });
  return undefined;
}

export interface RoomContext {
  user: User;
  side: RoomSide;
  appointment: Appointment;
}

/** Resolve session + appointment + party for a room route. */
export async function requireRoomParty(appointmentId: string): Promise<RoomContext | { response: NextResponse }> {
  const session = await getSession();
  if (!session) return { response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  const user = findUserById(session.userId);
  if (!user) return { response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  // The demo's imminent online visit exists before any room lookup.
  ensureVisitSeed();
  const appointment = appointmentStore.getById(appointmentId);
  if (!appointment) return { response: NextResponse.json({ error: "not_found" }, { status: 404 }) };
  try {
    assertOnline(appointment);
    const side = roomSideFor(user, appointment);
    return { user, side, appointment };
  } catch (error) {
    const response = visitErrorResponse(error);
    if (response) return { response };
    throw error;
  }
}

/** Appointment presentation for the room UI (names resolved server-side). */
export function presentRoomAppointment(appointment: Appointment) {
  const doctor = getDoctor(appointment.doctorId);
  const patient = findUserById(appointment.patientId);
  return {
    id: appointment.id,
    patientId: appointment.patientId,
    patientName: patient?.name ?? { fa: appointment.patientId, en: appointment.patientId },
    doctorId: appointment.doctorId,
    doctorName: doctor?.name ?? { fa: "", en: "" },
    specialty: doctor ? getSpecialty(doctor.specialtyId).name : { fa: "", en: "" },
    clinicId: appointment.clinicId,
    clinicName: doctor ? getClinic(doctor.clinicId).name : { fa: "", en: "" },
    date: appointment.dateKey,
    time: appointment.time,
    visitType: appointment.visitType,
    status: appointment.status,
  };
}

/** The full room payload: appointment + caller side + window + room view. */
export function presentRoom(ctx: RoomContext) {
  const room = visitRoomStore.ensure(ctx.appointment.id);
  // A visit already in progress reports an open window even past the
  // slot end, so the UI keeps showing the live room instead of the
  // closed screen (the window gates starting a visit — see lib/visit.ts).
  // Only while the appointment is still open: a completed or cancelled
  // appointment reports closed regardless of room state.
  const inProgress =
    (room.status === "waiting" || room.status === "live") &&
    ctx.appointment.status !== "completed" &&
    ctx.appointment.status !== "cancelled";
  const window = inProgress ? "open" : roomWindow(ctx.appointment);
  return {
    appointment: presentRoomAppointment(ctx.appointment),
    side: ctx.side,
    window,
    room: toRoomView(room),
  };
}

/** The post-visit summary payload (parties only — resolve ctx first). */
export function presentSummary(ctx: RoomContext) {
  const room = visitRoomStore.ensure(ctx.appointment.id);
  const view = toRoomView(room);
  return {
    appointment: presentRoomAppointment(ctx.appointment),
    side: ctx.side,
    status: room.status,
    liveAt: room.liveAt ?? null,
    endedAt: room.endedAt ?? null,
    durationMs: view.durationMs ?? null,
    messages: view.messages,
    // The prescription the doctor wrote through the Phase 5 completion
    // path (the same record the patient reads in their medical record).
    prescription: recordStore.byAppointment(ctx.appointment.id) ?? null,
    appointmentStatus: ctx.appointment.status,
  };
}
