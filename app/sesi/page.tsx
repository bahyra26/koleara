"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Badge } from "@/components/ui/Badge";
import { buttonClasses } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Notice } from "@/components/ui/Notice";
import { useAuth } from "@/features/auth/useAuth";
import { useCourses } from "@/features/tutors/useTutors";
import type { Booking, BookingStatus } from "@/lib/contracts";
import { formatIdr, formatWibDateTime } from "@/lib/formatters";

type SessionTab =
  | "all"
  | "pending"
  | "payment"
  | "scheduled"
  | "completed"
  | "closed";

const TABS: Array<{ id: SessionTab; label: string }> = [
  { id: "all", label: "All" },
  { id: "pending", label: "Pending" },
  { id: "payment", label: "Needs Payment" },
  { id: "scheduled", label: "Scheduled" },
  { id: "completed", label: "Completed" },
  { id: "closed", label: "Closed" },
];

function getStatusMeta(status: BookingStatus): {
  label: string;
  badgeClass: string;
} {
  switch (status) {
    case "requested":
      return {
        label: "Awaiting Tutor",
        badgeClass: "bg-[#EAF2F7] text-[#285B7B] border-[#8EB4CE]",
      };
    case "offered":
      return {
        label: "Session Offer",
        badgeClass: "bg-[#EAF2F7] text-[#285B7B] border-[#8EB4CE]",
      };
    case "accepted":
      return {
        label: "Awaiting Payment",
        badgeClass: "bg-[#FEF3C7] text-[#78350F] border-[#D97706]",
      };
    case "paid":
      return {
        label: "Scheduled (Paid)",
        badgeClass: "bg-[#DCFCE7] text-[#166534] border-[#4ADE80]",
      };
    case "tutor_marked_done":
      return {
        label: "Confirm Completion",
        badgeClass: "bg-[#DBEAFE] text-[#1E3A8A] border-[#60A5FA]",
      };
    case "completed":
      return {
        label: "Completed",
        badgeClass: "bg-[#285B7B] text-white border-[#285B7B]",
      };
    case "declined":
      return {
        label: "Declined by Tutor",
        badgeClass: "bg-[#FDF3F3] text-[#7A2727] border-[#D48A8A]",
      };
    case "cancelled":
      return {
        label: "Cancelled",
        badgeClass: "bg-[#F2F5F7] text-[#4A5960] border-[#CBD6DE]",
      };
    case "expired":
      return {
        label: "Expired",
        badgeClass: "bg-[#F2F5F7] text-[#4A5960] border-[#CBD6DE]",
      };
    case "disputed":
      return {
        label: "Under Review",
        badgeClass: "bg-[#FEE2E2] text-[#991B1B] border-[#F87171]",
      };
  }
}

function matchesTab(booking: Booking, tab: SessionTab): boolean {
  switch (tab) {
    case "all":
      return true;
    case "pending":
      return booking.status === "requested" || booking.status === "offered";
    case "payment":
      return booking.status === "accepted";
    case "scheduled":
      return (
        booking.status === "paid" || booking.status === "tutor_marked_done"
      );
    case "completed":
      return booking.status === "completed";
    case "closed":
      return (
        booking.status === "declined" ||
        booking.status === "cancelled" ||
        booking.status === "expired" ||
        booking.status === "disputed"
      );
  }
}

export default function MySessionsPage() {
  const { user, sessionToken, hydrated, isTutor } = useAuth();
  const [activeTab, setActiveTab] = useState<SessionTab>("all");
  const [roleView, setRoleView] = useState<"all" | "learner" | "tutor">("all");

  const courses = useCourses();
  const tutorResults = useQuery(api.tutors.searchTutors, {});
  const sessions = useQuery(
    api.bookings.listMySessions,
    user && sessionToken ? { sessionToken, roleView } : "skip"
  );

  const courseMap = useMemo(
    () => new Map(courses.map((c) => [c.id, c])),
    [courses]
  );
  const tutorMap = useMemo(
    () =>
      new Map((tutorResults ?? []).map((item) => [item.tutor.id, item.tutor])),
    [tutorResults]
  );

  const filteredSessions = useMemo(
    () => (sessions ?? []).filter((b) => matchesTab(b, activeTab)),
    [sessions, activeTab]
  );

  if (!hydrated) {
    return (
      <Card>
        <p className="text-sm text-[#4A5960]">Loading your sessions...</p>
      </Card>
    );
  }

  if (!user || !sessionToken) {
    return (
      <div className="mx-auto max-w-lg py-10">
        <Card className="space-y-4 text-center">
          <h1 className="text-xl font-semibold text-[#263238]">
            Sign In to View Your Sessions
          </h1>
          <p className="text-sm text-[#4A5960]">
            Track session requests, QRIS escrow verification, meeting links, and
            post-session reviews in real time.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link href="/login?next=%2Fsesi" className={buttonClasses()}>
              Sign In with ITS Email
            </Link>
            <Link
              href="/cari"
              className={buttonClasses({ variant: "outline" })}
            >
              Find a Tutor
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <section className="min-w-0 max-w-full space-y-5 pb-12 pt-1 sm:space-y-6 sm:pt-2">
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-[#CBD6DE] bg-[#EAF2F7] p-4 sm:px-8 sm:py-6">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold text-[#263238] sm:text-3xl">
            My Learning Sessions
          </h1>
          <p className="max-w-2xl text-sm text-[#4A5960]">
            Manage upcoming tutoring schedules, complete QRIS escrow payments,
            and confirm finished sessions.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link href="/cari" className={buttonClasses()}>
            Book a Tutor
          </Link>
          {isTutor ? (
            <Link
              href="/dashboard-tutor"
              className={buttonClasses({ variant: "outline" })}
            >
              Tutor Dashboard
            </Link>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex flex-wrap gap-2"
          role="tablist"
          aria-label="Filter sessions by status"
        >
          {TABS.map((tab) => {
            const count = (sessions ?? []).filter((b) =>
              matchesTab(b, tab.id)
            ).length;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-xs font-semibold transition-colors sm:text-sm ${
                  active
                    ? "border-[#285B7B] bg-[#285B7B] text-white"
                    : "border-[#7A8E9B] bg-white text-[#263238] hover:bg-[#F5F9FC]"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] tabular-nums ${
                    active
                      ? "bg-white/20 text-white"
                      : "bg-[#EAF2F7] text-[#285B7B]"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {isTutor ? (
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#CBD6DE] bg-white p-1 text-xs">
            {(
              [
                { id: "all", label: "All Roles" },
                { id: "learner", label: "As Student" },
                { id: "tutor", label: "As Tutor" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRoleView(opt.id)}
                className={`min-h-11 rounded-lg px-3.5 font-semibold transition-colors ${
                  roleView === opt.id
                    ? "bg-[#EAF2F7] text-[#285B7B]"
                    : "text-[#4A5960] hover:text-[#263238]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {sessions === undefined ? (
        <Card>
          <p className="text-sm text-[#4A5960]">
            Fetching your sessions from Convex...
          </p>
        </Card>
      ) : filteredSessions.length === 0 ? (
        <Card className="py-12 text-center">
          <h2 className="text-base font-semibold text-[#263238]">
            No sessions in this view yet
          </h2>
          <p className="mt-1.5 text-sm text-[#4A5960]">
            Browse verified ITS peer tutors and request a time slot that fits
            your schedule.
          </p>
          <div className="mt-5">
            <Link href="/cari" className={buttonClasses()}>
              Browse Verified Tutors
            </Link>
          </div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {filteredSessions.map((booking) => {
            const course = courseMap.get(booking.courseId);
            const tutor = tutorMap.get(booking.tutorId);
            const statusMeta = getStatusMeta(booking.status);
            const isLearnerRole = booking.learnerId === user.id;

            return (
              <Card
                key={booking.id}
                className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-3 py-0.5 text-xs font-semibold ${statusMeta.badgeClass}`}
                    >
                      {statusMeta.label}
                    </span>
                    <Badge variant="muted">
                      {isLearnerRole ? "Student" : "Tutor"}
                    </Badge>
                    <Badge variant="outline">
                      {booking.meetingMode === "offline_its"
                        ? "In-Person ITS"
                        : "Online"}
                    </Badge>
                  </div>

                  <div>
                    <h2 className="text-base font-semibold text-[#263238] sm:text-lg">
                      {course ? `${course.name}: ` : ""}
                      {booking.topic}
                    </h2>
                    <p className="text-sm text-[#4A5960]">
                      {tutor
                        ? `Tutor: ${tutor.name} (${tutor.department})`
                        : `Tutor ID: ${booking.tutorId}`}{" "}
                      · {formatWibDateTime(booking.startAt)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#4A5960] tabular-nums">
                    <span>
                      Package:{" "}
                      <strong>
                        {booking.sessionCount ?? 1} session(s) x 60 min
                      </strong>
                    </span>
                    <span>
                      Total:{" "}
                      <strong className="text-[#263238]">
                        {formatIdr(booking.price)}
                      </strong>
                    </span>
                    <span className="break-all font-mono">{booking.id}</span>
                  </div>

                  {booking.status === "accepted" &&
                  booking.paymentDeadlineAt ? (
                    <Notice tone="neutral" className="text-xs">
                      Payment due by:{" "}
                      <strong>
                        {formatWibDateTime(booking.paymentDeadlineAt)}
                      </strong>
                    </Notice>
                  ) : null}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2.5 sm:flex-col sm:items-end">
                  <Link
                    href={`/sesi/${booking.id}`}
                    className={buttonClasses({
                      size: "sm",
                      className: "w-full sm:w-auto",
                    })}
                  >
                    Open Session Room
                  </Link>
                  {booking.status === "accepted" && isLearnerRole ? (
                    <Link
                      href={`/pembayaran/${booking.id}`}
                      className={buttonClasses({
                        variant: "outline",
                        size: "sm",
                        className: "w-full sm:w-auto",
                      })}
                    >
                      Pay via QRIS
                    </Link>
                  ) : null}
                  {booking.conversationId ? (
                    <Link
                      href={`/chat/${booking.conversationId}`}
                      className="inline-flex min-h-11 items-center px-2 text-xs font-semibold text-[#285B7B] underline underline-offset-4 hover:text-[#1E4761]"
                    >
                      Open Chat Thread
                    </Link>
                  ) : null}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </section>
  );
}
