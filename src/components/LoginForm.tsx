"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ClipboardList, ShieldCheck, Stethoscope, User } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useRouter } from "@/i18n/navigation";
import { DEMO_ACCOUNTS } from "@/lib/users";

type PhoneError = "unknown_user" | "rate_limited" | "generic";

const DEMO_ICONS = { patient: User, doctor: Stethoscope, secretary: ClipboardList, admin: ShieldCheck } as const;
const DEMO_LABEL_KEYS = {
  patient: "demoPatient",
  doctor: "demoDoctor",
  secretary: "demoSecretary",
  admin: "demoAdmin",
} as const;

const phoneSchema = z.object({ phone: z.string().regex(/^09\d{9}$/, "phone") });
const codeSchema = z.object({ code: z.string().regex(/^\d{5}$/, "code") });

type PhoneValues = z.infer<typeof phoneSchema>;
type CodeValues = z.infer<typeof codeSchema>;

export function LoginForm() {
  const t = useTranslations("Auth");
  const locale = useLocale();
  const router = useRouter();
  const reduceMotion = useReducedMotion();
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [demoCode, setDemoCode] = useState<string | undefined>();
  const [serverError, setServerError] = useState(false);
  const [phoneError, setPhoneError] = useState<PhoneError | null>(null);
  const [demoBusy, setDemoBusy] = useState<string | null>(null);
  const [demoError, setDemoError] = useState(false);

  const phoneForm = useForm<PhoneValues>({ resolver: zodResolver(phoneSchema) });
  const codeForm = useForm<CodeValues>({ resolver: zodResolver(codeSchema) });

  async function onPhone(values: PhoneValues) {
    setPhoneError(null);
    setServerError(false);
    const res = await fetch("/api/auth/request-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    });
    if (!res.ok) {
      // Distinct, honest errors: an unregistered number is not an
      // "invalid code" — say so, and point at the demo accounts.
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      setPhoneError(
        data?.error === "unknown_user" ? "unknown_user" : data?.error === "rate_limited" ? "rate_limited" : "generic",
      );
      return;
    }
    const data = (await res.json()) as { demoCode?: string };
    setPhone(values.phone);
    setDemoCode(data.demoCode);
    setStep("code");
  }

  async function onCode(values: CodeValues) {
    setServerError(false);
    const res = await fetch("/api/auth/verify-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, code: values.code }),
    });
    if (!res.ok) {
      setServerError(true);
      return;
    }
    const data = (await res.json()) as { redirectTo: string };
    router.push(data.redirectTo, { locale: locale as "fa" | "en" });
    router.refresh();
  }

  /** One-click demo login: runs the real OTP flow programmatically —
   *  request a code, read the demo code from the response, verify. */
  async function demoLogin(account: (typeof DEMO_ACCOUNTS)[number]) {
    setDemoBusy(account.role);
    setDemoError(false);
    try {
      const otpRes = await fetch("/api/auth/request-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: account.phone }),
      });
      const otpData = (await otpRes.json().catch(() => null)) as { demoCode?: string } | null;
      if (!otpRes.ok || !otpData?.demoCode) {
        setDemoError(true);
        return;
      }
      const verifyRes = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: account.phone, code: otpData.demoCode }),
      });
      if (!verifyRes.ok) {
        setDemoError(true);
        return;
      }
      const data = (await verifyRes.json()) as { redirectTo: string };
      router.push(data.redirectTo, { locale: locale as "fa" | "en" });
      router.refresh();
    } catch {
      setDemoError(true);
    } finally {
      setDemoBusy(null);
    }
  }

  const inputClass =
    "mt-2 w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-foreground outline-none transition focus:border-primary";
  const buttonClass =
    "mt-4 w-full rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground transition hover:opacity-90 disabled:opacity-60";

  return (
    <div className="w-full max-w-md rounded-3xl border border-border bg-surface p-6 shadow-sm">
      <h1 className="text-xl font-extrabold">{t("title")}</h1>
      <p className="mt-1 text-sm text-muted">{t("subtitle")}</p>

      <AnimatePresence mode="wait" initial={false}>
        {step === "phone" ? (
          <motion.form
            key="phone"
            initial={reduceMotion ? false : { opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduceMotion ? undefined : { opacity: 0, x: -24 }}
            transition={{ duration: 0.2 }}
            onSubmit={phoneForm.handleSubmit(onPhone)}
          >
            <label className="mt-5 block text-sm font-semibold" htmlFor="phone">
              {t("phone")}
            </label>
            <input id="phone" dir="ltr" inputMode="tel" className={inputClass} {...phoneForm.register("phone")} />
            {phoneForm.formState.errors.phone && (
              <p className="mt-1 text-sm text-red-600 dark:text-red-400">{t("phoneInvalid")}</p>
            )}
            <button type="submit" className={buttonClass} disabled={phoneForm.formState.isSubmitting}>
              {t("requestCode")}
            </button>
            {phoneError && (
              <p className="mt-3 text-sm text-red-600 dark:text-red-400">
                {phoneError === "unknown_user"
                  ? t("unknownUser")
                  : phoneError === "rate_limited"
                    ? t("rateLimited")
                    : t("error")}
              </p>
            )}
          </motion.form>
        ) : (
          <motion.form
            key="code"
            initial={reduceMotion ? false : { opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduceMotion ? undefined : { opacity: 0, x: -24 }}
            transition={{ duration: 0.2 }}
            onSubmit={codeForm.handleSubmit(onCode)}
          >
            <label className="mt-5 block text-sm font-semibold" htmlFor="code">
              {t("code")}
            </label>
            <input id="code" dir="ltr" inputMode="numeric" className={inputClass} {...codeForm.register("code")} />
            {codeForm.formState.errors.code && (
              <p className="mt-1 text-sm text-red-600 dark:text-red-400">{t("codeRequired")}</p>
            )}
            {demoCode && (
              <p className="mt-3 rounded-xl bg-accent-muted px-3 py-2 text-sm font-bold text-foreground">
                {t("demoCode", { code: demoCode })}
              </p>
            )}
            <button type="submit" className={buttonClass} disabled={codeForm.formState.isSubmitting}>
              {t("verify")}
            </button>
          </motion.form>
        )}
      </AnimatePresence>

      {serverError && <p className="mt-3 text-sm text-red-600 dark:text-red-400">{t("error")}</p>}

      <div className="mt-6 border-t border-border pt-5">
        <p className="text-sm font-bold">{t("demoTitle")}</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {DEMO_ACCOUNTS.map((account) => {
            const Icon = DEMO_ICONS[account.role];
            return (
              <button
                key={account.role}
                type="button"
                onClick={() => demoLogin(account)}
                disabled={demoBusy !== null}
                className="flex flex-col items-center gap-1.5 rounded-2xl border border-border bg-background px-2 py-3 text-xs font-bold transition hover:border-primary hover:bg-surface-muted disabled:opacity-60"
              >
                <Icon className="h-5 w-5 text-primary" />
                {t(DEMO_LABEL_KEYS[account.role])}
                <span dir="ltr" className="font-medium text-muted">
                  {account.phone}
                </span>
              </button>
            );
          })}
        </div>
        {demoError && <p className="mt-3 text-sm text-red-600 dark:text-red-400">{t("demoError")}</p>}
      </div>
    </div>
  );
}
