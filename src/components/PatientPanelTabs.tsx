"use client";

import {
  Bell,
  BellRing,
  CalendarClock,
  FileText,
  LayoutDashboard,
  Sparkles,
  Star,
  User,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useRef, type KeyboardEvent } from "react";
import { AiTriageChat } from "./AiTriageChat";
import { MedicalRecord } from "./MedicalRecord";
import { MyAppointments } from "./MyAppointments";
import { MyReviews } from "./MyReviews";
import { NotificationsFeed } from "./NotificationsFeed";
import { PatientDashboard } from "./PatientDashboard";
import { ProfileForm } from "./ProfileForm";
import { WaitlistSection } from "./WaitlistSection";
import { PATIENT_TABS, resolvePatientTab, type PatientTabId } from "@/lib/patient-tabs";

/**
 * Tabbed patient panel (Phase 11): the stacked panel page had grown
 * into one very long scroll (dashboard, appointments, triage,
 * notifications, record, profile, waitlist). Each section now lives
 * in its own tab, so only one section is on screen at a time.
 *
 * The active tab is URL state (?tab=…), so a tab is deep-linkable
 * and survives reload; a payment return (?payment=success|failed)
 * opens the appointments tab so its banner stays visible. Only the
 * active panel mounts — its data fetching and SSE stream start when
 * the tab opens and stop when it closes. Tabs follow the WAI-ARIA
 * pattern (tablist/tab/tabpanel, roving tabindex, arrow-key
 * navigation that respects RTL: in Persian, Left moves forward).
 */

const TAB_ICONS: Record<PatientTabId, LucideIcon> = {
  dashboard: LayoutDashboard,
  appointments: CalendarClock,
  notifications: Bell,
  triage: Sparkles,
  record: FileText,
  reviews: Star,
  waitlist: BellRing,
  profile: User,
};

const TAB_LABEL_KEYS: Record<PatientTabId, string> = {
  dashboard: "tabDashboard",
  appointments: "tabAppointments",
  notifications: "tabNotifications",
  triage: "tabTriage",
  record: "tabRecord",
  reviews: "tabReviews",
  waitlist: "tabWaitlist",
  profile: "tabProfile",
};

export function PatientPanelTabs() {
  const t = useTranslations("Patient");
  const locale = useLocale();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const activeTab = resolvePatientTab(searchParams.get("tab"), searchParams.get("payment"));

  const selectTab = useCallback(
    (id: PatientTabId) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set("tab", id);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  function onTabListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const current = PATIENT_TABS.indexOf(activeTab);
    const rtl = locale === "fa";
    let next: number | null = null;
    if (event.key === "Home") next = 0;
    else if (event.key === "End") next = PATIENT_TABS.length - 1;
    else if (event.key === "ArrowRight") next = (current + (rtl ? -1 : 1) + PATIENT_TABS.length) % PATIENT_TABS.length;
    else if (event.key === "ArrowLeft") next = (current + (rtl ? 1 : -1) + PATIENT_TABS.length) % PATIENT_TABS.length;
    if (next === null) return;
    event.preventDefault();
    const id = PATIENT_TABS[next];
    selectTab(id);
    tabRefs.current[next]?.focus();
  }

  return (
    <div>
      <div
        role="tablist"
        aria-label={t("panelTabsLabel")}
        onKeyDown={onTabListKeyDown}
        className="mt-5 flex gap-1 overflow-x-auto rounded-2xl border border-border bg-surface p-1.5"
      >
        {PATIENT_TABS.map((id, i) => {
          const Icon = TAB_ICONS[id];
          const selected = id === activeTab;
          return (
            <button
              key={id}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`patient-tab-${id}`}
              aria-selected={selected}
              aria-controls={`patient-tabpanel-${id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => selectTab(id)}
              className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-bold transition ${
                selected ? "bg-primary text-primary-foreground" : "text-muted hover:bg-surface-muted hover:text-foreground"
              }`}
            >
              <Icon className="h-4 w-4" />
              {t(TAB_LABEL_KEYS[id])}
            </button>
          );
        })}
      </div>

      <div role="tabpanel" id={`patient-tabpanel-${activeTab}`} aria-labelledby={`patient-tab-${activeTab}`}>
        {activeTab === "dashboard" && <PatientDashboard onViewAllNotifications={() => selectTab("notifications")} />}
        {activeTab === "appointments" && <MyAppointments />}
        {activeTab === "notifications" && <NotificationsFeed />}
        {activeTab === "triage" && <AiTriageChat />}
        {activeTab === "record" && <MedicalRecord />}
        {activeTab === "reviews" && <MyReviews />}
        {activeTab === "waitlist" && <WaitlistSection />}
        {activeTab === "profile" && <ProfileForm />}
      </div>
    </div>
  );
}
