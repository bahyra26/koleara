"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input, Select, Textarea } from "@/components/ui/Input";
import { Notice } from "@/components/ui/Notice";
import { useAuth } from "@/features/auth/useAuth";
import { useTutorApplications } from "@/features/tutors/useTutors";
import type { LanguageCode, TutorLocation } from "@/lib/contracts";
import { formatIdr, formatWibDateTime } from "@/lib/formatters";
import { validateTutorApplicationInput } from "@/lib/validators";

const PRESET_SLOTS = [
  { value: "Senin 18:30 WIB", label: "Mon 18:30 WIB" },
  { value: "Selasa 19:00 WIB", label: "Tue 19:00 WIB" },
  { value: "Rabu 19:00 WIB", label: "Wed 19:00 WIB" },
  { value: "Kamis 18:30 WIB", label: "Thu 18:30 WIB" },
  { value: "Jumat 19:00 WIB", label: "Fri 19:00 WIB" },
  { value: "Sabtu 10:00 WIB", label: "Sat 10:00 WIB" },
  { value: "Minggu 14:00 WIB", label: "Sun 14:00 WIB" },
];

export function JadiTutorForm() {
  const router = useRouter();
  const { user, hydrated, uploadFile } = useAuth();
  const { courses, applications, submitApplication } = useTutorApplications();

  const [nameOverride, setNameOverride] = useState<string | null>(null);
  const [departmentOverride, setDepartment] = useState<string | null>(null);
  const [cohortOverride, setCohort] = useState<string | null>(null);
  const [selectedCourseIds, setSelectedCourseIds] = useState<string[]>([
    "course-kalkulus-1",
  ]);
  const [selectedTopics, setSelectedTopics] = useState<string[]>([]);
  const [customTopics, setCustomTopics] = useState("");
  const [bio, setBio] = useState("");
  const [hourlyRateRaw, setHourlyRateRaw] = useState("35000");
  const [teachingMode, setTeachingMode] = useState<TutorLocation>("hybrid");
  const [languages, setLanguages] = useState<LanguageCode[]>(["id"]);
  const [campusSpots, setCampusSpots] = useState("ITS Central Library");
  const [selectedSlots, setSelectedSlots] = useState<string[]>([
    "Senin 18:30 WIB",
  ]);
  const [customSlot, setCustomSlot] = useState("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [payoutBank, setPayoutBank] = useState("");
  const [payoutName, setPayoutName] = useState("");
  const [payoutNumber, setPayoutNumber] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const hadUserRef = useRef(false);

  useEffect(() => {
    if (user) {
      hadUserRef.current = true;
      return;
    }
    if (hydrated && !hadUserRef.current) {
      router.replace("/login?next=%2Fjadi-tutor");
    }
  }, [hydrated, user, router]);

  const availableTopics = useMemo(() => {
    const result: string[] = [];
    for (const course of courses) {
      if (selectedCourseIds.includes(course.id)) {
        for (const topic of course.topics) {
          if (!result.includes(topic)) {
            result.push(topic);
          }
        }
      }
    }
    return result;
  }, [courses, selectedCourseIds]);

  const effectiveName = nameOverride ?? user?.name ?? "";
  const department = departmentOverride ?? user?.department ?? "";
  const cohort =
    cohortOverride ?? (user?.cohortYear ? String(user.cohortYear) : "2023");

  if (!hydrated) {
    return (
      <Card>
        <p className="text-sm text-[#4A5960]">
          Loading tutor application form...
        </p>
      </Card>
    );
  }

  if (!user) {
    return (
      <Card className="mx-auto max-w-lg space-y-3">
        <h1 className="text-lg font-semibold text-[#263238]">
          ITS Sign-In Required
        </h1>
        <p className="text-sm text-[#4A5960]">
          Sign in with your ITS student account to apply as a verified peer
          tutor on KOLEARA.
        </p>
        <div>
          <Link href="/login?next=%2Fjadi-tutor" className={buttonClasses()}>
            Sign In with ITS Email
          </Link>
        </div>
      </Card>
    );
  }

  const toggleCourse = (courseId: string) => {
    setSelectedCourseIds((prev) =>
      prev.includes(courseId)
        ? prev.filter((id) => id !== courseId)
        : [...prev, courseId]
    );
  };

  const toggleTopic = (topic: string) => {
    setSelectedTopics((prev) =>
      prev.includes(topic)
        ? prev.filter((t) => t !== topic)
        : [...prev, topic]
    );
  };

  const toggleLanguage = (lang: LanguageCode) => {
    setLanguages((prev) => {
      if (prev.includes(lang)) {
        return prev.length > 1 ? prev.filter((l) => l !== lang) : prev;
      }
      return [...prev, lang];
    });
  };

  const toggleSlot = (slot: string) => {
    setSelectedSlots((prev) =>
      prev.includes(slot) ? prev.filter((s) => s !== slot) : [...prev, slot]
    );
  };

  const handleProofChange = (event: ChangeEvent<HTMLInputElement>) => {
    setProofFile(event.target.files?.[0] ?? null);
    setSubmitError(null);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitError(null);

    const extraTopics = customTopics
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    const mergedTopics = Array.from(
      new Set([
        ...selectedTopics.filter((t) => availableTopics.includes(t)),
        ...extraTopics,
      ])
    );

    const extraSlots = customSlot
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    const mergedSlots = Array.from(new Set([...selectedSlots, ...extraSlots]));

    const validation = validateTutorApplicationInput({
      name: effectiveName,
      courseIds: selectedCourseIds,
      topics: mergedTopics,
      bio,
      hourlyRateRaw,
      slots: mergedSlots,
    });

    if (!validation.valid || !validation.hourlyRate) {
      setErrors(validation.errors);
      return;
    }

    if (!proofFile) {
      setSubmitError(
        "Upload your academic transcript (grade AB or A) or Teaching Assistant appointment proof for admin verification."
      );
      return;
    }

    setErrors({});
    setSubmitting(true);

    const uploaded = await uploadFile(proofFile);
    if (!uploaded.ok) {
      setSubmitting(false);
      setSubmitError(uploaded.error);
      return;
    }

    const parsedCohort = Number.parseInt(cohort.trim(), 10);
    const result = await submitApplication({
      name: effectiveName,
      department: department.trim() || undefined,
      cohort: Number.isInteger(parsedCohort) ? parsedCohort : undefined,
      courseIds: selectedCourseIds,
      topics: mergedTopics,
      bio,
      hourlyRate: validation.hourlyRate,
      teachingMode,
      campusSpots: campusSpots
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      languages,
      slots: mergedSlots,
      proofStorageId: uploaded.data.storageId,
      proofFileName: uploaded.data.fileName,
      payoutBankOrWallet: payoutBank.trim() || undefined,
      payoutAccountName: payoutName.trim() || undefined,
      payoutAccountNumber: payoutNumber.trim() || undefined,
    });
    setSubmitting(false);

    if (!result.ok) {
      setSubmitError(result.error);
      return;
    }

    setSubmittedId(result.data.id);
    setBio("");
    setCustomTopics("");
    setCustomSlot("");
    setProofFile(null);
  };

  const courseNameById = new Map(courses.map((c) => [c.id, c.name]));

  return (
    <div className="mx-auto max-w-3xl space-y-6 py-2">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-bold tracking-tight text-[#263238] sm:text-3xl">
          Apply as an ITS Peer Tutor
        </h1>
        <p className="text-sm text-[#4A5960]">
          Submit your teaching profile, academic grade proof (AB or A) or TA
          credentials, and payout details. Credential files are{" "}
          <strong>permanently deleted from storage</strong> right after admin
          verification.
        </p>
      </div>

      {submittedId ? (
        <Notice
          title="Application Submitted (Pending Admin Review)"
          role="status"
        >
          <p>
            Your tutor application{" "}
            <code className="break-all rounded bg-white px-1.5 py-0.5 font-mono text-xs text-[#263238]">
              {submittedId}
            </code>{" "}
            is queued for admin verification. You will receive an email alert as
            soon as your public profile goes live.
          </p>
        </Notice>
      ) : null}

      <Card>
        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="min-w-0 sm:col-span-2">
              <Input
                id="tutor-app-name"
                label="Full Name"
                value={effectiveName}
                onChange={(e) => setNameOverride(e.target.value)}
                error={errors.name}
                required
              />
            </div>
            <Input
              id="tutor-app-cohort"
              label="Cohort Year"
              type="number"
              min={2015}
              max={2035}
              value={cohort}
              onChange={(e) => setCohort(e.target.value)}
              className="tabular-nums"
              required
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              id="tutor-app-dept"
              label="ITS Department"
              placeholder="e.g. Mathematics / Physics / Informatics"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              required
            />
            <Select
              id="tutor-app-mode"
              label="Teaching Mode"
              value={teachingMode}
              onChange={(e) => setTeachingMode(e.target.value as TutorLocation)}
            >
              <option value="hybrid">Hybrid (Online &amp; ITS Campus)</option>
              <option value="online">Online (Google Meet / Zoom)</option>
              <option value="offline">In-Person (ITS Sukolilo Campus)</option>
            </Select>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <fieldset className="min-w-0 space-y-2">
              <legend className="text-sm font-medium text-[#263238]">
                Teaching Languages
              </legend>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { code: "id", label: "Bahasa Indonesia" },
                    { code: "en", label: "English (IUP)" },
                  ] as const
                ).map((item) => {
                  const active = languages.includes(item.code);
                  return (
                    <button
                      key={item.code}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleLanguage(item.code)}
                      className={`min-h-11 rounded-xl border px-3.5 text-xs font-semibold transition-colors ${
                        active
                          ? "border-[#285B7B] bg-[#285B7B] text-white"
                          : "border-[#7A8E9B] bg-white text-[#263238] hover:bg-[#F5F9FC]"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <Input
              id="tutor-app-spots"
              label="Preferred ITS Campus Spots (Optional, comma-separated)"
              placeholder="ITS Central Library, Student Center"
              value={campusSpots}
              onChange={(e) => setCampusSpots(e.target.value)}
            />
          </div>

          <fieldset className="min-w-0 space-y-2">
            <legend className="text-sm font-medium text-[#263238]">
              Courses You Can Teach
            </legend>
            <div className="flex flex-wrap gap-2.5">
              {courses.map((course) => {
                const checked = selectedCourseIds.includes(course.id);
                return (
                  <label
                    key={course.id}
                    className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3.5 text-sm transition-colors ${
                      checked
                        ? "border-[#285B7B] bg-[#EAF2F7] font-semibold text-[#285B7B]"
                        : "border-[#7A8E9B] bg-white text-[#263238] hover:bg-[#F5F9FC]"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleCourse(course.id)}
                    />
                    {course.name}
                  </label>
                );
              })}
            </div>
            {errors.courseIds ? (
              <p role="alert" className="text-xs font-medium text-[#991B1B]">
                {errors.courseIds}
              </p>
            ) : null}
          </fieldset>

          <fieldset className="space-y-2.5">
            <legend className="text-sm font-medium text-[#263238]">
              Topics You Cover
            </legend>
            {availableTopics.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {availableTopics.map((topic) => {
                  const checked = selectedTopics.includes(topic);
                  return (
                    <label
                      key={topic}
                      className={`inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition-colors ${
                        checked
                          ? "border-[#285B7B] bg-[#285B7B] text-white"
                          : "border-[#7A8E9B] bg-white text-[#263238] hover:bg-[#F5F9FC]"
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={checked}
                        onChange={() => toggleTopic(topic)}
                      />
                      {topic}
                    </label>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-[#4A5960]">
                Select at least one course above to see suggested topics.
              </p>
            )}
            <Input
              id="tutor-app-custom-topics"
              label="Additional Subtopics (Optional, comma-separated)"
              placeholder="e.g. ETS Past Papers, Rotational Dynamics"
              value={customTopics}
              onChange={(e) => setCustomTopics(e.target.value)}
              error={errors.topics}
            />
          </fieldset>

          <Textarea
            id="tutor-app-bio"
            label="Teaching Bio &amp; Experience"
            rows={3}
            placeholder="Share your course grade, lab/TA background, and how you structure a 60-minute session (min. 15 characters)..."
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            error={errors.bio}
            required
          />

          <Input
            id="tutor-app-rate"
            label="Rate per 60-Minute Session (IDR)"
            type="text"
            inputMode="numeric"
            placeholder="35000"
            value={hourlyRateRaw}
            onChange={(e) => setHourlyRateRaw(e.target.value)}
            helperText="Recommended ITS student range: Rp15.000 to Rp45.000 (100% goes to the tutor during pilot)."
            error={errors.hourlyRate}
            className="tabular-nums"
            required
          />

          <fieldset className="space-y-2.5">
            <legend className="text-sm font-medium text-[#263238]">
              Weekly Available Slots (WIB)
            </legend>
            <div className="flex flex-wrap gap-2">
              {PRESET_SLOTS.map((slot) => {
                const checked = selectedSlots.includes(slot.value);
                return (
                  <label
                    key={slot.value}
                    className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3.5 text-xs font-medium transition-colors ${
                      checked
                        ? "border-[#285B7B] bg-[#EAF2F7] font-semibold text-[#285B7B]"
                        : "border-[#7A8E9B] bg-white text-[#263238] hover:bg-[#F5F9FC]"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSlot(slot.value)}
                    />
                    {slot.label}
                  </label>
                );
              })}
            </div>
            <Input
              id="tutor-app-custom-slot"
              label="Custom WIB Slots (Optional, comma-separated)"
              placeholder="e.g. Rabu 15:00 WIB, Sabtu 19:00 WIB"
              value={customSlot}
              onChange={(e) => setCustomSlot(e.target.value)}
              error={errors.slots}
            />
          </fieldset>

          <div className="space-y-2 rounded-2xl border border-[#CBD6DE] bg-[#F5F9FC] p-4">
            <label
              htmlFor="tutor-proof-file"
              className="block text-sm font-semibold text-[#263238]"
            >
              Academic Credential Proof (Grade AB/A Transcript or TA Letter)
            </label>
            <p className="text-xs text-[#4A5960]">
              Make sure your NRP on the screenshot matches your ITS account.
              Files are kept private and deleted automatically once reviewed.
            </p>
            <input
              id="tutor-proof-file"
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={handleProofChange}
              required
              className="block min-h-11 min-w-0 max-w-full w-full rounded-xl border border-[#7A8E9B] bg-white px-3 py-2 text-xs text-[#263238] file:mr-3 file:rounded-lg file:border-0 file:bg-[#285B7B] file:px-3.5 file:py-1.5 file:text-xs file:font-semibold file:text-white hover:file:bg-[#1E4761]"
            />
          </div>

          <div className="space-y-3 rounded-2xl border border-[#CBD6DE] bg-white p-4">
            <p className="text-sm font-semibold text-[#263238]">
              Payout Bank or E-Wallet Account
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Input
                id="payout-bank"
                label="Bank / E-Wallet"
                placeholder="BCA / Mandiri / GoPay"
                value={payoutBank}
                onChange={(e) => setPayoutBank(e.target.value)}
              />
              <Input
                id="payout-name"
                label="Account Holder Name"
                placeholder="Name on account"
                value={payoutName}
                onChange={(e) => setPayoutName(e.target.value)}
              />
              <Input
                id="payout-number"
                label="Account / Wallet Number"
                placeholder="0812xxxxxxxx"
                value={payoutNumber}
                onChange={(e) => setPayoutNumber(e.target.value)}
              />
            </div>
          </div>

          {submitError ? (
            <Notice tone="emphasis" role="alert">
              {submitError}
            </Notice>
          ) : null}

          <Button type="submit" disabled={submitting}>
            {submitting
              ? "Uploading & Submitting Application..."
              : "Submit Tutor Application"}
          </Button>
        </form>
      </Card>

      {applications.length > 0 ? (
        <section
          className="space-y-3"
          aria-labelledby="tutor-applications-heading"
        >
          <h2
            id="tutor-applications-heading"
            className="text-base font-semibold text-[#263238] tabular-nums"
          >
            Your Tutor Applications ({applications.length})
          </h2>
          <div className="space-y-3">
            {applications.map((app) => (
              <Card key={app.id} className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#263238]">
                      {app.name}
                    </h3>
                    <p className="text-xs text-[#4A5960]">
                      Submitted {formatWibDateTime(app.createdAt)}
                    </p>
                  </div>
                  <Badge
                    variant={
                      app.status === "approved"
                        ? "solid"
                        : app.status === "rejected"
                          ? "muted"
                          : "outline"
                    }
                  >
                    {app.status === "approved"
                      ? "Approved & Live"
                      : app.status === "rejected"
                        ? "Rejected"
                        : "Pending Review"}
                  </Badge>
                </div>
                <p className="text-sm text-[#4A5960]">{app.bio}</p>
                {app.rejectionReason ? (
                  <Notice tone="emphasis">
                    Review note: {app.rejectionReason}
                  </Notice>
                ) : null}
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {app.courseIds.map((cid) => (
                    <Badge key={cid} variant="solid">
                      {courseNameById.get(cid) ?? cid}
                    </Badge>
                  ))}
                  {app.topics.map((topic) => (
                    <Badge key={topic}>{topic}</Badge>
                  ))}
                </div>
                <p className="text-xs text-[#4A5960] tabular-nums">
                  Rate: <strong>{formatIdr(app.hourlyRate)}</strong> / 60 min ·
                  Slots: {app.slots.join(", ")}
                </p>
              </Card>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
