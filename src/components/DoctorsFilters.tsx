"use client";

import { RotateCcw, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { CITIES, INSURANCES, SPECIALTIES } from "@/lib/seed";
import { filtersToQuery } from "@/lib/doctors";
import { EMPTY_FILTERS, type DoctorFilters } from "@/lib/types";
import { FieldLabel, Input, Select } from "./ui/Field";

/**
 * Discovery filters. The URL is the source of truth: every change writes
 * the filters back to searchParams (shareable links, back-button friendly),
 * and the server page re-renders from those params.
 */
export function DoctorsFilters({ initial, locale }: { initial: DoctorFilters; locale: "fa" | "en" }) {
  const t = useTranslations("Doctors");
  const router = useRouter();
  const pathname = usePathname();
  const [filters, setFilters] = useState<DoctorFilters>(initial);
  const firstRender = useRef(true);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const timer = setTimeout(() => {
      router.replace(`${pathname}${filtersToQuery(filters)}`, { scroll: false });
    }, 250);
    return () => clearTimeout(timer);
  }, [filters, pathname, router]);

  const set = <K extends keyof DoctorFilters>(key: K, value: DoctorFilters[K]) =>
    setFilters((prev) => ({ ...prev, [key]: value }));

  return (
    <div className="rounded-3xl border border-border bg-surface p-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="sm:col-span-2 lg:col-span-1">
          <FieldLabel htmlFor="f-q">{t("searchLabel")}</FieldLabel>
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <Input
              id="f-q"
              value={filters.q}
              onChange={(e) => set("q", e.target.value)}
              placeholder={t("searchPlaceholder")}
              className="ps-9"
            />
          </div>
        </div>
        <div>
          <FieldLabel htmlFor="f-specialty">{t("specialty")}</FieldLabel>
          <Select id="f-specialty" value={filters.specialty} onChange={(e) => set("specialty", e.target.value)}>
            <option value="">{t("allSpecialties")}</option>
            {SPECIALTIES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name[locale]}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <FieldLabel htmlFor="f-city">{t("city")}</FieldLabel>
          <Select id="f-city" value={filters.city} onChange={(e) => set("city", e.target.value)}>
            <option value="">{t("allCities")}</option>
            {CITIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name[locale]}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <FieldLabel htmlFor="f-insurance">{t("insurance")}</FieldLabel>
          <Select id="f-insurance" value={filters.insurance} onChange={(e) => set("insurance", e.target.value)}>
            <option value="">{t("allInsurances")}</option>
            {INSURANCES.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name[locale]}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <FieldLabel htmlFor="f-visit">{t("visitType")}</FieldLabel>
          <Select
            id="f-visit"
            value={filters.visitType}
            onChange={(e) => set("visitType", e.target.value as DoctorFilters["visitType"])}
          >
            <option value="all">{t("allVisitTypes")}</option>
            <option value="in-person">{t("inPerson")}</option>
            <option value="online">{t("online")}</option>
          </Select>
        </div>
        <div>
          <FieldLabel htmlFor="f-sort">{t("sort")}</FieldLabel>
          <Select id="f-sort" value={filters.sort} onChange={(e) => set("sort", e.target.value as DoctorFilters["sort"])}>
            <option value="earliest">{t("sortEarliest")}</option>
            <option value="rating">{t("sortRating")}</option>
            <option value="fee-asc">{t("sortFeeAsc")}</option>
            <option value="fee-desc">{t("sortFeeDesc")}</option>
          </Select>
        </div>
      </div>
      <button
        type="button"
        onClick={() => setFilters(EMPTY_FILTERS)}
        className="mt-3 inline-flex items-center gap-1.5 text-sm font-bold text-primary transition hover:opacity-80"
      >
        <RotateCcw className="h-3.5 w-3.5" />
        {t("reset")}
      </button>
    </div>
  );
}
