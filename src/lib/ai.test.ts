import { describe, expect, it } from "vitest";
import {
  AiError,
  aiSummaryStore,
  buildVisitSummary,
  combineUrgency,
  compactText,
  demoAiProvider,
  getAiProvider,
  getSymptom,
  normalizeText,
  runTriage,
  scoreDoctors,
  SYMPTOMS,
  type TriageMessage,
} from "./ai";
import { appointmentStore, type Appointment } from "./booking";
import { reviewStore } from "./reviews";
import { setDoctorActive } from "./seed";

/** Monday 2026-12-07, 05:00 UTC = 08:30 Tehran — Dr. Sara's Monday morning slots are still free. */
const NOW = new Date(Date.UTC(2026, 11, 7, 5, 0, 0));

function user(text: string): TriageMessage {
  return { role: "user", text };
}

describe("normalizeText", () => {
  it("maps Arabic Yeh/Keh to Persian and collapses the ZWNJ", () => {
    expect(normalizeText("دندان‌درد دارم")).toBe("دندان درد دارم");
    expect(normalizeText("درد قفسه سينه")).toBe("درد قفسه سینه");
    expect(normalizeText("  سردرد  شدید ")).toBe("سردرد شدید");
  });

  it("drops the ezafe Yeh after a ZWNJ so «قفسه‌ی سینه» matches «قفسه سینه»", () => {
    // U+200C (ZWNJ) between قفسه and the ezafe ی: the natural Persian
    // spelling of "chest pain". Without this, normalisation leaves a
    // standalone ی token and the red-flag keyword never matches.
    expect(normalizeText("درد قفسه\u200Cی سینه دارم")).toBe("درد قفسه سینه دارم");
    expect(normalizeText("درد قفسه\u200Cی")).toBe("درد قفسه");
  });

  it("drops the ezafe Yeh after a ZWNJ whatever follows it, and after a ZWJ", () => {
    // ZWNJ on both sides of the ezafe ی ("قفسه‌ی‌سینه") and a ZWJ
    // (U+200D) in place of the ZWNJ: the previous word-boundary-only
    // rule missed both, so the red flag never fired.
    expect(normalizeText("درد قفسه\u200Cی\u200Cسینه دارم")).toBe("درد قفسه سینه دارم");
    expect(normalizeText("درد قفسه\u200Dی سینه دارم")).toBe("درد قفسه سینه دارم");
  });
});

describe("compactText", () => {
  it("makes ZWNJ, ZWJ and spaces invisible for matching", () => {
    expect(compactText("دندان‌درد")).toBe("دنداندرد");
    expect(compactText("دندان درد")).toBe("دنداندرد");
    expect(compactText("درد قفسه‌ی سینه")).toBe("دردقفسهسینه");
    expect(compactText("درد قفسه\u200Cی\u200Cسینه")).toBe("دردقفسهسینه");
    expect(compactText("درد قفسه\u200Dی سینه")).toBe("دردقفسهسینه");
  });
});

describe("triage symptom matching", () => {
  it("matches a Persian toothache to dentistry", () => {
    const reply = runTriage({ messages: [user("دندان‌درد دارم"), user("شدید"), user("چند روز است")], locale: "fa", now: NOW });
    expect(reply.done).toBe(true);
    expect(reply.redFlag).toBe(false);
    expect(reply.result?.specialtyId).toBe("dentistry");
    expect(reply.result?.symptomId).toBe("toothache");
    expect(reply.result?.doctors.length).toBe(1);
    expect(reply.result?.doctors[0]?.id).toBe("dr-amir-naderi");
  });

  it("matches English free text to the right specialty", () => {
    const reply = runTriage({ messages: [user("My child has a fever"), user("moderate"), user("since today")], locale: "en", now: NOW });
    expect(reply.done).toBe(true);
    expect(reply.result?.specialtyId).toBe("pediatrics");
    expect(reply.result?.symptomId).toBe("child-fever");
    expect(reply.result?.doctors.every((d) => d.specialtyId === "pediatrics")).toBe(true);
  });

  it("matches Arabic Yeh spellings of the same symptom", () => {
    const reply = runTriage({ messages: [user("درد قفسه سينه دارم")], locale: "fa", now: NOW });
    // Chest pain is a red flag: it short-circuits to emergency advice.
    expect(reply.done).toBe(true);
    expect(reply.redFlag).toBe(true);
  });

  it("matches a ZWNJ-split single-word symptom («سر‌درد» → headache)", () => {
    // The headache keyword is the single word "سردرد". A ZWNJ inside
    // it used to normalise to a space ("سر درد") and never match.
    const reply = runTriage({ messages: [user("سر\u200Cدرد دارم"), user("متوسط"), user("چند روز است")], locale: "fa", now: NOW });
    expect(reply.done).toBe(true);
    expect(reply.redFlag).toBe(false);
    expect(reply.result?.symptomId).toBe("headache");
    expect(reply.result?.specialtyId).toBe("internal");
  });

  it("asks for the symptom with chips when nothing matches", () => {
    const reply = runTriage({ messages: [user("سلام")], locale: "fa", now: NOW });
    expect(reply.done).toBe(false);
    expect(reply.redFlag).toBe(false);
    expect(reply.chips.length).toBeGreaterThan(0);
    expect(reply.text.fa).toContain("تشخیص پزشکی نیست");
  });

  it("asks severity, then duration, in order", () => {
    const afterSymptom = runTriage({ messages: [user("سردرد دارم")], locale: "fa", now: NOW });
    expect(afterSymptom.done).toBe(false);
    expect(afterSymptom.chips.map((c) => c.id)).toEqual(["mild", "moderate", "severe"]);
    expect(afterSymptom.text.fa).toContain("شدت");

    const afterSeverity = runTriage({ messages: [user("سردرد دارم"), user("متوسط")], locale: "fa", now: NOW });
    expect(afterSeverity.done).toBe(false);
    expect(afterSeverity.chips.map((c) => c.id)).toEqual(["today", "days", "weeks"]);

    const done = runTriage({ messages: [user("سردرد دارم"), user("متوسط"), user("چند هفته است")], locale: "fa", now: NOW });
    expect(done.done).toBe(true);
    expect(done.result?.specialtyId).toBe("internal");
  });
});

describe("triage red flags", () => {
  it.each([
    ["درد قفسه سینه دارم", "fa"],
    ["درد قفسه\u200Cی سینه دارم", "fa"],
    ["درد قفسه\u200Cی\u200Cسینه دارم", "fa"],
    ["درد قفسه\u200Dی سینه دارم", "fa"],
    ["درد قفسه سينه دارم", "fa"],
    ["درد قفسه\u200Cی سینه\u200Cام دارم", "fa"],
    ["I have severe shortness of breath", "en"],
    ["از دست دادن هوشیاری", "fa"],
    ["I fainted", "en"],
    ["سرفه خونی دارم", "fa"],
  ])("short-circuits to emergency advice for %s", (text, locale) => {
    const reply = runTriage({ messages: [user(text)], locale: locale as "fa" | "en", now: NOW });
    expect(reply.done).toBe(true);
    expect(reply.redFlag).toBe(true);
    expect(reply.result).toBeUndefined();
    expect(reply.text.fa).toContain("اورژانس");
    expect(reply.text.en).toContain("emergency");
  });

  it("a red flag wins even when a routine symptom is also present", () => {
    const reply = runTriage({ messages: [user("سردرد دارم و درد قفسه سینه هم دارم")], locale: "fa", now: NOW });
    expect(reply.redFlag).toBe(true);
  });
});

describe("triage episodes", () => {
  it("a new symptom after an emergency alert resumes the normal flow", () => {
    const afterEmergency = runTriage({
      messages: [user("درد قفسه\u200Cی سینه دارم")],
      locale: "fa",
      now: NOW,
    });
    expect(afterEmergency.redFlag).toBe(true);

    // The same conversation, one more message: the headache must be
    // evaluated on its own, not swallowed by the earlier red flag.
    const afterHeadache = runTriage({
      messages: [user("درد قفسه\u200Cی سینه دارم"), user("سردرد دارم")],
      locale: "fa",
      now: NOW,
    });
    expect(afterHeadache.redFlag).toBe(false);
    expect(afterHeadache.done).toBe(false);
    expect(afterHeadache.chips.map((c) => c.id)).toEqual(["mild", "moderate", "severe"]);

    const done = runTriage({
      messages: [user("درد قفسه\u200Cی سینه دارم"), user("سردرد دارم"), user("متوسط"), user("چند روز است")],
      locale: "fa",
      now: NOW,
    });
    expect(done.done).toBe(true);
    expect(done.redFlag).toBe(false);
    expect(done.result?.symptomId).toBe("headache");
    expect(done.result?.specialtyId).toBe("internal");
  });

  it("a red flag after a normal flow triggers the emergency alert again", () => {
    const reply = runTriage({
      messages: [user("سردرد دارم"), user("متوسط"), user("چند روز است"), user("درد قفسه سینه دارم")],
      locale: "fa",
      now: NOW,
    });
    expect(reply.redFlag).toBe(true);
    expect(reply.done).toBe(true);
    expect(reply.result).toBeUndefined();
    expect(reply.text.fa).toContain("اورژانس");
  });

  it("a new symptom after a completed triage starts a fresh episode", () => {
    const reply = runTriage({
      messages: [user("سردرد دارم"), user("متوسط"), user("چند روز است"), user("دندان‌درد دارم")],
      locale: "fa",
      now: NOW,
    });
    expect(reply.redFlag).toBe(false);
    expect(reply.done).toBe(false);
    expect(reply.chips.map((c) => c.id)).toEqual(["mild", "moderate", "severe"]);
    expect(reply.text.fa).toContain("دندان‌درد");
  });
});

describe("combineUrgency", () => {
  it("severe upgrades routine to soon and soon to urgent", () => {
    expect(combineUrgency("routine", "severe")).toBe("soon");
    expect(combineUrgency("soon", "severe")).toBe("urgent");
    expect(combineUrgency("urgent", "severe")).toBe("urgent");
  });

  it("mild keeps the base urgency", () => {
    expect(combineUrgency("routine", "mild")).toBe("routine");
    expect(combineUrgency("soon", "mild")).toBe("soon");
  });
});

describe("scoreDoctors", () => {
  it("ranks only the requested specialty", () => {
    const ranked = scoreDoctors({ specialtyId: "cardiology", now: NOW });
    expect(ranked).toHaveLength(2);
    expect(ranked.every((s) => s.doctor.specialtyId === "cardiology")).toBe(true);
    expect(ranked[0]?.reasons).toContain("specialty_match");
  });

  it("boosts a doctor when their insurance and city match", () => {
    // Limit high enough that Dr. Sara is ranked in both calls even
    // with no reviews yet (no top-rated bonus without real reviews).
    const withMatch = scoreDoctors({ insuranceId: "tamin", cityId: "tehran", now: NOW, limit: 20 });
    const withoutMatch = scoreDoctors({ now: NOW, limit: 20 });
    const saraWith = withMatch.find((s) => s.doctor.id === "dr-sara-mohammadi");
    const saraWithout = withoutMatch.find((s) => s.doctor.id === "dr-sara-mohammadi");
    expect(saraWith).toBeDefined();
    expect(saraWithout).toBeDefined();
    expect(saraWith!.score).toBeGreaterThan(saraWithout!.score);
    expect(saraWith!.reasons).toContain("insurance_accepted");
    expect(saraWith!.reasons).toContain("same_city");
  });

  it("marks a same-day slot and online availability as reasons", () => {
    const ranked = scoreDoctors({ specialtyId: "cardiology", now: NOW });
    const sara = ranked.find((s) => s.doctor.id === "dr-sara-mohammadi");
    expect(sara?.earliestSlot).not.toBeNull();
    expect(sara?.earliestSlot?.dateKey).toBe("2026-12-07");
    expect(sara?.reasons).toContain("earliest_slot");
    expect(sara?.reasons).toContain("online_available");
  });

  it("never ranks an inactive doctor", () => {
    setDoctorActive("dr-amir-naderi", false);
    try {
      const ranked = scoreDoctors({ specialtyId: "dentistry", now: NOW });
      expect(ranked).toHaveLength(0);
    } finally {
      setDoctorActive("dr-amir-naderi", true);
    }
  });

  it("returns at most the requested limit, best score first", () => {
    const ranked = scoreDoctors({ now: NOW, limit: 3 });
    expect(ranked).toHaveLength(3);
    expect(ranked[0]!.score).toBeGreaterThanOrEqual(ranked[1]!.score);
    expect(ranked[1]!.score).toBeGreaterThanOrEqual(ranked[2]!.score);
  });

  it("awards the top-rated bonus only from real reviews", () => {
    // Last in this describe: no review exists yet, so Dr. Sara gets
    // no top-rated bonus even though she used to carry a 4.9 seed.
    const before = scoreDoctors({ specialtyId: "cardiology", now: NOW, limit: 20 }).find(
      (s) => s.doctor.id === "dr-sara-mohammadi",
    );
    expect(before?.reasons).not.toContain("top_rated");
    // One verified 5★ review (a completed visit in the past) → a
    // 5.0 live average, and exactly the +10 top-rated bonus.
    const completed: Appointment = {
      id: "appt-ai-test-sara",
      patientId: "u_patient",
      doctorId: "dr-sara-mohammadi",
      clinicId: "pars-clinic",
      dateKey: "2026-12-05",
      time: "09:00",
      visitType: "in-person",
      status: "completed",
      feeToman: 350000,
      paymentStatus: "paid",
      createdAt: NOW.getTime(),
      updatedAt: NOW.getTime(),
    };
    appointmentStore.insertSeeded(completed);
    reviewStore.add({ doctorId: "dr-sara-mohammadi", patientId: "u_patient", appointmentId: completed.id, rating: 5 }, NOW);
    const after = scoreDoctors({ specialtyId: "cardiology", now: NOW, limit: 20 }).find(
      (s) => s.doctor.id === "dr-sara-mohammadi",
    );
    expect(after?.reasons).toContain("top_rated");
    expect(after!.score).toBe((before?.score ?? 0) + 10);
  });
});

describe("buildVisitSummary", () => {
  const notes = {
    fa: "بیمار از دندان‌درد شدید شکایت دارد. معاینه نشان داد پوسیدگی دندان آسیاب.",
    en: "Patient complains of severe toothache. Examination showed molar decay.",
  };

  it("takes the chief complaint from the first sentence and keeps the full notes as findings", () => {
    const summary = buildVisitSummary({ notes, specialtyId: "dentistry", prescriptionItems: [] });
    expect(summary.chiefComplaint.fa).toBe("بیمار از دندان‌درد شدید شکایت دارد");
    expect(summary.chiefComplaint.en).toBe("Patient complains of severe toothache");
    expect(summary.findings.fa).toContain("پوسیدگی دندان آسیاب");
    expect(summary.prescriptionNote).toBeNull();
  });

  it("adds the prescription note and the medication line when a prescription exists", () => {
    const summary = buildVisitSummary({
      notes,
      specialtyId: "dentistry",
      prescriptionItems: [{ name: { fa: "آموکسی‌سیلین", en: "Amoxicillin" } }],
    });
    expect(summary.prescriptionNote?.fa).toContain("آموکسی‌سیلین");
    expect(summary.prescriptionNote?.en).toContain("Amoxicillin");
    expect(summary.recommendations.fa).toContain("داروها را دقیقاً طبق دستور مصرف کنید");
  });

  it("always includes specialty aftercare and the urgent-care line", () => {
    const summary = buildVisitSummary({ notes, specialtyId: "dentistry", prescriptionItems: [] });
    expect(summary.recommendations.fa).toContain("مسواک");
    expect(summary.recommendations.fa).toContain("اورژانس");
    expect(summary.recommendations.en).toContain("emergency");
  });

  it("falls back to a specialty visit label when the notes are empty", () => {
    const summary = buildVisitSummary({ notes: { fa: "", en: "" }, specialtyId: "cardiology", prescriptionItems: [] });
    expect(summary.chiefComplaint.fa).toContain("قلب و عروق");
    expect(summary.chiefComplaint.en).toContain("Cardiology");
  });
});

describe("getAiProvider", () => {
  it("returns the demo provider by default", () => {
    const previous = process.env.AI_PROVIDER;
    delete process.env.AI_PROVIDER;
    try {
      expect(getAiProvider().name).toBe("demo");
      expect(getAiProvider()).toBe(demoAiProvider);
    } finally {
      if (previous !== undefined) process.env.AI_PROVIDER = previous;
    }
  });

  it("throws a typed error for openai without a key", () => {
    const previousProvider = process.env.AI_PROVIDER;
    const previousKey = process.env.AI_API_KEY;
    process.env.AI_PROVIDER = "openai";
    delete process.env.AI_API_KEY;
    try {
      expect(() => getAiProvider()).toThrow(AiError);
      try {
        getAiProvider();
      } catch (error) {
        expect((error as AiError).code).toBe("llm_not_configured");
      }
    } finally {
      if (previousProvider !== undefined) process.env.AI_PROVIDER = previousProvider;
      else delete process.env.AI_PROVIDER;
      if (previousKey !== undefined) process.env.AI_API_KEY = previousKey;
    }
  });

  it("throws a typed error for an unknown provider name", () => {
    const previous = process.env.AI_PROVIDER;
    process.env.AI_PROVIDER = "mystery-model";
    try {
      expect(() => getAiProvider()).toThrow(AiError);
    } finally {
      if (previous !== undefined) process.env.AI_PROVIDER = previous;
      else delete process.env.AI_PROVIDER;
    }
  });
});

describe("aiSummaryStore", () => {
  it("saves and returns a summary only to its owner", () => {
    const saved = aiSummaryStore.save({
      appointmentId: "appt-ai-1",
      patientId: "u_patient",
      doctorId: "dr-sara-mohammadi",
      clinicId: "pars-clinic",
      content: buildVisitSummary({
        notes: { fa: "یادداشت.", en: "Note." },
        specialtyId: "cardiology",
        prescriptionItems: [],
      }),
      provider: "demo",
    });
    expect(aiSummaryStore.forAppointment("u_patient", "appt-ai-1")?.id).toBe(saved.id);
    expect(aiSummaryStore.forAppointment("u_other", "appt-ai-1")).toBeUndefined();
    expect(aiSummaryStore.byAppointment("appt-ai-1")?.id).toBe(saved.id);
    expect(aiSummaryStore.listForPatient("u_patient").some((s) => s.id === saved.id)).toBe(true);
  });

  it("replaces the summary when the same visit is saved again", () => {
    const first = aiSummaryStore.save({
      appointmentId: "appt-ai-2",
      patientId: "u_patient",
      doctorId: "dr-sara-mohammadi",
      clinicId: "pars-clinic",
      content: buildVisitSummary({
        notes: { fa: "اول.", en: "First." },
        specialtyId: "cardiology",
        prescriptionItems: [],
      }),
      provider: "demo",
    });
    const second = aiSummaryStore.save({
      appointmentId: "appt-ai-2",
      patientId: "u_patient",
      doctorId: "dr-sara-mohammadi",
      clinicId: "pars-clinic",
      content: buildVisitSummary({
        notes: { fa: "دوم.", en: "Second." },
        specialtyId: "cardiology",
        prescriptionItems: [],
      }),
      provider: "demo",
    });
    expect(second.id).toBe(first.id);
    expect(aiSummaryStore.listForPatient("u_patient").filter((s) => s.appointmentId === "appt-ai-2")).toHaveLength(1);
    expect(aiSummaryStore.forAppointment("u_patient", "appt-ai-2")?.content.findings.fa).toContain("دوم");
  });

  it("restores a row exactly once", () => {
    const summary = aiSummaryStore.save({
      appointmentId: "appt-ai-3",
      patientId: "u_patient",
      doctorId: "dr-sara-mohammadi",
      clinicId: "pars-clinic",
      content: buildVisitSummary({
        notes: { fa: "یادداشت.", en: "Note." },
        specialtyId: "cardiology",
        prescriptionItems: [],
      }),
      provider: "demo",
    });
    const before = aiSummaryStore.listForPatient("u_patient").length;
    aiSummaryStore.restore(summary);
    aiSummaryStore.restore(summary);
    expect(aiSummaryStore.listForPatient("u_patient").length).toBe(before);
  });
});

describe("symptom catalog", () => {
  it("covers every specialty and the common chips all resolve", () => {
    const specialties = new Set(SYMPTOMS.map((s) => s.specialtyId));
    expect(specialties.size).toBe(8);
    expect(SYMPTOMS.length).toBeGreaterThanOrEqual(30);
    for (const id of ["toothache", "headache", "child-fever", "anxiety"]) {
      expect(getSymptom(id)).toBeDefined();
    }
  });
});
