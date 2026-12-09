import { getEarliestSlot } from "./doctors";
import { dateKeyOf } from "./dates";
import { reviewAggregate } from "./reviews";
import { DOCTORS, SPECIALTIES } from "./seed";
import type { Doctor, LocalizedText } from "./types";

/**
 * AI engine (Phase 9).
 *
 * Everything a real LLM would do in Medora runs through one small
 * interface, `AiProvider`, so the feature logic (triage chat, smart
 * matching, visit summaries) never knows which engine is behind it:
 *
 *   triage(messages)      → the next assistant reply (+ structured result)
 *   buildVisitSummary()   → a structured summary from the doctor's notes
 *
 * Implementations:
 *  - DemoAiProvider — a deterministic, offline, fully testable engine:
 *    a curated symptom→specialty knowledge base (~35 symptoms, FA/EN),
 *    red-flag detection, scoring rules and summary templates. No API
 *    key, no network, no hallucination: every output is derived from
 *    the knowledge base and the real appointment data.
 *  - A real LLM (OpenAI-compatible) plugs in later as one more class
 *    implementing `AiProvider`, selected by AI_PROVIDER + AI_API_KEY.
 *    Until one exists, `getAiProvider()` throws a typed AiError
 *    (`llm_not_configured`) for anything but "demo" — never a crash,
 *    never a silent fallback that pretends to be a model.
 *
 * Honesty rule (same as the simulated payment gateway): the UI always
 * labels these surfaces "Demo AI" and the triage chat states plainly
 * that it is not a medical diagnosis. Nothing here claims a real LLM
 * is running.
 */

/* ------------------------------------------------------------------ */
/* Text normalisation (FA/EN keyword matching)                         */
/* ------------------------------------------------------------------ */

/**
 * Normalise user text for keyword matching: lowercase, Arabic ي/ك →
 * Persian ی/ک, punctuation and the zero-width non-joiner become spaces
 * (so "دندان‌درد" and "دندان درد" match the same keyword), runs of
 * whitespace collapse. Keywords are stored already normalised.
 *
 * One exception: a ZWNJ or ZWJ followed by an ezafe ی ("قفسه‌ی سینه",
 * "قفسه‌ی‌سینه") is dropped together with the ی, whatever follows it —
 * otherwise the ی becomes a standalone token ("قفسه ی سینه") and
 * multi-word keywords such as "درد قفسه سینه" never match. A
 * ZWNJ/ZWJ + ی that is not an ezafe (e.g. the verb «می‌یابم») is
 * dropped too — this text is only ever used for keyword matching,
 * never displayed, and no keyword contains such a form.
 */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[ي]/g, "ی")
    .replace(/[ك]/g, "ک")
    .replace(/[\u200C\u200D]ی/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Canonical form for keyword matching: normalised text with every
 * space and zero-width joiner removed, so "دندان‌درد", "دندان درد"
 * and "دنداندرد" — and a ZWNJ split inside a single-word keyword
 * such as "سر‌درد" vs "سردرد" — all match the same keyword. Both the
 * user text and the keyword go through this form.
 */
export function compactText(text: string): string {
  return normalizeText(text).replace(/\s+/g, "");
}

function l(fa: string, en: string): LocalizedText {
  return { fa, en };
}

/* ------------------------------------------------------------------ */
/* Symptom knowledge base                                              */
/* ------------------------------------------------------------------ */

export type Urgency = "routine" | "soon" | "urgent";

export interface SymptomEntry {
  id: string;
  label: LocalizedText;
  /** Normalised keywords (FA + EN) that identify this symptom. */
  keywords: { fa: string[]; en: string[] };
  specialtyId: string;
  urgency: Urgency;
}

/**
 * The curated knowledge base. Each symptom maps to exactly one
 * specialty — the triage answer is a lookup, not a guess — and carries
 * an urgency used to rank how soon the patient should book. Keywords
 * are deliberately specific (multi-word where possible) so a vague
 * word like "pain" alone never fires a match.
 */
export const SYMPTOMS: SymptomEntry[] = [
  // Cardiology
  {
    id: "chest-pain",
    label: l("درد قفسه سینه", "Chest pain"),
    keywords: { fa: ["درد قفسه سینه", "درد سینه", "فشار روی سینه"], en: ["chest pain", "chest pressure", "pain in my chest"] },
    specialtyId: "cardiology",
    urgency: "urgent",
  },
  {
    id: "palpitations",
    label: l("تپش قلب", "Heart palpitations"),
    keywords: { fa: ["تپش قلب", "ضربان نامنظم", "قلبم میزند"], en: ["palpitations", "heart palpitations", "irregular heartbeat", "racing heart"] },
    specialtyId: "cardiology",
    urgency: "soon",
  },
  {
    id: "high-blood-pressure",
    label: l("فشار خون بالا", "High blood pressure"),
    keywords: { fa: ["فشار خون بالا", "فشارم بالاست"], en: ["high blood pressure", "hypertension"] },
    specialtyId: "cardiology",
    urgency: "routine",
  },
  {
    id: "breathlessness",
    label: l("تنگی نفس هنگام فعالیت", "Shortness of breath on exertion"),
    keywords: { fa: ["تنگی نفس", "نفس تنگی", "نفسم میگیرد"], en: ["shortness of breath", "breathlessness", "short of breath"] },
    specialtyId: "cardiology",
    urgency: "soon",
  },
  // Dermatology
  {
    id: "acne",
    label: l("جوش و آکنه", "Acne"),
    keywords: { fa: ["جوش", "آکنه"], en: ["acne", "pimples", "breakout"] },
    specialtyId: "dermatology",
    urgency: "routine",
  },
  {
    id: "rash",
    label: l("بثورات و خارش پوست", "Skin rash / itching"),
    keywords: { fa: ["بثورات", "خارش پوست", "قرمزی پوست", "دانه پوستی"], en: ["skin rash", "itchy skin", "itching skin"] },
    specialtyId: "dermatology",
    urgency: "soon",
  },
  {
    id: "hair-loss",
    label: l("ریزش مو", "Hair loss"),
    keywords: { fa: ["ریزش مو", "موهام میریزه"], en: ["hair loss", "hair falling out"] },
    specialtyId: "dermatology",
    urgency: "routine",
  },
  {
    id: "mole-change",
    label: l("تغییر خال", "Changing mole"),
    keywords: { fa: ["تغییر خال", "خال عوض شده", "خال بزرگ"], en: ["changing mole", "mole changed", "mole growing"] },
    specialtyId: "dermatology",
    urgency: "soon",
  },
  {
    id: "eczema",
    label: l("اگزما", "Eczema"),
    keywords: { fa: ["اگزما"], en: ["eczema"] },
    specialtyId: "dermatology",
    urgency: "routine",
  },
  // Pediatrics
  {
    id: "child-fever",
    label: l("تب کودک", "Child fever"),
    keywords: { fa: ["تب کودک", "بچه ام تب دارد", "فرزندم تب دارد", "تب بچه"], en: ["child fever", "my child has a fever", "baby fever", "kid fever"] },
    specialtyId: "pediatrics",
    urgency: "soon",
  },
  {
    id: "child-cough",
    label: l("سرفه کودک", "Child cough"),
    keywords: { fa: ["سرفه کودک", "بچه ام سرفه میکند", "سرفه بچه"], en: ["child cough", "my child is coughing", "kid cough"] },
    specialtyId: "pediatrics",
    urgency: "routine",
  },
  {
    id: "child-rash",
    label: l("بثورات کودک", "Child rash"),
    keywords: { fa: ["بثورات کودک", "دانه های پوستی بچه"], en: ["child rash", "baby rash"] },
    specialtyId: "pediatrics",
    urgency: "soon",
  },
  {
    id: "growth-concern",
    label: l("نگرانی از رشد کودک", "Child growth concern"),
    keywords: { fa: ["رشد کودک", "کودکم رشد نمیکند", "قد کودک"], en: ["child growth", "growth concern", "my child is not growing"] },
    specialtyId: "pediatrics",
    urgency: "routine",
  },
  {
    id: "vaccination",
    label: l("واکسیناسیون", "Vaccination"),
    keywords: { fa: ["واکسیناسیون", "واکسن کودک", "واکسن بچه"], en: ["vaccination", "vaccine", "immunization"] },
    specialtyId: "pediatrics",
    urgency: "routine",
  },
  // Orthopedics
  {
    id: "knee-pain",
    label: l("درد زانو", "Knee pain"),
    keywords: { fa: ["درد زانو", "زانوم درد میکند"], en: ["knee pain", "my knee hurts"] },
    specialtyId: "orthopedics",
    urgency: "routine",
  },
  {
    id: "back-pain",
    label: l("کمردرد", "Back pain"),
    keywords: { fa: ["کمردرد", "درد کمر", "کمرم درد میکند"], en: ["back pain", "lower back pain", "my back hurts"] },
    specialtyId: "orthopedics",
    urgency: "soon",
  },
  {
    id: "joint-pain",
    label: l("درد مفاصل", "Joint pain"),
    keywords: { fa: ["درد مفاصل", "درد مفصل", "مفصلم درد میکند"], en: ["joint pain", "my joints hurt"] },
    specialtyId: "orthopedics",
    urgency: "routine",
  },
  {
    id: "sprain",
    label: l("پیچ‌خوردگی یا شکستگی", "Sprain or fracture"),
    keywords: { fa: ["پیچ خوردگی", "پیچ خورد", "شکستگی", "مچم پیچ خورد"], en: ["sprain", "sprained ankle", "fracture", "broken bone"] },
    specialtyId: "orthopedics",
    urgency: "soon",
  },
  {
    id: "shoulder-pain",
    label: l("درد شانه", "Shoulder pain"),
    keywords: { fa: ["درد شانه", "شانه ام درد میکند"], en: ["shoulder pain", "my shoulder hurts"] },
    specialtyId: "orthopedics",
    urgency: "routine",
  },
  // Ophthalmology
  {
    id: "blurred-vision",
    label: l("تاری دید", "Blurred vision"),
    keywords: { fa: ["تاری دید", "دیدم تار است", "تار میبینم"], en: ["blurred vision", "blurry vision", "my vision is blurry"] },
    specialtyId: "ophthalmology",
    urgency: "soon",
  },
  {
    id: "eye-pain",
    label: l("درد چشم", "Eye pain"),
    keywords: { fa: ["درد چشم", "چشمم درد میکند"], en: ["eye pain", "my eye hurts"] },
    specialtyId: "ophthalmology",
    urgency: "soon",
  },
  {
    id: "red-eye",
    label: l("قرمزی چشم", "Red eye"),
    keywords: { fa: ["قرمزی چشم", "چشمم قرمز است"], en: ["red eye", "my eye is red", "bloodshot eye"] },
    specialtyId: "ophthalmology",
    urgency: "routine",
  },
  {
    id: "dry-eyes",
    label: l("خشکی چشم", "Dry eyes"),
    keywords: { fa: ["خشکی چشم", "چشمم خشک است"], en: ["dry eyes", "my eyes feel dry"] },
    specialtyId: "ophthalmology",
    urgency: "routine",
  },
  // Dentistry
  {
    id: "toothache",
    label: l("دندان‌درد", "Toothache"),
    keywords: { fa: ["دندان درد", "دندون درد", "دندانم درد میکند"], en: ["toothache", "tooth pain", "my tooth hurts"] },
    specialtyId: "dentistry",
    urgency: "soon",
  },
  {
    id: "bleeding-gums",
    label: l("خونریزی لثه", "Bleeding gums"),
    keywords: { fa: ["خونریزی لثه", "لثه ام خون میاد"], en: ["bleeding gums", "my gums bleed"] },
    specialtyId: "dentistry",
    urgency: "routine",
  },
  {
    id: "dental-checkup",
    label: l("چکاپ دندان", "Dental check-up"),
    keywords: { fa: ["چکاپ دندان", "معاینه دندان"], en: ["dental checkup", "dental check-up", "teeth cleaning"] },
    specialtyId: "dentistry",
    urgency: "routine",
  },
  // Psychology
  {
    id: "anxiety",
    label: l("اضطراب", "Anxiety"),
    keywords: { fa: ["اضطراب", "مضطربم", "دلشوره"], en: ["anxiety", "anxious", "i feel anxious"] },
    specialtyId: "psychology",
    urgency: "routine",
  },
  {
    id: "depression",
    label: l("افسردگی", "Depression / low mood"),
    keywords: { fa: ["افسردگی", "افسرده ام", "حالم بده"], en: ["depression", "depressed", "low mood", "i feel depressed"] },
    specialtyId: "psychology",
    urgency: "routine",
  },
  {
    id: "insomnia",
    label: l("بی‌خوابی", "Insomnia"),
    keywords: { fa: ["بی خوابی", "خوابم نمیبرد", "نمیتوانم بخوابم"], en: ["insomnia", "cannot sleep", "cant sleep", "trouble sleeping"] },
    specialtyId: "psychology",
    urgency: "routine",
  },
  {
    id: "stress",
    label: l("استرس", "Stress"),
    keywords: { fa: ["استرس", "استرس دارم"], en: ["stress", "stressed", "i feel stressed"] },
    specialtyId: "psychology",
    urgency: "routine",
  },
  // Internal medicine
  {
    id: "diabetes",
    label: l("دیابت", "Diabetes"),
    keywords: { fa: ["دیابت", "قند خون"], en: ["diabetes", "blood sugar", "diabetic"] },
    specialtyId: "internal",
    urgency: "routine",
  },
  {
    id: "thyroid",
    label: l("تیروئید", "Thyroid issues"),
    keywords: { fa: ["تیروئید", "تیرویید"], en: ["thyroid"] },
    specialtyId: "internal",
    urgency: "routine",
  },
  {
    id: "fatigue",
    label: l("خستگی مداوم", "Persistent fatigue"),
    keywords: { fa: ["خستگی مداوم", "همیشه خسته ام", "بی حالی"], en: ["fatigue", "persistent fatigue", "always tired", "exhausted"] },
    specialtyId: "internal",
    urgency: "routine",
  },
  {
    id: "stomach-pain",
    label: l("درد معده", "Stomach pain"),
    keywords: { fa: ["درد معده", "معده ام درد میکند", "معده درد"], en: ["stomach pain", "stomach ache", "my stomach hurts"] },
    specialtyId: "internal",
    urgency: "soon",
  },
  {
    id: "headache",
    label: l("سردرد", "Headache"),
    keywords: { fa: ["سردرد", "سرم درد میکند"], en: ["headache", "my head hurts", "migraine"] },
    specialtyId: "internal",
    urgency: "routine",
  },
  {
    id: "cholesterol",
    label: l("چربی خون بالا", "High cholesterol"),
    keywords: { fa: ["چربی خون بالا", "کلسترول بالا"], en: ["high cholesterol", "cholesterol"] },
    specialtyId: "internal",
    urgency: "routine",
  },
];

/** The symptoms offered as quick-reply chips at the start of triage. */
export const COMMON_SYMPTOM_IDS = [
  "toothache",
  "headache",
  "back-pain",
  "acne",
  "child-fever",
  "anxiety",
  "insomnia",
  "stomach-pain",
  "knee-pain",
  "blurred-vision",
  "rash",
  "fatigue",
] as const;

export function getSymptom(id: string): SymptomEntry | undefined {
  return SYMPTOMS.find((s) => s.id === id);
}

/* ------------------------------------------------------------------ */
/* Red flags — emergency symptoms                                      */
/* ------------------------------------------------------------------ */

export interface RedFlag {
  id: string;
  keywords: { fa: string[]; en: string[] };
}

/**
 * Symptoms that must never lead to a booking. Any match short-circuits
 * the triage to emergency advice, in either language. The list is
 * deliberately narrow: only symptoms where waiting for an appointment
 * would be unsafe.
 */
export const RED_FLAGS: RedFlag[] = [
  {
    id: "chest-pain",
    keywords: { fa: ["درد قفسه سینه", "درد سینه", "فشار روی سینه"], en: ["chest pain", "chest pressure", "pain in my chest"] },
  },
  {
    id: "severe-breathlessness",
    keywords: {
      fa: ["تنگی نفس شدید", "نمیتوانم نفس بکشم", "نفس نمیکشم", "نفس تنگی شدید"],
      en: ["severe shortness of breath", "cannot breathe", "cant breathe", "difficulty breathing", "trouble breathing"],
    },
  },
  {
    id: "sudden-weakness",
    keywords: {
      fa: ["ضعف ناگهانی", "بی حسی یک طرف", "یک طرف بدنم بی حس", "صورت کج"],
      en: ["sudden weakness", "numbness on one side", "one side of my body is numb", "face drooping"],
    },
  },
  {
    id: "slurred-speech",
    keywords: { fa: ["اختلال تکلم", "نمیتوانم صحبت کنم", "تکلم ناگهانی"], en: ["slurred speech", "cannot speak", "sudden speech difficulty"] },
  },
  {
    id: "loss-of-consciousness",
    keywords: { fa: ["از دست دادن هوشیاری", "بیهوش", "غش کردم", "هوشیاری از دست"], en: ["loss of consciousness", "fainted", "passed out", "unconscious"] },
  },
  {
    id: "coughing-blood",
    keywords: { fa: ["سرفه خونی", "خلط خونی", "خون سرفه"], en: ["coughing blood", "coughing up blood"] },
  },
  {
    id: "heavy-bleeding",
    keywords: { fa: ["خونریزی شدید", "خونریزی زیاد"], en: ["heavy bleeding", "severe bleeding", "bleeding heavily"] },
  },
  {
    id: "severe-head-injury",
    keywords: { fa: ["ضربه شدید به سر", "ضربه به سر"], en: ["severe head injury", "head injury", "hit my head hard"] },
  },
  {
    id: "high-fever-stiff-neck",
    keywords: { fa: ["تب بالا و سفتی گردن", "تب بالا با سفتی گردن"], en: ["high fever and stiff neck", "fever with stiff neck"] },
  },
  {
    id: "suicidal-thoughts",
    keywords: { fa: ["افکار خودکشی", "میخواهم به خودم آسیب بزنم", "خودکشی"], en: ["suicidal thoughts", "i want to hurt myself", "want to kill myself"] },
  },
];

function findRedFlag(normalisedUserTexts: string[]): RedFlag | undefined {
  const compactTexts = normalisedUserTexts.map(compactText);
  for (const flag of RED_FLAGS) {
    const keywords = [...flag.keywords.fa, ...flag.keywords.en].map(compactText);
    if (keywords.some((kw) => compactTexts.some((text) => text.includes(kw)))) return flag;
  }
  return undefined;
}

/** Best symptom match across the user's messages (longest keyword wins). */
function findSymptom(normalisedUserTexts: string[]): SymptomEntry | undefined {
  const compactTexts = normalisedUserTexts.map(compactText);
  let best: SymptomEntry | undefined;
  let bestLength = 0;
  for (const symptom of SYMPTOMS) {
    const keywords = [...symptom.keywords.fa, ...symptom.keywords.en].map(compactText);
    for (const kw of keywords) {
      if (kw.length <= bestLength) continue;
      if (compactTexts.some((text) => text.includes(kw))) {
        best = symptom;
        bestLength = kw.length;
      }
    }
  }
  return best;
}

type Severity = "mild" | "moderate" | "severe";

const SEVERITY_KEYWORDS: Record<Severity, { fa: string[]; en: string[] }> = {
  mild: { fa: ["خفیف", "کم", "کمی", "زیاد نیست"], en: ["mild", "slight", "a little", "not bad"] },
  moderate: { fa: ["متوسط", "معمولی"], en: ["moderate", "medium", "average"] },
  severe: { fa: ["شدید", "خیلی بد", "طاقت فرسا", "غیر قابل تحمل"], en: ["severe", "very bad", "unbearable", "terrible"] },
};

function findSeverity(normalisedUserTexts: string[]): Severity | undefined {
  const compactTexts = normalisedUserTexts.map(compactText);
  for (const severity of ["severe", "moderate", "mild"] as const) {
    const keywords = [...SEVERITY_KEYWORDS[severity].fa, ...SEVERITY_KEYWORDS[severity].en].map(compactText);
    if (keywords.some((kw) => compactTexts.some((text) => text.includes(kw)))) return severity;
  }
  return undefined;
}

type Duration = "today" | "days" | "weeks";

const DURATION_KEYWORDS: Record<Duration, { fa: string[]; en: string[] }> = {
  today: { fa: ["امروز", "چند ساعت", "از صبح"], en: ["today", "few hours", "this morning", "just started"] },
  days: { fa: ["چند روز", "دو روز", "سه روز", "چند روزه"], en: ["few days", "couple of days", "2 days", "3 days", "couple days"] },
  weeks: { fa: ["هفته", "چند هفته", "یک ماه", "ماه"], en: ["week", "weeks", "month", "months"] },
};

function findDuration(normalisedUserTexts: string[]): Duration | undefined {
  // "weeks" first: "چند هفته" contains no shorter keyword, but "یک ماه"
  // must not be shadowed by a "days" hit in the same sentence.
  const compactTexts = normalisedUserTexts.map(compactText);
  for (const duration of ["weeks", "days", "today"] as const) {
    const keywords = [...DURATION_KEYWORDS[duration].fa, ...DURATION_KEYWORDS[duration].en].map(compactText);
    if (keywords.some((kw) => compactTexts.some((text) => text.includes(kw)))) return duration;
  }
  return undefined;
}

/** Severity upgrades the base urgency: severe is never "routine". */
export function combineUrgency(base: Urgency, severity: Severity): Urgency {
  if (severity === "severe") return base === "routine" ? "soon" : "urgent";
  if (severity === "moderate" && base === "routine") return "soon";
  return base;
}

function specialtyName(specialtyId: string): LocalizedText {
  return SPECIALTIES.find((s) => s.id === specialtyId)?.name ?? { fa: specialtyId, en: specialtyId };
}

function urgencyLine(urgency: Urgency): LocalizedText {
  switch (urgency) {
    case "urgent":
      return l(
        "این مورد نیاز به توجه سریع دارد — هرچه زودتر نوبت بگیرید.",
        "This needs prompt attention — please book as soon as possible.",
      );
    case "soon":
      return l("بهتر است در چند روز آینده نوبت بگیرید.", "It is best to book an appointment within the next few days.");
    default:
      return l("این مورد اورژانسی نیست؛ می‌توانید در روزهای آینده نوبت بگیرید.", "This is not urgent; you can book an appointment in the coming days.");
  }
}

/* ------------------------------------------------------------------ */
/* Smart doctor matching                                               */
/* ------------------------------------------------------------------ */

export type MatchReason =
  | "specialty_match"
  | "symptom_match"
  | "insurance_accepted"
  | "same_city"
  | "top_rated"
  | "earliest_slot"
  | "online_available";

export interface ScoredDoctor {
  doctor: Doctor;
  score: number;
  reasons: MatchReason[];
  earliestSlot: { dateKey: string; time: string } | null;
}

export interface MatchInput {
  specialtyId?: string;
  symptomId?: string;
  cityId?: string;
  insuranceId?: string;
  /** Only doctors offering this visit type. */
  visitType?: "in-person" | "online";
  now: Date;
  limit?: number;
}

/**
 * Deterministic doctor ranking. Every point is explainable — the UI
 * shows the reasons next to the score, so a patient (and an
 * interviewer) can see exactly why a doctor is ranked first:
 *
 *   specialty match +50 · symptom match +10 · insurance +15 ·
 *   same city +10 · top rated (≥4.8) +10 / (≥4.5) +6 / (≥4.0) +3 ·
 *   earliest slot today +15 / ≤2 days +10 / ≤7 days +5 ·
 *   online available +5
 *
 * Inactive doctors never appear. Ties break by rating, then fee.
 */
export function scoreDoctors(input: MatchInput): ScoredDoctor[] {
  const now = input.now;
  const scored: ScoredDoctor[] = [];
  for (const doctor of DOCTORS) {
    if (doctor.active === false) continue;
    if (input.specialtyId && doctor.specialtyId !== input.specialtyId) continue;
    if (input.visitType && !doctor.visitTypes.includes(input.visitType)) continue;
    let score = 0;
    const reasons: MatchReason[] = [];
    if (input.specialtyId) {
      score += 50;
      reasons.push("specialty_match");
    }
    if (input.symptomId) {
      score += 10;
      reasons.push("symptom_match");
    }
    if (input.insuranceId && doctor.insurances.includes(input.insuranceId)) {
      score += 15;
      reasons.push("insurance_accepted");
    }
    if (input.cityId && doctor.cityId === input.cityId) {
      score += 10;
      reasons.push("same_city");
    }
    // Top-rated bonus from the live review aggregate (real rows
    // only) — a doctor with no reviews yet gets no bonus.
    const average = reviewAggregate(doctor.id).average;
    if (average !== null && average >= 4.8) {
      score += 10;
      reasons.push("top_rated");
    } else if (average !== null && average >= 4.5) {
      score += 6;
    } else if (average !== null && average >= 4.0) {
      score += 3;
    }
    const slot = getEarliestSlot(doctor, now);
    if (slot) {
      const daysAhead = Math.floor((slot.date.getTime() - startOfDay(now).getTime()) / 86_400_000);
      if (daysAhead <= 0) {
        score += 15;
        reasons.push("earliest_slot");
      } else if (daysAhead <= 2) {
        score += 10;
        reasons.push("earliest_slot");
      } else if (daysAhead <= 7) {
        score += 5;
      }
    }
    if (input.visitType !== "in-person" && doctor.visitTypes.includes("online")) {
      score += 5;
      reasons.push("online_available");
    }
    scored.push({
      doctor,
      score,
      reasons,
      earliestSlot: slot ? { dateKey: dateKeyOf(slot.date), time: slot.time } : null,
    });
  }
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      (reviewAggregate(b.doctor.id).average ?? -1) - (reviewAggregate(a.doctor.id).average ?? -1) ||
      a.doctor.feeToman - b.doctor.feeToman,
  );
  return scored.slice(0, input.limit ?? 5);
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/* ------------------------------------------------------------------ */
/* Triage                                                              */
/* ------------------------------------------------------------------ */

export interface TriageMessage {
  role: "user" | "assistant";
  text: string;
}

export interface TriageInput {
  messages: TriageMessage[];
  locale: "fa" | "en";
  now?: Date;
}

export interface TriageDoctor {
  id: string;
  name: LocalizedText;
  specialtyId: string;
  feeToman: number;
  /** Live average from real reviews; null while unreviewed. */
  rating: number | null;
  reviewsCount: number;
  earliestDateKey: string | null;
  earliestTime: string | null;
}

export interface TriageReply {
  text: LocalizedText;
  chips: { id: string; label: LocalizedText }[];
  done: boolean;
  redFlag: boolean;
  result?: {
    symptomId: string;
    specialtyId: string;
    specialtyName: LocalizedText;
    urgency: Urgency;
    doctors: TriageDoctor[];
  };
}

function symptomChips(): { id: string; label: LocalizedText }[] {
  return COMMON_SYMPTOM_IDS.map((id) => {
    const symptom = getSymptom(id);
    return { id, label: symptom?.label ?? { fa: id, en: id } };
  });
}

function severityChips(): { id: string; label: LocalizedText }[] {
  return [
    { id: "mild", label: l("خفیف", "Mild") },
    { id: "moderate", label: l("متوسط", "Moderate") },
    { id: "severe", label: l("شدید", "Severe") },
  ];
}

function durationChips(): { id: string; label: LocalizedText }[] {
  return [
    { id: "today", label: l("از امروز", "Since today") },
    { id: "days", label: l("چند روز است", "A few days") },
    { id: "weeks", label: l("چند هفته یا بیشتر", "Weeks or longer") },
  ];
}

/**
 * Split the user's messages into triage episodes. A new episode starts
 * whenever a message mentions a symptom (or a red flag); severity and
 * duration answers attach to the current episode. Only the latest
 * episode drives the next reply — otherwise one red-flag message
 * earlier in the transcript would keep every later turn in emergency
 * mode, and a new symptom after a completed triage would never be
 * heard. The earlier emergency advice is not lost: it stays in the
 * chat history rendered by the client, it is simply no longer the
 * active episode.
 */
function currentEpisodeTexts(normalisedUserTexts: string[]): string[] {
  let episode: string[] = [];
  for (const text of normalisedUserTexts) {
    if (findRedFlag([text]) || findSymptom([text])) {
      episode = [text];
    } else {
      episode = [...episode, text];
    }
  }
  return episode;
}

/**
 * One stateless triage turn: the client sends the whole transcript and
 * gets the next assistant reply. The flow is a fixed decision tree —
 * red flag → symptom → severity → duration → recommendation — so the
 * same transcript always produces the same reply, which is what makes
 * it unit-testable without a model.
 */
export function runTriage(input: TriageInput): TriageReply {
  const now = input.now ?? new Date();
  const userTexts = input.messages
    .filter((m) => m.role === "user")
    .map((m) => normalizeText(m.text))
    .filter(Boolean);

  // Only the latest episode is evaluated: a new symptom after an
  // emergency alert (or after a completed triage) starts fresh.
  const episodeTexts = currentEpisodeTexts(userTexts);

  const redFlag = findRedFlag(episodeTexts);
  if (redFlag) {
    return {
      text: l(
        "این علائم می‌توانند نشانه‌ی یک وضعیت اورژانسی باشند. لطفاً همین حالا با اورژانس (۱۱۵) تماس بگیرید یا به نزدیک‌ترین اورژانس مراجعه کنید — منتظر نوبت نمانید.",
        "These symptoms can indicate an emergency. Please call emergency services (115) right now or go to the nearest emergency department — do not wait for an appointment.",
      ),
      chips: [],
      done: true,
      redFlag: true,
    };
  }

  const symptom = findSymptom(episodeTexts);
  if (!symptom) {
    return {
      text: l(
        "سلام! بگویید چه مشکلی دارید — مثلاً دندان‌درد، سردرد یا تب کودک — تا تخصص مناسب را پیشنهاد دهم. این گفتگو تشخیص پزشکی نیست.",
        "Hello! Tell me what is wrong — for example toothache, headache, or a child's fever — and I will suggest the right specialty. This chat is not a medical diagnosis.",
      ),
      chips: symptomChips(),
      done: false,
      redFlag: false,
    };
  }

  const severity = findSeverity(episodeTexts);
  if (!severity) {
    return {
      text: l(
        `«${symptom.label.fa}» را ثبت کردم. شدت آن چقدر است؟`,
        `I noted "${symptom.label.en}". How severe is it?`,
      ),
      chips: severityChips(),
      done: false,
      redFlag: false,
    };
  }

  const duration = findDuration(episodeTexts);
  if (!duration) {
    return {
      text: l("از کی این مشکل را دارید؟", "How long have you had this problem?"),
      chips: durationChips(),
      done: false,
      redFlag: false,
    };
  }

  const urgency = combineUrgency(symptom.urgency, severity);
  const specialty = specialtyName(symptom.specialtyId);
  const doctors = scoreDoctors({ specialtyId: symptom.specialtyId, symptomId: symptom.id, now, limit: 3 }).map(
    (s): TriageDoctor => {
      const agg = reviewAggregate(s.doctor.id);
      return {
        id: s.doctor.id,
        name: s.doctor.name,
        specialtyId: s.doctor.specialtyId,
        feeToman: s.doctor.feeToman,
        rating: agg.average,
        reviewsCount: agg.count,
        earliestDateKey: s.earliestSlot?.dateKey ?? null,
        earliestTime: s.earliestSlot?.time ?? null,
      };
    },
  );
  return {
    text: l(
      `بر اساس علائمی که گفتید، پیشنهاد می‌کنم به متخصص ${specialty.fa} مراجعه کنید. ${urgencyLine(urgency).fa} نزدیک‌ترین پزشک‌های در دسترس:`,
      `Based on the symptoms you described, I suggest seeing a ${specialty.en} specialist. ${urgencyLine(urgency).en} The soonest available doctors are:`,
    ),
    chips: [],
    done: true,
    redFlag: false,
    result: {
      symptomId: symptom.id,
      specialtyId: symptom.specialtyId,
      specialtyName: specialty,
      urgency,
      doctors,
    },
  };
}

/* ------------------------------------------------------------------ */
/* AI visit summary                                                    */
/* ------------------------------------------------------------------ */

export interface VisitSummaryInput {
  notes: LocalizedText;
  specialtyId: string;
  prescriptionItems: { name: LocalizedText }[];
}

export interface VisitSummaryContent {
  chiefComplaint: LocalizedText;
  findings: LocalizedText;
  recommendations: LocalizedText;
  prescriptionNote: LocalizedText | null;
}

const SPECIALTY_AFTERCARE: Record<string, LocalizedText> = {
  cardiology: l(
    "فشار خون خود را به‌طور منظم پایش کنید و داروها را سر وقت مصرف کنید. از مصرف نمک زیاد و فعالیت سنگین ناگهانی خودداری کنید.",
    "Monitor your blood pressure regularly and take medication on schedule. Avoid excess salt and sudden heavy exertion.",
  ),
  dermatology: l(
    "از قرار گرفتن طولانی در معرض آفتاب خودداری کنید، از مرطوب‌کننده مناسب استفاده کنید و محل درمان را نخارانید.",
    "Avoid prolonged sun exposure, use a suitable moisturiser, and do not scratch the treated area.",
  ),
  pediatrics: l(
    "واکسیناسیون و پایش رشد کودک را طبق برنامه ادامه دهید و دمای بدن کودک را در روزهای اول زیر نظر بگیرید.",
    "Continue vaccinations and growth monitoring on schedule, and watch the child's temperature over the first days.",
  ),
  orthopedics: l(
    "از بلند کردن اجسام سنگین خودداری کنید، تمرین‌های تجویزشده را منظم انجام دهید و در صورت افزایش درد برگردید.",
    "Avoid lifting heavy objects, do the prescribed exercises regularly, and return if the pain increases.",
  ),
  ophthalmology: l(
    "از مالیدن چشم‌ها خودداری کنید، در نور شدید از عینک آفتابی استفاده کنید و در صورت تاری دید یا درد برگردید.",
    "Do not rub your eyes, wear sunglasses in bright light, and return if vision blurs or pain appears.",
  ),
  dentistry: l(
    "دو بار در روز مسواک بزنید، از نخ دندان استفاده کنید و از خوردن غذای خیلی داغ یا سرد در روز اول خودداری کنید.",
    "Brush twice a day, use dental floss, and avoid very hot or cold food on the first day.",
  ),
  psychology: l(
    "تمرین‌های تنفسی و خواب منظم را ادامه دهید و در صورت تشدید علائم، جلسه پیگیری را زودتر رزرو کنید.",
    "Continue breathing exercises and regular sleep, and book a follow-up sooner if symptoms worsen.",
  ),
  internal: l(
    "رژیم غذایی متعادل و فعالیت بدنی منظم را ادامه دهید و آزمایش‌های دوره‌ای را فراموش نکنید.",
    "Keep a balanced diet and regular physical activity, and do not skip periodic lab tests.",
  ),
};

function firstSentence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const match = /^[^.!؟\n]+/.exec(trimmed);
  const sentence = (match?.[0] ?? trimmed).trim();
  return sentence.length > 200 ? `${sentence.slice(0, 200)}…` : sentence;
}

/**
 * Build a structured visit summary from the doctor's raw notes. The
 * demo engine never invents clinical facts: the complaint is the
 * first sentence of the notes, the findings are the notes themselves,
 * and the recommendations are fixed generic aftercare lines per
 * specialty plus a medication line (only when a prescription exists)
 * and an urgent-care line. A real LLM provider would replace this
 * function behind the same interface.
 */
export function buildVisitSummary(input: VisitSummaryInput): VisitSummaryContent {
  const specialty = specialtyName(input.specialtyId);
  const faNotes = input.notes.fa.trim();
  const enNotes = input.notes.en.trim();
  const chiefComplaint = l(
    firstSentence(faNotes) || `ویزیت ${specialty.fa}`,
    firstSentence(enNotes) || `${specialty.en} visit`,
  );
  const findings = l(
    faNotes.slice(0, 1000) || "یادداشت اضافه‌ای ثبت نشده است.",
    enNotes.slice(0, 1000) || "No additional notes were recorded.",
  );
  const aftercare = SPECIALTY_AFTERCARE[input.specialtyId] ?? l(
    "توصیه‌های پزشک را دنبال کنید و در صورت تشدید علائم برگردید.",
    "Follow your doctor's advice and return if symptoms worsen.",
  );
  const medicationLine =
    input.prescriptionItems.length > 0
      ? l("داروها را دقیقاً طبق دستور مصرف کنید و دوره درمان را کامل کنید.", "Take all medication exactly as prescribed and complete the course.")
      : null;
  const urgentLine = l(
    "در صورت بروز علائم خطرناک (درد قفسه سینه، تنگی نفس شدید یا از دست دادن هوشیاری) فوراً به اورژانس مراجعه کنید.",
    "Seek emergency care immediately if red-flag symptoms appear (chest pain, severe breathlessness, loss of consciousness).",
  );
  const recommendations = l(
    [aftercare.fa, medicationLine?.fa, urgentLine.fa].filter(Boolean).join(" "),
    [aftercare.en, medicationLine?.en, urgentLine.en].filter(Boolean).join(" "),
  );
  const prescriptionNote =
    input.prescriptionItems.length > 0
      ? l(
          `داروهای تجویزشده: ${input.prescriptionItems.map((i) => i.name.fa).join("، ")}`,
          `Prescribed: ${input.prescriptionItems.map((i) => i.name.en).join(", ")}`,
        )
      : null;
  return { chiefComplaint, findings, recommendations, prescriptionNote };
}

/* ------------------------------------------------------------------ */
/* AI visit-summary store (patient record)                             */
/* ------------------------------------------------------------------ */

export interface AiVisitSummary {
  id: string;
  appointmentId: string;
  patientId: string;
  doctorId: string;
  clinicId: string;
  content: VisitSummaryContent;
  /** Which engine wrote this summary — always "demo" until an LLM lands. */
  provider: "demo";
  createdAt: number;
}

let summaryCounter = 0;

export class AiSummaryStore {
  private summaries: AiVisitSummary[] = [];

  /** Phase 9 write-through hook (see server/db-sync.ts). */
  onWrite?: () => void;

  private changed(): void {
    this.onWrite?.();
  }

  /** Hydration path: load a row verbatim, exactly once per id. */
  restore(summary: AiVisitSummary): void {
    if (!this.summaries.some((s) => s.id === summary.id)) {
      this.summaries.push({ ...summary, content: { ...summary.content } });
    }
  }

  /**
   * Save (or replace) the summary for one appointment — one summary
   * per visit, so a re-generated summary overwrites instead of
   * duplicating.
   */
  save(input: Omit<AiVisitSummary, "id" | "createdAt"> & { createdAt?: number }): AiVisitSummary {
    const existing = this.summaries.find((s) => s.appointmentId === input.appointmentId);
    if (existing) {
      existing.content = { ...input.content };
      existing.createdAt = input.createdAt ?? Date.now();
      this.changed();
      return { ...existing, content: { ...existing.content } };
    }
    summaryCounter += 1;
    const summary: AiVisitSummary = {
      ...input,
      id: `aisum-${Date.now().toString(36)}-${summaryCounter}`,
      createdAt: input.createdAt ?? Date.now(),
    };
    this.summaries.push(summary);
    this.changed();
    return { ...summary, content: { ...summary.content } };
  }

  /** The summary for one visit — only for the patient who owns it. */
  forAppointment(patientId: string, appointmentId: string): AiVisitSummary | undefined {
    const found = this.summaries.find((s) => s.appointmentId === appointmentId && s.patientId === patientId);
    return found ? { ...found, content: { ...found.content } } : undefined;
  }

  /**
   * The summary for one visit, whoever asks — the visit-room and
   * doctor paths use this AFTER their own party check. Never expose
   * it without that check.
   */
  byAppointment(appointmentId: string): AiVisitSummary | undefined {
    const found = this.summaries.find((s) => s.appointmentId === appointmentId);
    return found ? { ...found, content: { ...found.content } } : undefined;
  }

  listForPatient(patientId: string): AiVisitSummary[] {
    return this.summaries
      .filter((s) => s.patientId === patientId)
      .map((s) => ({ ...s, content: { ...s.content } }));
  }
}

const aiGlobal = globalThis as unknown as { __medoraAiSummaries?: AiSummaryStore };
export const aiSummaryStore: AiSummaryStore = (aiGlobal.__medoraAiSummaries ??= new AiSummaryStore());

/* ------------------------------------------------------------------ */
/* Provider interface + selection                                      */
/* ------------------------------------------------------------------ */

/**
 * The one interface every AI engine behind Medora implements. A real
 * LLM provider needs exactly these two methods — triage over a
 * transcript, and a structured summary from visit notes — and nothing
 * else in the codebase changes when it arrives.
 */
export interface AiProvider {
  readonly name: string;
  triage(input: TriageInput): TriageReply;
  buildVisitSummary(input: VisitSummaryInput): VisitSummaryContent;
}

export class AiError extends Error {
  readonly code: "llm_not_configured";
  constructor(code: AiError["code"], message: string) {
    super(message);
    this.name = "AiError";
    this.code = code;
  }
}

export const demoAiProvider: AiProvider = {
  name: "demo",
  triage: runTriage,
  buildVisitSummary,
};

/**
 * Select the engine by env. Default is "demo" so the feature works
 * offline everywhere. AI_PROVIDER=openai requires AI_API_KEY and an
 * OpenAI-compatible provider class implementing AiProvider — until
 * one is added, selecting it is a typed error, not a silent fallback.
 */
export function getAiProvider(): AiProvider {
  const configured = (process.env.AI_PROVIDER ?? "demo").toLowerCase();
  if (configured === "demo") return demoAiProvider;
  throw new AiError(
    "llm_not_configured",
    configured === "openai" && !process.env.AI_API_KEY
      ? "AI_PROVIDER=openai requires AI_API_KEY"
      : `No AI provider named "${configured}" is implemented yet`,
  );
}
