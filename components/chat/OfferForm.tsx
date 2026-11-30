"use client";

import { useMemo, useState, type FormEvent } from "react";
import type { Course, MeetingMode, Tutor } from "@/lib/contracts";
import { Button } from "@/components/ui/Button";
import { Input, Select, Textarea } from "@/components/ui/Input";
import { Notice } from "@/components/ui/Notice";
import {
  parseWibDateTimeLocal,
  toWibDateTimeLocalValue,
} from "@/lib/formatters";
import { validateOfferInput } from "@/lib/validators";

type OfferFormProps = {
  tutor: Tutor;
  courses: Course[];
  onSubmitOffer: (input: {
    courseId: string;
    topic: string;
    startAt: number;
    price: number;
    meetingMode: MeetingMode;
    brief?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onCancel: () => void;
};

function getFutureWibPreset(daysAhead: number, hourWib: number): string {
  const now = new Date();
  const targetMs = now.getTime() + daysAhead * 24 * 60 * 60 * 1000;
  const baseDate = toWibDateTimeLocalValue(targetMs).slice(0, 10);
  const hh = String(hourWib).padStart(2, "0");
  return `${baseDate}T${hh}:00`;
}

export function OfferForm({
  tutor,
  courses,
  onSubmitOffer,
  onCancel,
}: OfferFormProps) {
  const tutorCourses = useMemo(
    () => courses.filter((c) => tutor.courseIds.includes(c.id)),
    [courses, tutor.courseIds]
  );

  const initialCourseId = tutorCourses[0]?.id ?? courses[0]?.id ?? "";
  const initialTopic =
    tutorCourses[0]?.topics.find((t) => tutor.topics.includes(t)) ??
    tutorCourses[0]?.topics[0] ??
    "";

  const [courseId, setCourseId] = useState(initialCourseId);
  const [topic, setTopic] = useState(initialTopic);
  const [scheduleLocal, setScheduleLocal] = useState(() =>
    getFutureWibPreset(1, 19)
  );
  const [priceRaw, setPriceRaw] = useState(String(tutor.hourlyRate));
  const [meetingMode, setMeetingMode] = useState<MeetingMode>("online");
  const [brief, setBrief] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const selectedCourse = useMemo(
    () => courses.find((c) => c.id === courseId) ?? null,
    [courses, courseId]
  );

  const handleCourseChange = (nextCourseId: string) => {
    setCourseId(nextCourseId);
    const nextCourse = courses.find((c) => c.id === nextCourseId);
    if (nextCourse && nextCourse.topics.length > 0) {
      const preferred =
        nextCourse.topics.find((t) => tutor.topics.includes(t)) ??
        nextCourse.topics[0];
      setTopic(preferred);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitError(null);

    const parsedStartAt = parseWibDateTimeLocal(scheduleLocal);
    const validation = validateOfferInput({
      courseId,
      topic,
      startAt: parsedStartAt,
      priceRaw,
      meetingMode,
      brief,
    });

    if (!validation.valid || !parsedStartAt || !validation.price) {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    const result = await onSubmitOffer({
      courseId,
      topic,
      startAt: parsedStartAt,
      price: validation.price,
      meetingMode,
      brief,
    });

    if (!result.ok) {
      setSubmitError(result.error ?? "Failed to create session offer.");
      return;
    }

    onCancel();
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-4 border-t border-[#CBD6DE] bg-[#F5F9FC] p-4 sm:p-5"
      noValidate
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-[#263238]">
          Send 60-Minute Session Offer
        </h3>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Close
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <Select
          id="offer-course"
          label="Course"
          value={courseId}
          onChange={(e) => handleCourseChange(e.target.value)}
          error={errors.courseId}
        >
          {(tutorCourses.length > 0 ? tutorCourses : courses).map((course) => (
            <option key={course.id} value={course.id}>
              {course.name}
            </option>
          ))}
        </Select>

        <Select
          id="offer-topic"
          label="Topic"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          error={errors.topic}
        >
          {(selectedCourse?.topics ?? []).map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </Select>

        <div className="space-y-2">
          <Input
            id="offer-schedule"
            label="Start Date &amp; Time (WIB)"
            type="datetime-local"
            value={scheduleLocal}
            onChange={(e) => setScheduleLocal(e.target.value)}
            error={errors.startAt}
            required
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setScheduleLocal(getFutureWibPreset(1, 19))}
              className="inline-flex min-h-11 items-center rounded-xl border border-[#7A8E9B] bg-white px-3 text-xs font-medium text-[#263238] hover:bg-[#EAF2F7]"
            >
              Tomorrow 19:00 WIB
            </button>
            <button
              type="button"
              onClick={() => setScheduleLocal(getFutureWibPreset(2, 18))}
              className="inline-flex min-h-11 items-center rounded-xl border border-[#7A8E9B] bg-white px-3 text-xs font-medium text-[#263238] hover:bg-[#EAF2F7]"
            >
              In 2 Days 18:00 WIB
            </button>
          </div>
        </div>

        <Input
          id="offer-price"
          label="60-Minute Session Rate (IDR)"
          type="text"
          inputMode="numeric"
          value={priceRaw}
          onChange={(e) => setPriceRaw(e.target.value)}
          helperText="Fixed 60-minute duration. Enter whole IDR amount."
          error={errors.price}
          className="tabular-nums"
          required
        />

        <Select
          id="offer-mode"
          label="Meeting Mode"
          value={meetingMode}
          onChange={(e) => setMeetingMode(e.target.value as MeetingMode)}
        >
          <option value="online">Online (Google Meet / Zoom)</option>
          <option value="offline_its">In-Person (ITS Campus)</option>
        </Select>

        <div className="flex flex-col justify-center rounded-xl border border-[#CBD6DE] bg-white px-3.5 py-2.5 text-xs text-[#4A5960]">
          <span className="font-semibold text-[#263238]">Session Duration</span>
          <span>60 minutes (standard KOLEARA slot)</span>
        </div>
      </div>

      <Textarea
        id="offer-brief"
        label="Session Notes (Optional)"
        rows={2}
        placeholder="e.g. Focus on definite integral practice problems and u-substitution."
        value={brief}
        onChange={(e) => setBrief(e.target.value)}
      />

      {submitError ? (
        <Notice tone="emphasis" role="alert">
          {submitError}
        </Notice>
      ) : null}

      <div className="flex flex-wrap justify-end gap-2.5">
        <Button size="sm" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" type="submit">
          Send Session Offer
        </Button>
      </div>
    </form>
  );
}
