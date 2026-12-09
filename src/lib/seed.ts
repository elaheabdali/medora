import { deriveSlots } from "./schedule";
import type { Clinic, DaySchedule, Doctor, LocalizedText, Specialty } from "./types";

/**
 * Phase 1 seed data (in-memory; Prisma/Neon arrives in a later phase).
 * 3 clinics (tenants), 8 specialties, 5 cities, 5 insurers, 14 doctors.
 * All display fields are bilingual so both locales render real content.
 *
 * Phase 5 note: CLINICS and DOCTORS are the live directory records, not
 * frozen fixtures — the doctor/clinic panels mutate them through the
 * helpers at the bottom of this file (schedule edits, doctor add /
 * deactivate, clinic settings), and because discovery, the tenant layer
 * and the booking engine all read through `getDoctor` / `getClinic` /
 * these arrays, a panel edit is immediately visible everywhere. The
 * arrays themselves are never reassigned, only their records change.
 */

export const CITIES: { id: string; name: LocalizedText }[] = [
  { id: "tehran", name: { fa: "تهران", en: "Tehran" } },
  { id: "mashhad", name: { fa: "مشهد", en: "Mashhad" } },
  { id: "isfahan", name: { fa: "اصفهان", en: "Isfahan" } },
  { id: "shiraz", name: { fa: "شیراز", en: "Shiraz" } },
  { id: "tabriz", name: { fa: "تبریز", en: "Tabriz" } },
];

export const INSURANCES: { id: string; name: LocalizedText }[] = [
  { id: "tamin", name: { fa: "تأمین اجتماعی", en: "Social Security (Tamin)" } },
  { id: "khadamat", name: { fa: "خدمات درمانی", en: "Health Services" } },
  { id: "niroo", name: { fa: "نیروهای مسلح", en: "Armed Forces" } },
  { id: "dana", name: { fa: "دانا (تکمیلی)", en: "Dana (Supplementary)" } },
  { id: "asia", name: { fa: "آسیا (تکمیلی)", en: "Asia (Supplementary)" } },
];

export const SPECIALTIES: Specialty[] = [
  { id: "cardiology", name: { fa: "قلب و عروق", en: "Cardiology" }, icon: "heart-pulse" },
  { id: "dermatology", name: { fa: "پوست و مو", en: "Dermatology" }, icon: "sparkles" },
  { id: "pediatrics", name: { fa: "کودکان", en: "Pediatrics" }, icon: "baby" },
  { id: "orthopedics", name: { fa: "ارتوپدی", en: "Orthopedics" }, icon: "bone" },
  { id: "ophthalmology", name: { fa: "چشم‌پزشکی", en: "Ophthalmology" }, icon: "eye" },
  { id: "dentistry", name: { fa: "دندان‌پزشکی", en: "Dentistry" }, icon: "stethoscope" },
  { id: "psychology", name: { fa: "روان‌شناسی", en: "Psychology" }, icon: "brain" },
  { id: "internal", name: { fa: "داخلی", en: "Internal Medicine" }, icon: "activity" },
];

function createClinics(): Clinic[] {
  return [
  {
    id: "pars-clinic",
    name: { fa: "کلینیک پارس", en: "Pars Clinic" },
    cityId: "tehran",
    city: { fa: "تهران", en: "Tehran" },
    address: { fa: "تهران، خیابان ولیعصر، بالاتر از پارک ساعی، پلاک ۲۴۰۰", en: "2400 Valiasr St, above Saee Park, Tehran" },
    phone: "021-88770011",
    rating: 4.7,
    insurances: ["tamin", "khadamat", "niroo", "dana", "asia"],
  },
  {
    id: "mehr-clinic",
    name: { fa: "درمانگاه مهر", en: "Mehr Medical Center" },
    cityId: "mashhad",
    city: { fa: "مشهد", en: "Mashhad" },
    address: { fa: "مشهد، بلوار احمدآباد، نبش خیابان عدالت", en: "Ahmadabad Blvd, corner of Edalat St, Mashhad" },
    phone: "051-38440022",
    rating: 4.5,
    insurances: ["tamin", "khadamat", "dana"],
  },
  {
    id: "sina-clinic",
    name: { fa: "کلینیک سینا", en: "Sina Clinic" },
    cityId: "isfahan",
    city: { fa: "اصفهان", en: "Isfahan" },
    address: { fa: "اصفهان، خیابان شمس‌آبادی، ساختمان پزشکان سینا", en: "Shamsabadi St, Sina Medical Building, Isfahan" },
    phone: "031-32220033",
    rating: 4.6,
    insurances: ["khadamat", "asia", "dana"],
  },
  ];
}

/**
 * Working-hours blocks (Phase 3 model): a block is a start/end pair plus a
 * slot length; the day's slot start times are derived from it, never
 * hand-listed, so the booking engine and the UI can never disagree.
 */
const SLOT_MINUTES = 30;
const MORNING = { start: "09:00", end: "11:30" };
const EVENING = { start: "16:00", end: "19:00" };
/** Weekday numbers: 0 Sun, 1 Mon, 2 Tue, 3 Wed, 4 Thu, 5 Fri, 6 Sat. */
const SAT_TO_WED = [6, 0, 1, 2, 3];
const SAT_TO_THU = [6, 0, 1, 2, 3, 4];

function schedule(days: number[], block: { start: string; end: string }) {
  return [0, 1, 2, 3, 4, 5, 6].map((weekday) => {
    const works = days.includes(weekday);
    return {
      weekday,
      start: works ? block.start : null,
      end: works ? block.end : null,
      slotMinutes: SLOT_MINUTES,
      slots: works ? deriveSlots(block.start, block.end, SLOT_MINUTES) : [],
    };
  });
}

function createDoctors(): Doctor[] {
  return [
  {
    id: "dr-sara-mohammadi",
    name: { fa: "دکتر سارا محمدی", en: "Dr. Sara Mohammadi" },
    specialtyId: "cardiology",
    clinicId: "pars-clinic",
    cityId: "tehran",
    city: { fa: "تهران", en: "Tehran" },
    insurances: ["tamin", "khadamat", "dana"],
    visitTypes: ["in-person", "online"],
    rating: 4.9,
    reviewsCount: 412,
    feeToman: 350000,
    experienceYears: 14,
    bio: {
      fa: "فوق تخصص قلب و عروق با تمرکز بر پیشگیری، اکوکاردیوگرافی و مدیریت فشار خون. عضو هیئت علمی و دارای بورد تخصصی.",
      en: "Cardiologist focused on prevention, echocardiography and hypertension management. Board certified with 14 years of clinical practice.",
    },
    weeklySchedule: schedule(SAT_TO_WED, MORNING),
    bookedSeed: 3,
  },
  {
    id: "dr-ali-rezaei",
    name: { fa: "دکتر علی رضایی", en: "Dr. Ali Rezaei" },
    specialtyId: "orthopedics",
    clinicId: "pars-clinic",
    cityId: "tehran",
    city: { fa: "تهران", en: "Tehran" },
    insurances: ["tamin", "niroo"],
    visitTypes: ["in-person"],
    rating: 4.7,
    reviewsCount: 268,
    feeToman: 300000,
    experienceYears: 11,
    bio: {
      fa: "متخصص ارتوپدی و جراحی مفاصل؛ درمان آسیب‌های ورزشی، آرتروز و شکستگی‌ها با رویکرد کم‌تهاجمی.",
      en: "Orthopedic surgeon specialising in sports injuries, joint replacement and minimally invasive fracture care.",
    },
    weeklySchedule: schedule(SAT_TO_THU, EVENING),
    bookedSeed: 7,
  },
  {
    id: "dr-maryam-karimi",
    name: { fa: "دکتر مریم کریمی", en: "Dr. Maryam Karimi" },
    specialtyId: "dermatology",
    clinicId: "pars-clinic",
    cityId: "tehran",
    city: { fa: "تهران", en: "Tehran" },
    insurances: ["khadamat", "asia"],
    visitTypes: ["in-person", "online"],
    rating: 4.8,
    reviewsCount: 531,
    feeToman: 280000,
    experienceYears: 9,
    bio: {
      fa: "متخصص پوست، مو و زیبایی؛ درمان آکنه و ریزش مو، لیزر و جوان‌سازی پوست با پروتکل‌های مبتنی بر شواهد.",
      en: "Dermatologist covering medical and aesthetic dermatology — acne, hair loss, laser and evidence-based skin rejuvenation.",
    },
    weeklySchedule: schedule(SAT_TO_WED, EVENING),
    bookedSeed: 1,
  },
  {
    id: "dr-reza-hosseini",
    name: { fa: "دکتر رضا حسینی", en: "Dr. Reza Hosseini" },
    specialtyId: "pediatrics",
    clinicId: "mehr-clinic",
    cityId: "mashhad",
    city: { fa: "مشهد", en: "Mashhad" },
    insurances: ["tamin", "khadamat"],
    visitTypes: ["in-person", "online"],
    rating: 4.9,
    reviewsCount: 689,
    feeToman: 220000,
    experienceYears: 16,
    bio: {
      fa: "متخصص کودکان و نوزادان؛ پایش رشد، واکسیناسیون و درمان بیماری‌های شایع کودکان با رویکرد آرام و خانواده‌محور.",
      en: "Pediatrician with 16 years of experience in growth monitoring, vaccination and family-centred child care.",
    },
    weeklySchedule: schedule(SAT_TO_THU, MORNING),
    bookedSeed: 5,
  },
  {
    id: "dr-zahra-ahmadi",
    name: { fa: "دکتر زهرا احمدی", en: "Dr. Zahra Ahmadi" },
    specialtyId: "ophthalmology",
    clinicId: "mehr-clinic",
    cityId: "mashhad",
    city: { fa: "مشهد", en: "Mashhad" },
    insurances: ["tamin", "dana"],
    visitTypes: ["in-person"],
    rating: 4.6,
    reviewsCount: 197,
    feeToman: 320000,
    experienceYears: 12,
    bio: {
      fa: "متخصص چشم‌پزشکی؛ جراحی آب مروارید، لیزیک و درمان بیماری‌های شبکیه با تجهیزات به‌روز.",
      en: "Ophthalmologist performing cataract and refractive surgery and treating retinal disease with modern equipment.",
    },
    weeklySchedule: schedule([6, 1, 3], MORNING),
    bookedSeed: 9,
  },
  {
    id: "dr-amir-naderi",
    name: { fa: "دکتر امیر نادری", en: "Dr. Amir Naderi" },
    specialtyId: "dentistry",
    clinicId: "sina-clinic",
    cityId: "isfahan",
    city: { fa: "اصفهان", en: "Isfahan" },
    insurances: ["asia", "dana"],
    visitTypes: ["in-person"],
    rating: 4.7,
    reviewsCount: 344,
    feeToman: 180000,
    experienceYears: 8,
    bio: {
      fa: "دندان‌پزشک؛ ایمپلنت، درمان ریشه و دندان‌پزشکی زیبایی با برنامه‌ریزی دیجیتال لبخند.",
      en: "Dentist covering implants, root canal therapy and cosmetic dentistry with digital smile design.",
    },
    weeklySchedule: schedule(SAT_TO_THU, EVENING),
    bookedSeed: 2,
  },
  {
    id: "dr-leila-sadeghi",
    name: { fa: "دکتر لیلا صادقی", en: "Dr. Leila Sadeghi" },
    specialtyId: "psychology",
    clinicId: "sina-clinic",
    cityId: "isfahan",
    city: { fa: "اصفهان", en: "Isfahan" },
    insurances: ["khadamat"],
    visitTypes: ["online"],
    rating: 5.0,
    reviewsCount: 458,
    feeToman: 250000,
    experienceYears: 10,
    bio: {
      fa: "روان‌شناس بالینی؛ درمان شناختی‌رفتاری برای اضطراب و افسردگی، مشاوره فردی و زوج‌درمانی — جلسات کاملاً آنلاین.",
      en: "Clinical psychologist offering CBT for anxiety and depression, individual and couples counselling — fully online sessions.",
    },
    weeklySchedule: schedule(SAT_TO_THU, EVENING),
    bookedSeed: 4,
  },
  {
    id: "dr-hossein-azizi",
    name: { fa: "دکتر حسین عزیزی", en: "Dr. Hossein Azizi" },
    specialtyId: "internal",
    clinicId: "pars-clinic",
    cityId: "tehran",
    city: { fa: "تهران", en: "Tehran" },
    insurances: ["tamin", "khadamat", "niroo"],
    visitTypes: ["in-person", "online"],
    rating: 4.5,
    reviewsCount: 233,
    feeToman: 240000,
    experienceYears: 18,
    bio: {
      fa: "متخصص بیماری‌های داخلی؛ مدیریت دیابت، تیروئید و بیماری‌های مزمن با پایش منظم و برنامه درمانی شخصی‌سازی‌شده.",
      en: "Internist managing diabetes, thyroid and chronic disease with regular monitoring and personalised treatment plans.",
    },
    weeklySchedule: schedule(SAT_TO_WED, MORNING),
    bookedSeed: 6,
  },
  {
    id: "dr-niloofar-rahimi",
    name: { fa: "دکتر نیلوفر رحیمی", en: "Dr. Niloofar Rahimi" },
    specialtyId: "cardiology",
    clinicId: "sina-clinic",
    cityId: "isfahan",
    city: { fa: "اصفهان", en: "Isfahan" },
    insurances: ["khadamat", "asia"],
    visitTypes: ["in-person", "online"],
    rating: 4.8,
    reviewsCount: 301,
    feeToman: 330000,
    experienceYears: 13,
    bio: {
      fa: "متخصص قلب و عروق؛ تست ورزش، هولتر و ارزیابی ریسک قلبی برای بیماران پرخطر و ورزشکاران.",
      en: "Cardiologist offering stress testing, Holter monitoring and cardiac risk assessment for high-risk patients and athletes.",
    },
    weeklySchedule: schedule([6, 0, 2, 4], EVENING),
    bookedSeed: 8,
  },
  {
    id: "dr-kiarash-moradi",
    name: { fa: "دکتر کیارش مرادی", en: "Dr. Kiarash Moradi" },
    specialtyId: "dermatology",
    clinicId: "mehr-clinic",
    cityId: "mashhad",
    city: { fa: "مشهد", en: "Mashhad" },
    insurances: ["tamin", "asia"],
    visitTypes: ["in-person"],
    rating: 4.4,
    reviewsCount: 156,
    feeToman: 260000,
    experienceYears: 7,
    bio: {
      fa: "متخصص پوست و مو؛ درمان بیماری‌های پوستی مزمن، نقشه‌برداری خال و جراحی‌های سرپایی پوست.",
      en: "Dermatologist treating chronic skin disease, mole mapping and outpatient skin surgery.",
    },
    weeklySchedule: schedule([0, 1, 2, 3], MORNING),
    bookedSeed: 11,
  },
  {
    id: "dr-fatemeh-nouri",
    name: { fa: "دکتر فاطمه نوری", en: "Dr. Fatemeh Nouri" },
    specialtyId: "pediatrics",
    clinicId: "pars-clinic",
    cityId: "tehran",
    city: { fa: "تهران", en: "Tehran" },
    insurances: ["tamin", "dana", "asia"],
    visitTypes: ["in-person", "online"],
    rating: 4.9,
    reviewsCount: 502,
    feeToman: 230000,
    experienceYears: 12,
    bio: {
      fa: "متخصص کودکان؛ تغذیه نوزاد، اختلالات خواب کودک و ویزیت‌های دوره‌ای رشد با گزارش قابل فهم برای والدین.",
      en: "Pediatrician covering infant nutrition, child sleep disorders and developmental check-ups with clear parent reports.",
    },
    weeklySchedule: schedule(SAT_TO_THU, MORNING),
    bookedSeed: 13,
  },
  {
    id: "dr-davoud-shams",
    name: { fa: "دکتر داوود شمس", en: "Dr. Davoud Shams" },
    specialtyId: "ophthalmology",
    clinicId: "pars-clinic",
    cityId: "shiraz",
    city: { fa: "شیراز", en: "Shiraz" },
    insurances: ["tamin", "khadamat"],
    visitTypes: ["in-person"],
    rating: 4.6,
    reviewsCount: 189,
    feeToman: 310000,
    experienceYears: 15,
    bio: {
      fa: "فوق تخصص قرنیه؛ پیوند قرنیه، جراحی عیوب انکساری و درمان قوز قرنیه.",
      en: "Cornea specialist performing corneal transplant, refractive surgery and keratoconus treatment.",
    },
    weeklySchedule: schedule([6, 2, 4], MORNING),
    bookedSeed: 15,
  },
  {
    id: "dr-shirin-bahrami",
    name: { fa: "دکتر شیرین بهرامی", en: "Dr. Shirin Bahrami" },
    specialtyId: "psychology",
    clinicId: "pars-clinic",
    cityId: "tabriz",
    city: { fa: "تبریز", en: "Tabriz" },
    insurances: ["dana"],
    visitTypes: ["online", "in-person"],
    rating: 4.8,
    reviewsCount: 276,
    feeToman: 240000,
    experienceYears: 9,
    bio: {
      fa: "روان‌شناس؛ مشاوره خانواده، مدیریت استرس شغلی و درمان اختلالات خواب — حضوری در تبریز و آنلاین.",
      en: "Psychologist offering family counselling, occupational stress management and sleep therapy — in Tabriz and online.",
    },
    weeklySchedule: schedule(SAT_TO_WED, EVENING),
    bookedSeed: 17,
  },
  {
    id: "dr-pedram-vali",
    name: { fa: "دکتر پدرام ولی", en: "Dr. Pedram Vali" },
    specialtyId: "internal",
    clinicId: "sina-clinic",
    cityId: "shiraz",
    city: { fa: "شیراز", en: "Shiraz" },
    insurances: ["niroo", "khadamat"],
    visitTypes: ["in-person", "online"],
    rating: 4.5,
    reviewsCount: 142,
    feeToman: 210000,
    experienceYears: 6,
    bio: {
      fa: "متخصص داخلی؛ غربالگری سلامت، مدیریت چربی و فشار خون و چکاپ‌های سالانه پیشگیرانه.",
      en: "Internist focused on health screening, lipid and blood-pressure management and preventive annual check-ups.",
    },
    weeklySchedule: schedule(SAT_TO_THU, MORNING),
    bookedSeed: 19,
  },
  ];
}

/**
 * The live directory arrays, pinned to `globalThis`.
 *
 * Why: in a Next.js production build, React Server Components and
 * route handlers run in separate module layers of the same process and
 * can each instantiate this module — two copies of the directory would
 * silently diverge (a settings edit in an API route would never reach
 * a server-rendered page). Pinning the arrays on globalThis (the same
 * pattern Prisma uses for its client) guarantees exactly one shared
 * directory per process. Phase 8 replaces this with the database.
 */
const directoryGlobal = globalThis as unknown as {
  __medoraClinics?: Clinic[];
  __medoraDoctors?: Doctor[];
};

export const CLINICS: Clinic[] = (directoryGlobal.__medoraClinics ??= createClinics());
export const DOCTORS: Doctor[] = (directoryGlobal.__medoraDoctors ??= createDoctors());

export function getClinic(id: string): Clinic {
  const clinic = CLINICS.find((c) => c.id === id);
  if (!clinic) throw new Error(`Unknown clinic: ${id}`);
  return clinic;
}

export function getSpecialty(id: string): Specialty {
  const specialty = SPECIALTIES.find((s) => s.id === id);
  if (!specialty) throw new Error(`Unknown specialty: ${id}`);
  return specialty;
}

export function getDoctor(id: string): Doctor | undefined {
  return DOCTORS.find((d) => d.id === id);
}

export function insuranceName(id: string): LocalizedText {
  return INSURANCES.find((i) => i.id === id)?.name ?? { fa: id, en: id };
}

export function cityName(id: string): LocalizedText {
  return CITIES.find((c) => c.id === id)?.name ?? { fa: id, en: id };
}

/* ------------------------------------------------------------------ */
/* Phase 5 directory mutations                                         */
/*                                                                     */
/* The doctor/clinic panels write through these helpers only. They     */
/* mutate the live records in place, so every reader (discovery, the   */
/* booking engine, the tenant layer, doctor pages) sees the change on  */
/* its next read — there is no second copy of the directory to sync.   */
/* Authorisation is the caller's job (see lib/staff.ts); these helpers */
/* only perform the write.                                             */
/* ------------------------------------------------------------------ */

/**
 * Phase 8: optional write-through hook (set by server/db-sync.ts when
 * DATABASE_URL is configured). Called after every directory mutation
 * so the durable store follows the in-memory one; undefined in tests
 * and in memory-only mode, where it is a no-op. Pinned to `globalThis`
 * (not a module-level `let`): the instrumentation layer and the
 * route-handler layer can hold separate module instances of this file
 * (the Phase 5 module-split bug class; see the note above).
 */
const directoryHookGlobal = globalThis as unknown as { __medoraDirectoryOnWrite?: () => void };

export function setDirectoryOnWrite(fn: (() => void) | undefined): void {
  directoryHookGlobal.__medoraDirectoryOnWrite = fn;
}

function directoryChanged(): void {
  directoryHookGlobal.__medoraDirectoryOnWrite?.();
}

/** A doctor is bookable/discoverable unless explicitly deactivated. */
export function isDoctorActive(doctor: Doctor): boolean {
  return doctor.active !== false;
}

/** Replace a doctor's weekly schedule (slots already derived). */
export function updateDoctorSchedule(doctorId: string, weeklySchedule: DaySchedule[]): Doctor | undefined {
  const doctor = DOCTORS.find((d) => d.id === doctorId);
  if (!doctor) return undefined;
  doctor.weeklySchedule = weeklySchedule.map((d) => ({ ...d, slots: [...d.slots] }));
  directoryChanged();
  return doctor;
}

/** Add a new doctor record to the directory (used by the clinic panel). */
export function addDoctor(doctor: Doctor): Doctor {
  DOCTORS.push(doctor);
  directoryChanged();
  return doctor;
}

/** Activate/deactivate a doctor; returns the updated record. */
export function setDoctorActive(doctorId: string, active: boolean): Doctor | undefined {
  const doctor = DOCTORS.find((d) => d.id === doctorId);
  if (!doctor) return undefined;
  doctor.active = active;
  directoryChanged();
  return doctor;
}

/**
 * Phase 10: fold one verified review into the doctor's live rating
 * aggregate (the seed rating/count is the historical baseline — see
 * lib/reviews.ts). The caller owns the arithmetic; this only writes
 * the record and fires the write-through hook.
 */
export function updateDoctorRating(doctorId: string, rating: number, reviewsCount: number): Doctor | undefined {
  const doctor = DOCTORS.find((d) => d.id === doctorId);
  if (!doctor) return undefined;
  doctor.rating = rating;
  doctor.reviewsCount = reviewsCount;
  directoryChanged();
  return doctor;
}

export interface ClinicSettingsPatch {
  name?: LocalizedText;
  address?: LocalizedText;
  phone?: string;
  insurances?: string[];
}

/** Apply a clinic settings patch (own-clinic checks live in lib/staff.ts). */
export function updateClinic(clinicId: string, patch: ClinicSettingsPatch): Clinic | undefined {
  const clinic = CLINICS.find((c) => c.id === clinicId);
  if (!clinic) return undefined;
  if (patch.name) clinic.name = { ...patch.name };
  if (patch.address) clinic.address = { ...patch.address };
  if (patch.phone) clinic.phone = patch.phone;
  if (patch.insurances) clinic.insurances = [...patch.insurances];
  directoryChanged();
  return clinic;
}
