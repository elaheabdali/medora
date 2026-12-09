import { parseDateKey, slotDateTime, weekdayOfKey } from "./dates";
import { getDoctor } from "./seed";
import type { Appointment } from "./booking";
import type { User } from "./users";

/**
 * Telehealth visit room (Phase 7).
 *
 * A room belongs to exactly one ONLINE appointment and has exactly two
 * parties: the appointment's own patient and its own doctor. Everything
 * about access is derived from the appointment record + the signed-in
 * user record — never from client input — extending the Phase 2 tenant
 * guarantees to the room, its chat and its summary:
 *
 * - a different patient, a different doctor (same clinic or foreign),
 *   a secretary and the platform admin are all rejected (`not_owner` /
 *   `forbidden`) on every room operation;
 * - an in-person appointment has no room at all (`not_online`).
 *
 * State machine (validated on every transition):
 *
 *   scheduled ──first party joins──▶ waiting ──second party joins──▶ live
 *      ▲                                │                             │
 *      └──── last present party leaves ┘                             │
 *      live ──a party leaves──▶ waiting (presence only; the first     │
 *      live timestamp is kept)                                       │
 *      live ──doctor ends──▶ ended                                   │
 *
 * A room can only be ENDED from `live`, and only by the doctor — a
 * visit that never happened cannot be wrapped up as if it had.
 * Leaving is presence, not lifecycle: it never ends the visit.
 *
 * Join window: the room opens JOIN_EARLY_MINUTES before the slot start
 * and stays open until the slot ends (start + the doctor's slot length
 * for that weekday). A visit that already started stays enterable past
 * the slot end — the window gates *starting* a visit, not reconnecting
 * to one in progress. The appointment lifecycle (completed/cancelled,
 * owned by the booking/staff layers) closes the room regardless;
 * ending the call does NOT complete the visit; the doctor completes
 * it, with the prescription, through the Phase 5 path, offered right
 * on the room's end screen.
 *
 * Video is SIMULATED, honestly labelled in the UI ("Simulated demo
 * call"): there is no WebRTC and no media server in this phase. What
 * is real is the room state, presence, the call timer, the device-check
 * preview (local getUserMedia, never uploaded) and the chat — text
 * messages between the two parties, validated, persisted in the room
 * store and delivered live over a room-scoped SSE stream (the Phase 4
 * SSE pattern, narrowed to one room's two subscribers).
 *
 * Like every store in the demo data layer, the room store is in-memory
 * and pinned to `globalThis` (single instance across Next.js module
 * layers); Phase 8 replaces it with the database.
 */

export const JOIN_EARLY_MINUTES = 15;
export const MAX_CHAT_CHARS = 1000;

/**
 * Fallback slot length (minutes) when the doctor's schedule for the
 * appointment's weekday cannot be resolved (unknown doctor, day off,
 * bad date key). 30 matches the seed and the default weekly schedule
 * (see lib/schedule.ts `defaultWeeklySchedule`).
 */
export const DEFAULT_SLOT_MINUTES = 30;

/**
 * The slot length of the appointment's doctor on the appointment's
 * weekday — the real duration of the visit. Falls back to
 * DEFAULT_SLOT_MINUTES when it cannot be resolved.
 */
export function slotMinutesFor(appointment: Appointment): number {
  const weekday = weekdayOfKey(appointment.dateKey);
  const schedule =
    weekday === undefined
      ? undefined
      : getDoctor(appointment.doctorId)?.weeklySchedule.find((s) => s.weekday === weekday);
  return schedule?.slotMinutes ?? DEFAULT_SLOT_MINUTES;
}

export type RoomStatus = "scheduled" | "waiting" | "live" | "ended";
export type RoomSide = "patient" | "doctor";
export type RoomWindow = "before" | "open" | "closed";

export type VisitErrorCode =
  | "not_found"
  | "not_owner"
  | "forbidden"
  | "not_online"
  | "wrong_state"
  | "too_early"
  | "invalid_message";

export class VisitError extends Error {
  readonly code: VisitErrorCode;
  constructor(code: VisitErrorCode, message?: string) {
    super(message ?? code);
    this.name = "VisitError";
    this.code = code;
  }
}

export interface ChatMessage {
  id: string;
  appointmentId: string;
  senderId: string;
  senderRole: RoomSide;
  text: string;
  createdAt: number;
}

export interface VisitRoom {
  appointmentId: string;
  status: RoomStatus;
  patientPresent: boolean;
  doctorPresent: boolean;
  patientJoinedAt?: number;
  doctorJoinedAt?: number;
  /** First moment both parties were present; the call timer's start. */
  liveAt?: number;
  endedAt?: number;
  messages: ChatMessage[];
}

export type RoomEvent =
  | { type: "room"; room: RoomView }
  | { type: "message"; message: ChatMessage; room: RoomView };

/** The room as the API presents it (a copy — callers never alias the store). */
export interface RoomView extends Omit<VisitRoom, "messages"> {
  messages: ChatMessage[];
  /** Milliseconds between going live and ending; only once ended. */
  durationMs?: number;
}

export function toRoomView(room: VisitRoom): RoomView {
  return {
    ...room,
    messages: room.messages.map((m) => ({ ...m })),
    durationMs:
      room.status === "ended" && room.liveAt !== undefined && room.endedAt !== undefined
        ? Math.max(0, room.endedAt - room.liveAt)
        : undefined,
  };
}

/* ------------------------------------------------------------------ */
/* Access + window (pure — the API layer adds session handling)        */
/* ------------------------------------------------------------------ */

/**
 * Which side of the room is this user? Throws for everyone else:
 * - patient: only the appointment's own patient (`not_owner`);
 * - doctor: only the appointment's own doctor — a different doctor of
 *   the same clinic is `not_owner`, a doctor of another clinic too
 *   (their clinicId cannot match the appointment's tenant);
 * - secretary/admin: `forbidden` (they are never a visit party).
 */
export function roomSideFor(user: User, appointment: Appointment): RoomSide {
  if (user.role === "patient") {
    if (appointment.patientId !== user.id) {
      throw new VisitError("not_owner", `Appointment ${appointment.id} belongs to another patient`);
    }
    return "patient";
  }
  if (user.role === "doctor") {
    if (appointment.doctorId !== user.doctorId || appointment.clinicId !== user.clinicId) {
      throw new VisitError("not_owner", `Appointment ${appointment.id} belongs to another doctor`);
    }
    return "doctor";
  }
  throw new VisitError("forbidden", `Role ${user.role} is never a visit party`);
}

/** The room exists only for online appointments. */
export function assertOnline(appointment: Appointment): void {
  if (appointment.visitType !== "online") {
    throw new VisitError("not_online", `Appointment ${appointment.id} is an in-person visit`);
  }
}

/**
 * Where is the appointment in its join window?
 * - closed: the visit lifecycle already resolved it (completed/cancelled),
 *   or the slot has ended;
 * - before: the slot starts more than JOIN_EARLY_MINUTES from now;
 * - open: from JOIN_EARLY_MINUTES before the slot start until the slot
 *   ends (start + `slotMinutes`, the doctor's slot length for that
 *   weekday — resolved from the doctor's schedule when omitted).
 * Slot times are Tehran wall-clock times (see lib/dates.ts).
 */
export function roomWindow(
  appointment: Appointment,
  now: Date = new Date(),
  slotMinutes: number = slotMinutesFor(appointment),
): RoomWindow {
  if (appointment.status === "completed" || appointment.status === "cancelled") return "closed";
  const day = parseDateKey(appointment.dateKey);
  if (!day) return "closed";
  const start = slotDateTime(day, appointment.time).getTime();
  const opensAt = start - JOIN_EARLY_MINUTES * 60_000;
  const endsAt = start + slotMinutes * 60_000;
  if (now.getTime() < opensAt) return "before";
  if (now.getTime() > endsAt) return "closed";
  return "open";
}

/**
 * Why a room is closed, when it is: the appointment lifecycle already
 * resolved it (`resolved` — completed/cancelled) or its slot has ended
 * (`slot_ended`) while the appointment is still open. Undefined while
 * the window is before/open — the room page shows the closed screen
 * only for "closed", so the reason is only meaningful there. The room
 * already knows which it is (see `roomWindow`); surfacing the reason
 * keeps the UI from blaming a completed/cancelled visit when only the
 * time has passed.
 */
export type RoomClosedReason = "resolved" | "slot_ended";

export function roomClosedReason(
  appointment: Appointment,
  now: Date = new Date(),
  slotMinutes: number = slotMinutesFor(appointment),
): RoomClosedReason | undefined {
  if (roomWindow(appointment, now, slotMinutes) !== "closed") return undefined;
  return appointment.status === "completed" || appointment.status === "cancelled"
    ? "resolved"
    : "slot_ended";
}

/**
 * The window the room page reports for an appointment: the plain
 * window, except a visit already in progress (waiting/live) stays open
 * past the slot end — the window gates *starting* a visit, not
 * reconnecting to one in progress. Only while the appointment is still
 * open: a completed or cancelled appointment reports closed regardless
 * of room state. (Was inline in server/visit-api.ts `presentRoom`;
 * shared so the appointments list shows the same joinability the room
 * page enforces.)
 */
export function effectiveRoomWindow(
  appointment: Appointment,
  now: Date = new Date(),
  slotMinutes?: number,
): RoomWindow {
  const room = visitRoomStore.get(appointment.id);
  const inProgress =
    room !== undefined &&
    (room.status === "waiting" || room.status === "live") &&
    appointment.status !== "completed" &&
    appointment.status !== "cancelled";
  return inProgress ? "open" : roomWindow(appointment, now, slotMinutes ?? slotMinutesFor(appointment));
}

/** Validate chat text; returns the trimmed text or throws invalid_message. */
export function validateChatText(raw: unknown): string {
  if (typeof raw !== "string") throw new VisitError("invalid_message", "Message text must be a string");
  const text = raw.trim();
  if (text.length === 0) throw new VisitError("invalid_message", "Message text is empty");
  if (text.length > MAX_CHAT_CHARS) {
    throw new VisitError("invalid_message", `Message text exceeds ${MAX_CHAT_CHARS} characters`);
  }
  return text;
}

/* ------------------------------------------------------------------ */
/* The room store                                                      */
/* ------------------------------------------------------------------ */

type RoomListener = (event: RoomEvent) => void;

let messageCounter = 0;

export class VisitRoomStore {
  private rooms = new Map<string, VisitRoom>();
  private listeners = new Map<string, Set<RoomListener>>();

  /** Phase 8 write-through hook (see lib/booking.ts). */
  onWrite?: () => void;

  private changed(): void {
    this.onWrite?.();
  }

  /**
   * Hydration path (Phase 8): load a room verbatim (including its
   * transcript), exactly once per appointment.
   */
  restore(room: VisitRoom): void {
    if (!this.rooms.has(room.appointmentId)) {
      this.rooms.set(room.appointmentId, { ...room, messages: room.messages.map((m) => ({ ...m })) });
    }
  }

  /** All rooms (hydration/persistence read path). */
  all(): VisitRoom[] {
    return [...this.rooms.values()].map((r) => ({ ...r, messages: r.messages.map((m) => ({ ...m })) }));
  }

  /** The room for an appointment, created lazily in `scheduled`. */
  ensure(appointmentId: string): VisitRoom {
    let room = this.rooms.get(appointmentId);
    if (!room) {
      room = {
        appointmentId,
        status: "scheduled",
        patientPresent: false,
        doctorPresent: false,
        messages: [],
      };
      this.rooms.set(appointmentId, room);
    }
    return room;
  }

  get(appointmentId: string): VisitRoom | undefined {
    return this.rooms.get(appointmentId);
  }

  private emit(room: VisitRoom, event: RoomEvent): void {
    for (const listener of this.listeners.get(room.appointmentId) ?? []) {
      try {
        listener(event);
      } catch {
        // A broken subscriber must never break a producer.
      }
    }
  }

  private emitRoom(room: VisitRoom): void {
    this.emit(room, { type: "room", room: toRoomView(room) });
  }

  /**
   * Join the room on one side. The window is enforced here (not just in
   * the UI): before the window → `too_early`; a resolved appointment or
   * a slot that already ended → `wrong_state`. A visit that already
   * started (waiting/live) stays joinable past the slot end, so a
   * dropped party can reconnect and a long call is never cut off
   * mid-visit — but only while the appointment is still open: once it
   * is completed or cancelled the lifecycle closes the room regardless
   * of room state. Re-joining with the same side is an idempotent
   * reconnect. Returns the room and whether THIS join took it live, so
   * the caller can notify exactly once.
   */
  join(
    appointment: Appointment,
    side: RoomSide,
    now: Date = new Date(),
    slotMinutes?: number,
  ): { room: VisitRoom; wentLive: boolean } {
    const room = this.ensure(appointment.id);
    if (room.status === "ended") {
      throw new VisitError("wrong_state", `Room for appointment ${appointment.id} has ended`);
    }
    const resolved = appointment.status === "completed" || appointment.status === "cancelled";
    const inProgress = (room.status === "waiting" || room.status === "live") && !resolved;
    if (!inProgress) {
      const window = roomWindow(appointment, now, slotMinutes ?? slotMinutesFor(appointment));
      if (window === "before") {
        throw new VisitError("too_early", `Room for appointment ${appointment.id} opens ${JOIN_EARLY_MINUTES} minutes before the slot`);
      }
      if (window === "closed") {
        throw new VisitError(
          "wrong_state",
          resolved
            ? `Appointment ${appointment.id} is ${appointment.status}`
            : `The slot for appointment ${appointment.id} has ended`,
        );
      }
    }
    const presentKey = side === "patient" ? "patientPresent" : "doctorPresent";
    const joinedKey = side === "patient" ? "patientJoinedAt" : "doctorJoinedAt";
    if (room[presentKey]) return { room, wentLive: false };
    room[presentKey] = true;
    room[joinedKey] = now.getTime();
    let wentLive = false;
    if (room.patientPresent && room.doctorPresent) {
      room.status = "live";
      if (room.liveAt === undefined) room.liveAt = now.getTime();
      wentLive = true;
    } else {
      room.status = "waiting";
    }
    this.emitRoom(room);
    this.changed();
    return { room, wentLive };
  }

  /**
   * Leave the room: presence only. A live room drops back to `waiting`
   * (the original liveAt is kept — the call happened; the timer in the
   * summary measures first-live → end). The last party leaving a
   * waiting room returns it to `scheduled`. Leaving an ended room or a
   * room the side is not in is a no-op view of the current state.
   */
  leave(appointmentId: string, side: RoomSide): VisitRoom {
    const room = this.ensure(appointmentId);
    if (room.status === "ended") return room;
    if (side === "patient") room.patientPresent = false;
    else room.doctorPresent = false;
    if (!room.patientPresent && !room.doctorPresent) room.status = "scheduled";
    else if (room.status === "live") room.status = "waiting";
    this.emitRoom(room);
    this.changed();
    return room;
  }

  /**
   * End the visit (doctor only — enforced by the caller via the side).
   * Only a LIVE room can end: a room that never went live has no visit
   * to wrap up (`wrong_state`).
   */
  end(appointmentId: string, now: Date = new Date()): VisitRoom {
    const room = this.ensure(appointmentId);
    if (room.status === "ended") {
      throw new VisitError("wrong_state", `Room for appointment ${appointmentId} has already ended`);
    }
    if (room.status !== "live") {
      throw new VisitError("wrong_state", `Room for appointment ${appointmentId} never went live`);
    }
    room.status = "ended";
    room.endedAt = now.getTime();
    this.emitRoom(room);
    this.changed();
    return room;
  }

  /**
   * Post a chat message. Chat is part of the visit encounter: it is
   * open while the room is `waiting` or `live` (the parties are
   * gathering / talking) and closed before anyone arrives and after
   * the visit ends — the transcript stays readable via the summary.
   */
  postMessage(appointmentId: string, sender: { id: string; role: RoomSide }, rawText: unknown, now: Date = new Date()): ChatMessage {
    const text = validateChatText(rawText);
    const room = this.ensure(appointmentId);
    if (room.status !== "waiting" && room.status !== "live") {
      throw new VisitError("wrong_state", `Chat is not open while the room is ${room.status}`);
    }
    messageCounter += 1;
    const message: ChatMessage = {
      id: `msg-${Date.now().toString(36)}-${messageCounter}`,
      appointmentId,
      senderId: sender.id,
      senderRole: sender.role,
      text,
      createdAt: now.getTime(),
    };
    room.messages.push(message);
    this.emit(room, { type: "message", message, room: toRoomView(room) });
    this.changed();
    return message;
  }

  /** Subscribe to one room's live events; returns an unsubscribe fn. */
  subscribe(appointmentId: string, listener: RoomListener): () => void {
    let set = this.listeners.get(appointmentId);
    if (!set) {
      set = new Set();
      this.listeners.set(appointmentId, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(appointmentId);
    };
  }
}

const visitGlobal = globalThis as unknown as { __medoraVisitRooms?: VisitRoomStore };
export const visitRoomStore: VisitRoomStore = (visitGlobal.__medoraVisitRooms ??= new VisitRoomStore());
