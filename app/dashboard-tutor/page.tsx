"use client";

import { useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import { Notice } from "@/components/ui/Notice";
import { useAuth } from "@/features/auth/useAuth";
import { useCourses } from "@/features/tutors/useTutors";
import { formatIdr, formatWibDateTime } from "@/lib/formatters";

type DashboardTab = "requests" | "schedule" | "earnings" | "slots";

type EditableSlot = {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
};

const DAY_LABELS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export default function TutorDashboardPage() {
  const { user, sessionToken, hydrated } = useAuth();
  const [activeTab, setActiveTab] = useState<DashboardTab>("requests");

  const courses = useCourses();
  const earnings = useQuery(
    api.tutors.getTutorEarningsSummary,
    user && sessionToken ? { sessionToken } : "skip"
  );
  const myTutorBookings = useQuery(
    api.bookings.listMySessions,
    user && sessionToken ? { sessionToken, roleView: "tutor" } : "skip"
  );
  const myPayoutAccount = useQuery(
    api.auth.getMyPayoutAccount,
    user && sessionToken ? { sessionToken } : "skip"
  );
  const myApplications = useQuery(
    api.tutors.listApplications,
    user && sessionToken ? { userId: user.id, sessionToken } : "skip"
  );
  const myPayouts = useQuery(
    api.admin.listPayouts,
    earnings?.tutorId && sessionToken
      ? { tutorId: earnings.tutorId, sessionToken }
      : "skip"
  );
  const savedSlots = useQuery(
    api.tutors.getTutorAvailabilitySlots,
    earnings?.tutorId ? { tutorId: earnings.tutorId } : "skip"
  );

  const acceptSession = useMutation(api.bookings.acceptSession);
  const declineSession = useMutation(api.bookings.declineSession);
  const updateMeetingLink = useMutation(api.bookings.updateMeetingLink);
  const markTutorDone = useMutation(api.bookings.markTutorDone);
  const cancelSession = useMutation(api.bookings.cancelSession);
  const upsertPayoutAccount = useMutation(api.auth.upsertMyPayoutAccount);
  const upsertSlots = useMutation(api.tutors.upsertTutorAvailabilitySlots);

  const [meetingDrafts, setMeetingDrafts] = useState<Record<string, string>>(
    {}
  );
  const [declineDrafts, setDeclineDrafts] = useState<Record<string, string>>(
    {}
  );

  const [bankOrWalletOverride, setBankOrWallet] = useState<string | null>(null);
  const [accountNameOverride, setAccountName] = useState<string | null>(null);
  const [accountNumberOverride, setAccountNumber] = useState<string | null>(
    null
  );

  const [slotsOverride, setSlotsOverride] = useState<EditableSlot[] | null>(
    null
  );

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: "neutral" | "emphasis";
    text: string;
  } | null>(null);

  const bankOrWallet =
    bankOrWalletOverride ?? myPayoutAccount?.bankOrWallet ?? "";
  const accountName =
    accountNameOverride ?? myPayoutAccount?.accountName ?? "";
  const accountNumber =
    accountNumberOverride ?? myPayoutAccount?.accountNumber ?? "";

  const slotsDraft: EditableSlot[] = useMemo(() => {
    if (slotsOverride !== null) return slotsOverride;
    if (savedSlots && savedSlots.length > 0) {
      return savedSlots.map((s) => ({
        dayOfWeek: s.dayOfWeek,
        startTime: s.startTime,
        endTime: s.endTime,
      }));
    }
    return [
      { dayOfWeek: 1, startTime: "19:00", endTime: "20:00" },
      { dayOfWeek: 3, startTime: "19:00", endTime: "20:00" },
    ];
  }, [slotsOverride, savedSlots]);

  const setSlotsDraft = (
    updater: (prev: EditableSlot[]) => EditableSlot[]
  ) => {
    setSlotsOverride((prev) => updater(prev ?? slotsDraft));
  };

  const courseMap = useMemo(
    () => new Map(courses.map((c) => [c.id, c])),
    [courses]
  );

  const incomingRequests = useMemo(
    () => (myTutorBookings ?? []).filter((b) => b.status === "requested"),
    [myTutorBookings]
  );

  const activeAndPastSessions = useMemo(
    () => (myTutorBookings ?? []).filter((b) => b.status !== "requested"),
    [myTutorBookings]
  );

  if (!hydrated) {
    return (
      <Card>
        <p className="text-sm text-[#4A5960]">Loading Tutor Dashboard...</p>
      </Card>
    );
  }

  if (!user || !sessionToken) {
    return (
      <div className="mx-auto max-w-lg py-10">
        <Card className="space-y-4 text-center">
          <h1 className="text-xl font-semibold text-[#263238]">
            Sign In to Tutor Dashboard
          </h1>
          <p className="text-sm text-[#4A5960]">
            Sign in with your ITS email to manage incoming session requests,
            weekly availability, and escrow payouts.
          </p>
          <Link
            href="/login?next=%2Fdashboard-tutor"
            className={buttonClasses()}
          >
            Sign In with ITS Email
          </Link>
        </Card>
      </div>
    );
  }

  if (earnings === undefined) {
    return (
      <Card>
        <p className="text-sm text-[#4A5960]">
          Checking your verified tutor status...
        </p>
      </Card>
    );
  }

  if (earnings === null) {
    const latestApp = myApplications?.[0];
    return (
      <div className="mx-auto max-w-xl py-10">
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-2xl font-semibold text-[#263238]">
              Verified Tutor Access Required
            </h1>
            <Badge variant="outline">
              {latestApp?.status === "pending"
                ? "Pending Review"
                : "Not Registered"}
            </Badge>
          </div>
          <p className="text-sm text-[#4A5960]">
            {latestApp?.status === "pending"
              ? "Your tutor application is currently under review by KOLEARA admins. You will receive an email once your profile goes live."
              : latestApp?.status === "rejected"
                ? `Your previous application was declined: ${latestApp.rejectionReason ?? "Requirements not met"}. You may submit a new application.`
                : "Apply as an ITS peer tutor with your grade AB/A transcript or TA credential to start hosting sessions."}
          </p>
          <div className="flex flex-wrap gap-3">
            <Link href="/jadi-tutor" className={buttonClasses()}>
              {latestApp ? "View Application Status" : "Apply as a Tutor"}
            </Link>
            <Link
              href="/sesi"
              className={buttonClasses({ variant: "outline" })}
            >
              View Student Sessions
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  const handleAccept = async (bookingId: string) => {
    setBusyKey(`accept-${bookingId}`);
    setFeedback(null);
    const res = await acceptSession({
      bookingId,
      sessionToken,
      meetingLink: meetingDrafts[bookingId]?.trim() || undefined,
    });
    setBusyKey(null);
    setFeedback(
      res.ok
        ? {
            tone: "neutral",
            text: "Session accepted. The student has been notified to complete escrow payment.",
          }
        : { tone: "emphasis", text: res.error }
    );
  };

  const handleDecline = async (bookingId: string) => {
    setBusyKey(`decline-${bookingId}`);
    setFeedback(null);
    const res = await declineSession({
      bookingId,
      sessionToken,
      declineReason: declineDrafts[bookingId]?.trim() || undefined,
    });
    setBusyKey(null);
    setFeedback(
      res.ok
        ? { tone: "neutral", text: "Session request declined." }
        : { tone: "emphasis", text: res.error }
    );
  };

  const handleUpdateLink = async (bookingId: string) => {
    const link = meetingDrafts[bookingId]?.trim();
    if (!link) return;
    setBusyKey(`link-${bookingId}`);
    setFeedback(null);
    const res = await updateMeetingLink({
      bookingId,
      sessionToken,
      meetingLink: link,
    });
    setBusyKey(null);
    setFeedback(
      res.ok
        ? { tone: "neutral", text: "Meeting link or campus location saved." }
        : { tone: "emphasis", text: res.error }
    );
  };

  const handleMarkDone = async (bookingId: string) => {
    setBusyKey(`done-${bookingId}`);
    setFeedback(null);
    const res = await markTutorDone({ bookingId, sessionToken });
    setBusyKey(null);
    setFeedback(
      res.ok
        ? {
            tone: "neutral",
            text: "Session marked as held. 24-hour auto-confirmation timer started.",
          }
        : { tone: "emphasis", text: res.error }
    );
  };

  const handleTutorCancel = async (bookingId: string) => {
    setBusyKey(`cancel-${bookingId}`);
    setFeedback(null);
    const res = await cancelSession({
      bookingId,
      sessionToken,
      reason: "Cancelled by tutor from Tutor Dashboard.",
    });
    setBusyKey(null);
    setFeedback(
      res.ok
        ? { tone: "neutral", text: `Session cancelled. ${res.data.refundReason}` }
        : { tone: "emphasis", text: res.error }
    );
  };

  const handleSavePayoutAccount = async (e: FormEvent) => {
    e.preventDefault();
    setBusyKey("payout-account");
    setFeedback(null);
    const res = await upsertPayoutAccount({
      sessionToken,
      bankOrWallet,
      accountName,
      accountNumber,
    });
    setBusyKey(null);
    setFeedback(
      res.ok
        ? { tone: "neutral", text: "Payout account details saved." }
        : { tone: "emphasis", text: res.error }
    );
  };

  const handleSaveSlots = async (e: FormEvent) => {
    e.preventDefault();
    setBusyKey("slots");
    setFeedback(null);
    const res = await upsertSlots({
      sessionToken,
      slots: slotsDraft,
    });
    setBusyKey(null);
    setFeedback(
      res.ok
        ? {
            tone: "neutral",
            text: `Saved ${res.data.count} weekly availability slot(s).`,
          }
        : { tone: "emphasis", text: res.error }
    );
  };

  return (
    <section className="min-w-0 max-w-full space-y-5 pb-12 pt-1 sm:space-y-6 sm:pt-2">
      <div className="rounded-2xl border border-[#1E4761] bg-[#215273] p-4 text-white sm:p-6 lg:p-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <h1 className="break-words text-xl font-semibold sm:text-2xl lg:text-3xl">
              Tutor Dashboard: {user.name}
            </h1>
            <p className="mt-1 text-sm text-[#DCEAF3]">
              Respond to student briefs, manage active sessions, and track your
              escrow payouts.
            </p>
          </div>
          <Link
            href={`/tutor/${earnings.tutorId}`}
            className="inline-flex min-h-11 w-full shrink-0 items-center justify-center rounded-xl bg-white px-5 text-sm font-semibold text-[#215273] transition-colors hover:bg-[#EAF2F7] sm:w-auto"
          >
            View Public Profile
          </Link>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2.5 sm:mt-6 sm:grid-cols-4 sm:gap-3">
          <div className="min-w-0 rounded-xl bg-[#183D56] p-3.5 sm:p-4">
            <p className="text-xs text-[#DCEAF3]">Pending Requests</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">
              {incomingRequests.length}
            </p>
          </div>
          <div className="min-w-0 rounded-xl bg-[#183D56] p-3.5 sm:p-4">
            <p className="text-xs text-[#DCEAF3]">Held in Escrow</p>
            <p className="mt-1 break-words text-lg font-bold tabular-nums sm:text-xl">
              {formatIdr(earnings.heldIdr)}
            </p>
          </div>
          <div className="min-w-0 rounded-xl bg-[#183D56] p-3.5 sm:p-4">
            <p className="text-xs text-[#DCEAF3]">Ready for Payout</p>
            <p className="mt-1 break-words text-lg font-bold text-[#A7F3D0] tabular-nums sm:text-xl">
              {formatIdr(earnings.readyForPayoutIdr)}
            </p>
          </div>
          <div className="min-w-0 rounded-xl bg-[#183D56] p-3.5 sm:p-4">
            <p className="text-xs text-[#DCEAF3]">Total Paid Out</p>
            <p className="mt-1 break-words text-lg font-bold tabular-nums sm:text-xl">
              {formatIdr(earnings.paidOutIdr)}
            </p>
          </div>
        </div>
      </div>

      {feedback ? (
        <Notice tone={feedback.tone} role="status">
          {feedback.text}
        </Notice>
      ) : null}

      <div
        className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap"
        role="tablist"
        aria-label="Tutor dashboard sections"
      >
        {(
          [
            {
              id: "requests",
              label: `Incoming Requests (${incomingRequests.length})`,
            },
            {
              id: "schedule",
              label: `Active & Past Sessions (${activeAndPastSessions.length})`,
            },
            { id: "earnings", label: "Earnings & Payout Account" },
            { id: "slots", label: "Weekly Availability" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`inline-flex min-h-11 min-w-0 items-center justify-center rounded-xl border px-3 text-center text-xs font-semibold transition-colors tabular-nums sm:px-4 sm:text-sm ${
              activeTab === tab.id
                ? "border-[#285B7B] bg-[#285B7B] text-white"
                : "border-[#7A8E9B] bg-white text-[#263238] hover:bg-[#F5F9FC]"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === "requests" ? (
        incomingRequests.length === 0 ? (
          <Card className="py-12 text-center">
            <h2 className="text-base font-semibold text-[#263238]">
              No pending session requests right now
            </h2>
            <p className="mt-1 text-sm text-[#4A5960]">
              Keep your weekly availability slots up to date so students can
              book times that work for you.
            </p>
          </Card>
        ) : (
          <div className="space-y-4">
            {incomingRequests.map((booking) => {
              const course = courseMap.get(booking.courseId);
              return (
                <Card key={booking.id} className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-semibold text-[#263238]">
                          {course ? `${course.name}: ` : ""}
                          {booking.topic}
                        </h2>
                        <Badge variant="outline">Awaiting Your Response</Badge>
                      </div>
                      <p className="mt-1 text-sm text-[#4A5960] tabular-nums">
                        {formatWibDateTime(booking.startAt)} ·{" "}
                        {booking.sessionCount ?? 1} session(s) ·{" "}
                        <strong>{formatIdr(booking.price)}</strong>
                      </p>
                    </div>
                    <Link
                      href={`/sesi/${booking.id}`}
                      className="inline-flex min-h-11 items-center text-xs font-semibold text-[#285B7B] underline underline-offset-4 hover:text-[#1E4761]"
                    >
                      Open Session Room
                    </Link>
                  </div>

                  <div className="rounded-xl bg-[#F8FAFC] p-4 text-sm">
                    <p className="text-xs font-semibold text-[#4A5960]">
                      Pre-Session Brief ({booking.difficultyTier ?? "basic"})
                    </p>
                    <p className="mt-1 text-[#263238]">
                      {booking.diagnosticNotes ??
                        booking.brief ??
                        "No notes provided."}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <Input
                      id={`link-${booking.id}`}
                      label="Meeting Link or ITS Spot (Optional on accept)"
                      placeholder="https://meet.google.com/... or ITS Central Library"
                      value={meetingDrafts[booking.id] ?? ""}
                      onChange={(e) =>
                        setMeetingDrafts((prev) => ({
                          ...prev,
                          [booking.id]: e.target.value,
                        }))
                      }
                    />
                    <Input
                      id={`decline-${booking.id}`}
                      label="Decline Note (Optional)"
                      placeholder="e.g. Overlapping class schedule"
                      value={declineDrafts[booking.id] ?? ""}
                      onChange={(e) =>
                        setDeclineDrafts((prev) => ({
                          ...prev,
                          [booking.id]: e.target.value,
                        }))
                      }
                    />
                  </div>

                  <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
                    <Button
                      onClick={() => handleAccept(booking.id)}
                      disabled={busyKey !== null}
                      className="w-full sm:w-auto"
                    >
                      {busyKey === `accept-${booking.id}`
                        ? "Accepting..."
                        : "Accept & Lock Slot"}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => handleDecline(booking.id)}
                      disabled={busyKey !== null}
                      className="w-full sm:w-auto"
                    >
                      {busyKey === `decline-${booking.id}`
                        ? "Declining..."
                        : "Decline Request"}
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>
        )
      ) : null}

      {activeTab === "schedule" ? (
        activeAndPastSessions.length === 0 ? (
          <Card className="py-12 text-center">
            <h2 className="text-base font-semibold text-[#263238]">
              No scheduled or completed sessions yet
            </h2>
            <p className="mt-1 text-sm text-[#4A5960]">
              Accepted and paid sessions appear here with meeting link controls.
            </p>
          </Card>
        ) : (
          <div className="space-y-4">
            {activeAndPastSessions.map((booking) => {
              const course = courseMap.get(booking.courseId);
              const linkVal =
                meetingDrafts[booking.id] ?? booking.meetingLink ?? "";
              return (
                <Card key={booking.id} className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="solid">
                          {booking.status.replace(/_/g, " ").toUpperCase()}
                        </Badge>
                        <Badge variant="muted">
                          Escrow: {booking.escrowStatus ?? "none"}
                        </Badge>
                        {(booking.sessionCount ?? 1) > 1 ? (
                          <Badge variant="default" className="tabular-nums">
                            {booking.completedSessionsCount ?? 0}/
                            {booking.sessionCount} sessions
                          </Badge>
                        ) : null}
                      </div>
                      <h2 className="mt-1.5 text-base font-semibold text-[#263238]">
                        {course ? `${course.name}: ` : ""}
                        {booking.topic}
                      </h2>
                      <p className="text-sm text-[#4A5960] tabular-nums">
                        {formatWibDateTime(booking.startAt)} ·{" "}
                        {formatIdr(booking.price)}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 text-xs font-semibold">
                      <Link
                        href={`/sesi/${booking.id}`}
                        className="inline-flex min-h-11 items-center text-[#285B7B] underline underline-offset-4"
                      >
                        Session Room
                      </Link>
                      {booking.conversationId ? (
                        <Link
                          href={`/chat/${booking.conversationId}`}
                          className="inline-flex min-h-11 items-center text-[#285B7B] underline underline-offset-4"
                        >
                          Chat
                        </Link>
                      ) : null}
                    </div>
                  </div>

                  {booking.status === "accepted" ||
                  booking.status === "paid" ? (
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
                      <div className="flex-1">
                        <Input
                          id={`sched-link-${booking.id}`}
                          label="Meeting HTTPS Link or ITS Campus Location"
                          placeholder="https://meet.google.com/..."
                          value={linkVal}
                          onChange={(e) =>
                            setMeetingDrafts((prev) => ({
                              ...prev,
                              [booking.id]: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <Button
                        variant="outline"
                        onClick={() => handleUpdateLink(booking.id)}
                        disabled={busyKey !== null}
                      >
                        Save Link
                      </Button>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap gap-2.5">
                    {booking.status === "paid" ? (
                      <Button
                        size="sm"
                        onClick={() => handleMarkDone(booking.id)}
                        disabled={busyKey !== null}
                      >
                        {busyKey === `done-${booking.id}`
                          ? "Updating..."
                          : "Mark Session Held"}
                      </Button>
                    ) : null}
                    {booking.status === "accepted" ||
                    booking.status === "paid" ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleTutorCancel(booking.id)}
                        disabled={busyKey !== null}
                      >
                        Cancel Session
                      </Button>
                    ) : null}
                  </div>
                </Card>
              );
            })}
          </div>
        )
      ) : null}

      {activeTab === "earnings" ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card className="space-y-4">
            <div>
              <h2 className="text-lg font-semibold text-[#263238]">
                Payout Bank or E-Wallet Account
              </h2>
              <p className="text-xs text-[#4A5960]">
                KOLEARA admins transfer completed session payouts (100% of your
                rate during the pilot phase) to this account.
              </p>
            </div>
            <form onSubmit={handleSavePayoutAccount} className="space-y-4">
              <Input
                id="payout-bank"
                label="Bank / E-Wallet"
                placeholder="e.g. BCA, Mandiri, BNI, GoPay, OVO, Dana"
                value={bankOrWallet}
                onChange={(e) => setBankOrWallet(e.target.value)}
                required
              />
              <Input
                id="payout-name"
                label="Account Holder Name"
                placeholder="Name registered on bank or wallet"
                value={accountName}
                onChange={(e) => setAccountName(e.target.value)}
                required
              />
              <Input
                id="payout-number"
                label="Account or Mobile Wallet Number"
                placeholder="e.g. 081234567890"
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                required
              />
              <Button type="submit" disabled={busyKey === "payout-account"}>
                {busyKey === "payout-account"
                  ? "Saving..."
                  : "Save Payout Account"}
              </Button>
            </form>
          </Card>

          <Card className="space-y-4">
            <h2 className="text-lg font-semibold text-[#263238]">
              Payout Transfer History
            </h2>
            {!myPayouts || myPayouts.length === 0 ? (
              <p className="text-sm text-[#4A5960]">
                No payout batches processed yet. Confirmed sessions move into
                your Ready for Payout balance automatically.
              </p>
            ) : (
              <div className="space-y-3">
                {myPayouts.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-xl border border-[#CBD6DE] bg-[#F8FAFC] p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-[#263238] tabular-nums">
                        {formatIdr(p.amount)}
                      </p>
                      <Badge variant="solid">Paid Out</Badge>
                    </div>
                    <p className="mt-1 text-xs text-[#4A5960] tabular-nums">
                      {p.bookingIds.length} session(s) ·{" "}
                      {p.paidOutAt ? formatWibDateTime(p.paidOutAt) : "-"}
                    </p>
                    {p.proofUrl ? (
                      <a
                        href={p.proofUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-2 inline-flex min-h-11 items-center text-xs font-semibold text-[#285B7B] underline underline-offset-4"
                      >
                        View Transfer Receipt
                      </a>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      ) : null}

      {activeTab === "slots" ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-[#263238]">
                Weekly Availability Slots (WIB)
              </h2>
              <p className="text-sm text-[#4A5960]">
                Saved time slots update your public tutor profile and search
                availability immediately.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setSlotsDraft((prev) => [
                  ...prev,
                  { dayOfWeek: 2, startTime: "19:00", endTime: "20:00" },
                ])
              }
            >
              Add Time Slot
            </Button>
          </div>

          <form onSubmit={handleSaveSlots} className="space-y-3">
            {slotsDraft.map((slot, index) => (
              <div
                key={index}
                className="grid grid-cols-1 gap-3 rounded-xl border border-[#CBD6DE] bg-[#F8FAFC] p-3.5 sm:grid-cols-4 sm:items-end"
              >
                <Select
                  id={`slot-day-${index}`}
                  label="Day of Week"
                  value={String(slot.dayOfWeek)}
                  onChange={(e) => {
                    const nextDow = Number.parseInt(e.target.value, 10);
                    setSlotsDraft((prev) =>
                      prev.map((item, idx) =>
                        idx === index ? { ...item, dayOfWeek: nextDow } : item
                      )
                    );
                  }}
                >
                  {DAY_LABELS.map((label, dow) => (
                    <option key={label} value={dow}>
                      {label}
                    </option>
                  ))}
                </Select>

                <Input
                  id={`slot-start-${index}`}
                  label="Start Time (WIB)"
                  type="time"
                  value={slot.startTime}
                  onChange={(e) =>
                    setSlotsDraft((prev) =>
                      prev.map((item, idx) =>
                        idx === index
                          ? { ...item, startTime: e.target.value }
                          : item
                      )
                    )
                  }
                  required
                />

                <Input
                  id={`slot-end-${index}`}
                  label="End Time (WIB)"
                  type="time"
                  value={slot.endTime}
                  onChange={(e) =>
                    setSlotsDraft((prev) =>
                      prev.map((item, idx) =>
                        idx === index
                          ? { ...item, endTime: e.target.value }
                          : item
                      )
                    )
                  }
                  required
                />

                <Button
                  variant="ghost"
                  size="sm"
                  disabled={slotsDraft.length <= 1}
                  onClick={() =>
                    setSlotsDraft((prev) =>
                      prev.filter((_, idx) => idx !== index)
                    )
                  }
                >
                  Remove
                </Button>
              </div>
            ))}

            <div className="pt-2">
              <Button type="submit" disabled={busyKey === "slots"}>
                {busyKey === "slots"
                  ? "Saving Schedule..."
                  : "Save Weekly Schedule"}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}
    </section>
  );
}
