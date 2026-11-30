"use client";

import { Suspense, useEffect, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import { Notice } from "@/components/ui/Notice";
import { useAuth } from "@/features/auth/useAuth";
import type { LanguageCode } from "@/lib/contracts";
import {
  extractCohortYearFromNrp,
  extractNrpFromItsEmail,
  sanitizeReturnPath,
} from "@/lib/validators";

function OnboardingForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnPath = sanitizeReturnPath(searchParams.get("next"), "/cari");
  const { user, isAdmin, setViewMode, hydrated, updateOnboardingProfile } =
    useAuth();

  const [nameOverride, setName] = useState<string | null>(null);
  const [departmentOverride, setDepartment] = useState<string | null>(null);
  const [cohortYearOverride, setCohortYear] = useState<string | null>(null);
  const [preferredLanguageOverride, setPreferredLanguage] =
    useState<LanguageCode | null>(null);
  const [whatsappOverride, setWhatsapp] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!hydrated) return;
    if (!user) {
      const onboardingTarget =
        returnPath && returnPath !== "/cari"
          ? `/onboarding?next=${encodeURIComponent(returnPath)}`
          : "/onboarding";
      router.replace(`/login?next=${encodeURIComponent(onboardingTarget)}`);
    }
  }, [hydrated, user, router, returnPath]);

  if (!hydrated || !user) {
    return (
      <div className="mx-auto max-w-lg py-10">
        <Card className="space-y-3">
          <div className="h-6 w-48 rounded-lg bg-[#EAF2F7]" />
          <p className="text-sm text-[#4A5960]">
            Loading your ITS student profile...
          </p>
        </Card>
      </div>
    );
  }

  const nrp = user.nrp ?? extractNrpFromItsEmail(user.email) ?? "-";
  const derivedCohort =
    nrp !== "-" ? extractCohortYearFromNrp(nrp) : undefined;
  const name = nameOverride ?? user.name ?? "";
  const department = departmentOverride ?? user.department ?? "";
  const cohortYear =
    cohortYearOverride ?? String(user.cohortYear ?? derivedCohort ?? 2026);
  const preferredLanguage: LanguageCode =
    preferredLanguageOverride ?? user.preferredLanguage ?? "id";
  const whatsapp = whatsappOverride ?? user.whatsapp ?? "";

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    const parsedCohort = Number.parseInt(cohortYear.trim(), 10);
    const res = await updateOnboardingProfile({
      name: name.trim(),
      department: department.trim(),
      cohortYear: Number.isInteger(parsedCohort) ? parsedCohort : undefined,
      preferredLanguage,
      whatsapp: whatsapp.trim(),
    });
    setSubmitting(false);

    if (!res.ok) {
      setError(res.error);
      return;
    }

    router.push(returnPath);
  };

  return (
    <div className="mx-auto max-w-lg py-6">
      <Card className="space-y-5">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-2xl font-semibold text-[#263238]">
              Complete Your ITS Profile
            </h1>
            <Badge variant="default" className="tabular-nums">
              NRP {nrp}
            </Badge>
          </div>
          <p className="text-sm text-[#4A5960]">
            Add your department, cohort year, and active WhatsApp number so
            verified tutors can coordinate sessions once payment is confirmed.
          </p>
          {isAdmin ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#3979A5] bg-[#EAF2F7] px-3.5 py-2.5">
              <p className="text-xs font-medium text-[#215273]">
                Signed in with Admin access
              </p>
              <button
                type="button"
                onClick={() => {
                  setViewMode("admin");
                  router.push("/admin");
                }}
                className="inline-flex min-h-9 cursor-pointer items-center rounded-lg bg-[#215273] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#19415C]"
              >
                Open Admin Console
              </button>
            </div>
          ) : null}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            id="onboarding-name"
            label="Full Name"
            placeholder="e.g. Bima Pratama"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              id="onboarding-dept"
              label="ITS Department"
              placeholder="e.g. Informatics Engineering"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              required
            />
            <Input
              id="onboarding-cohort"
              label="Cohort Year"
              type="number"
              min={2015}
              max={2035}
              value={cohortYear}
              onChange={(e) => setCohortYear(e.target.value)}
              helperText="Detected automatically from NRP digits 5 and 6."
              className="tabular-nums"
              required
            />
          </div>

          <Select
            id="onboarding-lang"
            label="Preferred Session Language"
            value={preferredLanguage}
            onChange={(e) =>
              setPreferredLanguage(e.target.value === "en" ? "en" : "id")
            }
          >
            <option value="id">Bahasa Indonesia</option>
            <option value="en">English (IUP / International Class)</option>
          </Select>

          <Input
            id="onboarding-whatsapp"
            label="Active WhatsApp Number"
            placeholder="0812xxxxxxxx"
            value={whatsapp}
            onChange={(e) => setWhatsapp(e.target.value)}
            helperText="Kept private: shared with your session partner only after payment is verified."
            required
          />

          {error ? (
            <Notice tone="emphasis" role="alert">
              {error}
            </Notice>
          ) : null}

          <Button type="submit" fullWidth disabled={submitting}>
            {submitting ? "Saving Profile..." : "Save Profile & Continue"}
          </Button>
        </form>
      </Card>
    </div>
  );
}

export default function OnboardingPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-lg py-10">
          <Card>
            <p className="text-sm text-[#4A5960]">
              Loading profile setup...
            </p>
          </Card>
        </div>
      }
    >
      <OnboardingForm />
    </Suspense>
  );
}
