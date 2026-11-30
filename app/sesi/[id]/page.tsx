"use client";

import { Suspense, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input, Textarea } from "@/components/ui/Input";
import { Notice } from "@/components/ui/Notice";
import { useAuth } from "@/features/auth/useAuth";
import type { BookingStatus, DifficultyTier } from "@/lib/contracts";
import {
  formatIdr,
  formatWhatsappHref,
  formatWibDateTime,
} from "@/lib/formatters";
import { isSafeHttpsUrl } from "@/lib/validators";

const TIMELINE_STEPS: Array<{ key: string; label: string }> = [
  { key: "requested", label: "Requested" },
  { key: "accepted", label: "Tutor Accepted" },
  { key: "paid", label: "Escrow Paid" },
  { key: "tutor_marked_done", label: "Session Held" },
  { key: "completed", label: "Confirmed" },
];

function getStepIndex(status: BookingStatus): number {
  switch (status) {
    case "requested":
    case "offered":
      return 0;
    case "accepted":
      return 1;
    case "paid":
      return 2;
    case "tutor_marked_done":
      return 3;
    case "completed":
      return 4;
    default:
      return -1;
  }
}

function difficultyLabel(tier?: DifficultyTier): string {
  switch (tier) {
    case "basic":
      return "Foundational (Step-by-step concept walkthrough)";
    case "intermediate":
      return "Intermediate (Understand basics, stuck on problem sets)";
    case "exam_prep":
      return "ETS / EAS Exam Prep (Past papers & strategy)";
    default:
      return "Standard";
  }
}

function formatCountdown(targetMs: number, nowMs: number): string {
  const diff = targetMs - nowMs;
  if (diff <= 0) return "Payment window expired";
  const totalMinutes = Math.floor(diff / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes}m remaining`;
}

function SessionTrackerContent() {
  const params = useParams<{ id: string }>();
  const bookingId = typeof params.id === "string" ? params.id : "";
  const { user, isAdmin, sessionToken, hydrated } = useAuth();

  const detail = useQuery(
    api.bookings.getSessionDetail,
    bookingId && sessionToken ? { bookingId, sessionToken } : "skip"
  );

  const acceptSession = useMutation(api.bookings.acceptSession);
  const declineSession = useMutation(api.bookings.declineSession);
  const updateMeetingLink = useMutation(api.bookings.updateMeetingLink);
  const markTutorDone = useMutation(api.bookings.markTutorDone);
  const disputeSession = useMutation(api.bookings.disputeSession);
  const cancelSession = useMutation(api.bookings.cancelSession);
  const confirmAndReview = useMutation(api.bookings.confirmAndReviewSession);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [meetingLinkDraft, setMeetingLinkInput] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [showCancelBox, setShowCancelBox] = useState(false);
  const [disputeReason, setDisputeReason] = useState("");
  const [showDisputeBox, setShowDisputeBox] = useState(false);

  const [clarityRating, setClarityRating] = useState<number>(5);
  const [pacingRating, setPacingRating] = useState<number>(5);
  const [reviewText, setReviewText] = useState("");

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: "neutral" | "emphasis";
    text: string;
  } | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const meetingLinkInput =
    meetingLinkDraft ?? detail?.booking.meetingLink ?? "";

  if (!hydrated) {
    return (
      <Card>
        <p className="text-sm text-[#4A5960]">Loading session room...</p>
      </Card>
    );
  }

  if (!user || !sessionToken) {
    return (
      <div className="mx-auto max-w-lg py-10">
        <Card className="space-y-4 text-center">
          <h1 className="text-xl font-semibold text-[#263238]">
            Sign-In Required
          </h1>
          <p className="text-sm text-[#4A5960]">
            Sign in with your ITS student email to view this session room.
          </p>
          <Link
            href={`/login?next=${encodeURIComponent(`/sesi/${bookingId}`)}`}
            className={buttonClasses()}
          >
            Sign In Now
          </Link>
        </Card>
      </div>
    );
  }

  if (detail === undefined) {
    return (
      <Card>
        <p className="text-sm text-[#4A5960]">
          Fetching live session status...
        </p>
      </Card>
    );
  }

  if (detail === null) {
    return (
      <div className="mx-auto max-w-lg py-10">
        <Card className="space-y-4 text-center">
          <h1 className="text-xl font-semibold text-[#263238]">
            Session Not Found
          </h1>
          <p className="text-sm text-[#4A5960]">
            This session does not exist or your account is not a registered
            participant.
          </p>
          <Link href="/sesi" className={buttonClasses()}>
            Back to My Sessions
          </Link>
        </Card>
      </div>
    );
  }

  const {
    booking,
    payment,
    tutor,
    learner,
    course,
    review,
    tutorWhatsapp,
    learnerWhatsapp,
  } = detail;
  const isLearner = booking.learnerId === user.id;
  const isTutor = tutor.userId === user.id;
  const isAdminObserver = isAdmin && !isLearner && !isTutor;
  const stepIndex = getStepIndex(booking.status);
  const canRevealContact =
    isAdminObserver ||
    booking.status === "paid" ||
    booking.status === "tutor_marked_done" ||
    booking.status === "completed";
  const canCancel =
    booking.status === "requested" ||
    booking.status === "offered" ||
    booking.status === "accepted" ||
    booking.status === "paid";
  const canDispute =
    (isLearner || isTutor) &&
    (booking.status === "paid" || booking.status === "tutor_marked_done");
  const sessionHasStarted = nowMs >= booking.startAt;
  const canLearnerReview =
    isLearner &&
    !(review && booking.status === "completed") &&
    (((booking.status === "paid" || booking.status === "tutor_marked_done") &&
      sessionHasStarted) ||
      booking.status === "completed");

  const handleAccept = async () => {
    setBusyAction("accept");
    setFeedback(null);
    const res = await acceptSession({
      bookingId: booking.id,
      sessionToken,
      meetingLink: meetingLinkInput.trim() || undefined,
    });
    setBusyAction(null);
    if (!res.ok) {
      setFeedback({ tone: "emphasis", text: res.error });
      return;
    }
    setFeedback({
      tone: "neutral",
      text: "Session request accepted. Waiting for the student to complete escrow payment.",
    });
  };

  const handleDecline = async () => {
    setBusyAction("decline");
    setFeedback(null);
    const res = await declineSession({
      bookingId: booking.id,
      sessionToken,
      declineReason: declineReason.trim() || undefined,
    });
    setBusyAction(null);
    if (!res.ok) {
      setFeedback({ tone: "emphasis", text: res.error });
      return;
    }
    setFeedback({ tone: "neutral", text: "Session request declined." });
  };

  const handleSaveMeetingLink = async (e: FormEvent) => {
    e.preventDefault();
    setBusyAction("link");
    setFeedback(null);
    const res = await updateMeetingLink({
      bookingId: booking.id,
      sessionToken,
      meetingLink: meetingLinkInput.trim(),
    });
    setBusyAction(null);
    if (!res.ok) {
      setFeedback({ tone: "emphasis", text: res.error });
      return;
    }
    setFeedback({
      tone: "neutral",
      text: "Meeting link or campus spot updated.",
    });
  };

  const handleMarkDone = async () => {
    setBusyAction("done");
    setFeedback(null);
    const res = await markTutorDone({
      bookingId: booking.id,
      sessionToken,
    });
    setBusyAction(null);
    if (!res.ok) {
      setFeedback({ tone: "emphasis", text: res.error });
      return;
    }
    setFeedback({
      tone: "neutral",
      text: "Session marked as held. If the student does not respond within 24 hours, completion confirms automatically.",
    });
  };

  const handleCancel = async () => {
    setBusyAction("cancel");
    setFeedback(null);
    const res = await cancelSession({
      bookingId: booking.id,
      sessionToken,
      reason: cancelReason.trim() || undefined,
    });
    setBusyAction(null);
    if (!res.ok) {
      setFeedback({ tone: "emphasis", text: res.error });
      return;
    }
    setShowCancelBox(false);
    setFeedback({
      tone: "neutral",
      text: `Session cancelled. ${res.data.refundReason}`,
    });
  };

  const handleDispute = async () => {
    setBusyAction("dispute");
    setFeedback(null);
    const res = await disputeSession({
      bookingId: booking.id,
      sessionToken,
      reason: disputeReason.trim(),
    });
    setBusyAction(null);
    if (!res.ok) {
      setFeedback({ tone: "emphasis", text: res.error });
      return;
    }
    setShowDisputeBox(false);
    setDisputeReason("");
    setFeedback({
      tone: "neutral",
      text: "Issue reported. Automatic payout has been frozen pending KOLEARA Admin review.",
    });
  };

  const handleSubmitReview = async (e: FormEvent) => {
    e.preventDefault();
    setBusyAction("review");
    setFeedback(null);
    const res = await confirmAndReview({
      bookingId: booking.id,
      sessionToken,
      clarityRating,
      pacingRating,
      reviewText: reviewText.trim() || undefined,
    });
    setBusyAction(null);
    if (!res.ok) {
      setFeedback({ tone: "emphasis", text: res.error });
      return;
    }
    setFeedback({
      tone: "neutral",
      text: "Session progress confirmed and review saved.",
    });
  };

  return (
    <section className="min-w-0 max-w-full space-y-5 pb-12 pt-1 sm:space-y-6 sm:pt-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/sesi"
          className="inline-flex min-h-11 items-center text-sm font-semibold text-[#285B7B] underline underline-offset-4 hover:text-[#1E4761]"
        >
          Back to My Sessions
        </Link>
        {booking.conversationId && !isAdminObserver ? (
          <Link
            href={`/chat/${booking.conversationId}`}
            className={buttonClasses({ variant: "outline", size: "sm" })}
          >
            Chat with {isLearner ? tutor.name : learner.name}
          </Link>
        ) : null}
      </div>

      {feedback ? (
        <Notice tone={feedback.tone} role="status">
          {feedback.text}
        </Notice>
      ) : null}

      <Card className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h1 className="text-xl font-semibold text-[#263238] sm:text-2xl">
              {course.name}: {booking.topic}
            </h1>
            <p className="text-sm text-[#4A5960] tabular-nums">
              Schedule: <strong>{formatWibDateTime(booking.startAt)}</strong> ·{" "}
              {booking.sessionCount ?? 1} session(s) x {booking.durationMinutes}{" "}
              min · <strong>{formatIdr(booking.price)}</strong>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="solid">
              {booking.status.replace(/_/g, " ").toUpperCase()}
            </Badge>
            <Badge variant="outline">
              Escrow: {booking.escrowStatus ?? "none"}
            </Badge>
            {(booking.sessionCount ?? 1) > 1 ? (
              <Badge variant="default" className="tabular-nums">
                Progress: {booking.completedSessionsCount ?? 0}/
                {booking.sessionCount} sessions
              </Badge>
            ) : null}
            <span className="break-all font-mono text-xs text-[#4A5960]">
              {booking.id}
            </span>
          </div>
        </div>

        {stepIndex >= 0 ? (
          <ol className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2 sm:grid-cols-5">
            {TIMELINE_STEPS.map((step, idx) => {
              const reached = idx <= stepIndex;
              return (
                <li
                  key={step.key}
                  className={`rounded-xl border px-3 py-2.5 text-xs font-semibold ${
                    idx === 4 ? "min-[400px]:col-span-2 sm:col-span-1" : ""
                  } ${
                    reached
                      ? "border-[#285B7B] bg-[#EAF2F7] text-[#285B7B]"
                      : "border-[#CBD6DE] bg-[#F8FAFC] text-[#5C6B73]"
                  }`}
                >
                  <span className="mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-white text-[11px] font-bold text-[#285B7B] tabular-nums">
                    {idx + 1}
                  </span>
                  {step.label}
                </li>
              );
            })}
          </ol>
        ) : booking.status === "disputed" ? (
          <Notice tone="emphasis" title="Escrow Frozen Under Admin Review">
            Automatic payout is paused while KOLEARA Admin investigates this
            session report.
            {booking.declineReason ? ` Report: ${booking.declineReason}` : ""}
          </Notice>
        ) : (
          <Notice tone="neutral">
            This booking closed with status <strong>{booking.status}</strong>.
            {booking.declineReason ? ` Note: ${booking.declineReason}` : ""}
          </Notice>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          {booking.status === "accepted" && isLearner ? (
            <Card className="space-y-4 border-[#D97706] bg-[#FFFBEB]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-[#78350F]">
                    Complete QRIS Escrow Payment
                  </h2>
                  <p className="mt-1 text-sm text-[#78350F]">
                    {payment?.status === "pending_verification"
                      ? "Your transfer receipt has been received and is awaiting admin verification."
                      : payment?.status === "rejected"
                        ? `Previous receipt rejected: ${payment.rejectionReason ?? "Please upload a clear transfer screenshot."}`
                        : "Transfer the exact session amount to KOLEARA QRIS and upload your receipt to lock this schedule."}
                  </p>
                </div>
                {booking.paymentDeadlineAt ? (
                  <Badge
                    variant="outline"
                    className="border-[#D97706] text-[#78350F] tabular-nums"
                  >
                    {formatCountdown(booking.paymentDeadlineAt, nowMs)}
                  </Badge>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <Link
                  href={`/pembayaran/${booking.id}`}
                  className={buttonClasses()}
                >
                  {payment?.status === "pending_verification"
                    ? "View Payment Status"
                    : "Pay Now via QRIS"}
                </Link>
                {booking.paymentDeadlineAt ? (
                  <span className="text-xs text-[#78350F]">
                    Deadline: {formatWibDateTime(booking.paymentDeadlineAt)}
                  </span>
                ) : null}
              </div>
            </Card>
          ) : null}

          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-[#263238]">
                Meeting Access &amp; WhatsApp Coordination
              </h2>
              <Badge variant={canRevealContact ? "solid" : "muted"}>
                {canRevealContact ? "Unlocked" : "Locked Until Paid"}
              </Badge>
            </div>

            {canRevealContact ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-[#CBD6DE] bg-[#F8FAFC] p-4">
                  <p className="text-xs font-semibold text-[#4A5960]">
                    {booking.meetingMode === "offline_its"
                      ? "ITS Campus Meeting Spot"
                      : "Online Meeting Link"}
                  </p>
                  {booking.meetingLink ? (
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2.5">
                      <p className="break-all text-sm font-semibold text-[#285B7B]">
                        {booking.meetingLink}
                      </p>
                      {isSafeHttpsUrl(booking.meetingLink) ? (
                        <a
                          href={booking.meetingLink}
                          target="_blank"
                          rel="noreferrer"
                          className={buttonClasses({ size: "sm" })}
                        >
                          Join Meeting
                        </a>
                      ) : null}
                    </div>
                  ) : (
                    <p className="mt-1 text-sm text-[#4A5960]">
                      The tutor has not posted a meeting link or campus spot
                      yet. Reach out via WhatsApp or Chat below.
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap gap-3">
                  {(isLearner || isAdminObserver) && tutorWhatsapp ? (
                    <a
                      href={formatWhatsappHref(
                        tutorWhatsapp,
                        `Hello ${tutor.name}, I am ${isAdminObserver ? "KOLEARA Admin" : learner.name} regarding ${course.name} (${booking.topic}).`
                      )}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-11 w-full items-center justify-center gap-2 break-words rounded-xl bg-[#166534] px-5 text-center text-sm font-semibold text-white hover:bg-[#14532D] sm:w-auto"
                    >
                      Contact Tutor on WhatsApp ({tutorWhatsapp})
                    </a>
                  ) : null}

                  {(isTutor || isAdminObserver) && learnerWhatsapp ? (
                    <a
                      href={formatWhatsappHref(
                        learnerWhatsapp,
                        `Hello ${learner.name}, I am ${isAdminObserver ? "KOLEARA Admin" : `${tutor.name} (KOLEARA Tutor)`} regarding ${course.name} (${booking.topic}).`
                      )}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-11 w-full items-center justify-center gap-2 break-words rounded-xl bg-[#166534] px-5 text-center text-sm font-semibold text-white hover:bg-[#14532D] sm:w-auto"
                    >
                      Contact Student on WhatsApp ({learnerWhatsapp})
                    </a>
                  ) : null}
                </div>
              </div>
            ) : (
              <Notice tone="neutral">
                For privacy protection, WhatsApp numbers and meeting links unlock
                automatically once escrow payment is verified.
              </Notice>
            )}

            {isTutor &&
            (booking.status === "accepted" || booking.status === "paid") ? (
              <form
                onSubmit={handleSaveMeetingLink}
                className="space-y-3 border-t border-[#E3EAEE] pt-4"
              >
                <Input
                  id="session-meeting-link"
                  label="Set Google Meet / Zoom HTTPS URL or ITS Campus Spot"
                  placeholder="https://meet.google.com/xxx-yyyy-zzz or ITS Central Library 2nd Floor"
                  value={meetingLinkInput}
                  onChange={(e) => setMeetingLinkInput(e.target.value)}
                  required
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={busyAction === "link"}
                >
                  {busyAction === "link"
                    ? "Saving..."
                    : "Save Link or Location"}
                </Button>
              </form>
            ) : null}
          </Card>

          {isTutor && booking.status === "requested" ? (
            <Card className="space-y-4 bg-[#F5F9FC]">
              <h2 className="text-lg font-semibold text-[#263238]">
                Respond to Session Request
              </h2>
              <Input
                id="accept-meeting-link"
                label="Initial Meeting Link or Campus Spot (Optional)"
                placeholder="https://meet.google.com/... or ITS Central Library"
                value={meetingLinkInput}
                onChange={(e) => setMeetingLinkInput(e.target.value)}
              />
              <div className="flex flex-wrap gap-3">
                <Button onClick={handleAccept} disabled={busyAction !== null}>
                  {busyAction === "accept"
                    ? "Accepting..."
                    : "Accept Session Request"}
                </Button>
              </div>
              <div className="space-y-2.5 border-t border-[#CBD6DE] pt-4">
                <Input
                  id="decline-reason"
                  label="Reason for Declining (Optional)"
                  placeholder="e.g. Schedule conflict with lab session"
                  value={declineReason}
                  onChange={(e) => setDeclineReason(e.target.value)}
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleDecline}
                  disabled={busyAction !== null}
                >
                  {busyAction === "decline" ? "Declining..." : "Decline Request"}
                </Button>
              </div>
            </Card>
          ) : null}

          {isTutor && booking.status === "paid" ? (
            <Card className="space-y-3">
              <h2 className="text-lg font-semibold text-[#263238]">
                Mark Tutoring Session as Held
              </h2>
              <p className="text-sm text-[#4A5960]">
                {sessionHasStarted
                  ? "Mark the session held once tutoring finishes. The student can confirm and leave a review; if there is no response within 24 hours, completion confirms automatically."
                  : `This button unlocks once the scheduled session time (${formatWibDateTime(booking.startAt)}) begins.`}
              </p>
              <Button
                onClick={handleMarkDone}
                disabled={!sessionHasStarted || busyAction !== null}
              >
                {busyAction === "done"
                  ? "Updating..."
                  : "Mark Session as Held"}
              </Button>
            </Card>
          ) : null}

          {canLearnerReview ? (
            <Card className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-[#263238]">
                  Confirm Session Completion &amp; Rate {tutor.name}
                </h2>
                <p className="mt-1 text-sm text-[#4A5960]">
                  {(booking.sessionCount ?? 1) > 1
                    ? `Confirming advances your package progress (${booking.completedSessionsCount ?? 0}/${booking.sessionCount} completed). Escrow releases after the final session.`
                    : `Confirming completion unlocks tutor payout from escrow for ${tutor.name}.`}
                </p>
              </div>

              <form onSubmit={handleSubmitReview} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium text-[#263238]">
                      Concept Clarity (1 to 5)
                    </legend>
                    <div className="flex gap-2">
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          aria-label={`Concept clarity ${star} out of 5`}
                          aria-pressed={clarityRating === star}
                          onClick={() => setClarityRating(star)}
                          className={`h-11 w-11 rounded-xl border text-sm font-semibold transition-colors tabular-nums ${
                            star <= clarityRating
                              ? "border-[#285B7B] bg-[#285B7B] text-white"
                              : "border-[#7A8E9B] bg-white text-[#263238] hover:bg-[#F5F9FC]"
                          }`}
                        >
                          {star}
                        </button>
                      ))}
                    </div>
                  </fieldset>

                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium text-[#263238]">
                      Session Pacing (1 to 5)
                    </legend>
                    <div className="flex gap-2">
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          aria-label={`Session pacing ${star} out of 5`}
                          aria-pressed={pacingRating === star}
                          onClick={() => setPacingRating(star)}
                          className={`h-11 w-11 rounded-xl border text-sm font-semibold transition-colors tabular-nums ${
                            star <= pacingRating
                              ? "border-[#3979A5] bg-[#3979A5] text-white"
                              : "border-[#7A8E9B] bg-white text-[#263238] hover:bg-[#F5F9FC]"
                          }`}
                        >
                          {star}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                </div>

                <Textarea
                  id="session-review-text"
                  label="Written Feedback (Optional)"
                  placeholder="What part of the tutor's explanation helped you most today?"
                  rows={3}
                  maxLength={600}
                  value={reviewText}
                  onChange={(e) => setReviewText(e.target.value)}
                />

                <Button type="submit" disabled={busyAction !== null}>
                  {busyAction === "review"
                    ? "Submitting Confirmation..."
                    : "Confirm Session & Submit Review"}
                </Button>
              </form>
            </Card>
          ) : null}

          {review ? (
            <Card className="space-y-2 bg-[#F8FAFC]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-[#263238]">
                  Submitted Session Review
                </h2>
                <span className="text-xs font-semibold text-[#285B7B] tabular-nums">
                  Clarity {review.clarityRating}/5 · Pacing{" "}
                  {review.pacingRating}/5
                </span>
              </div>
              {review.reviewText ? (
                <p className="text-sm text-[#4A5960]">
                  &ldquo;{review.reviewText}&rdquo;
                </p>
              ) : (
                <p className="text-xs text-[#4A5960]">
                  Numeric rating recorded without written comments.
                </p>
              )}
            </Card>
          ) : null}
        </div>

        <aside className="min-w-0 space-y-6">
          <Card className="space-y-4">
            <h2 className="text-base font-semibold text-[#263238]">
              Pre-Session Brief
            </h2>
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="text-xs text-[#4A5960]">Tutor</dt>
                <dd className="font-semibold text-[#263238]">
                  <Link
                    href={`/tutor/${tutor.id}`}
                    className="underline underline-offset-4 hover:text-[#285B7B]"
                  >
                    {tutor.name}
                  </Link>{" "}
                  ({tutor.department})
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#4A5960]">Student</dt>
                <dd className="font-medium text-[#263238]">
                  {learner.name}
                  {learner.department ? ` (${learner.department})` : ""}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#4A5960]">Difficulty Focus</dt>
                <dd className="font-medium text-[#263238]">
                  {difficultyLabel(booking.difficultyTier)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#4A5960]">Diagnostic Notes</dt>
                <dd className="mt-1 rounded-xl bg-[#F8FAFC] p-3 text-xs leading-relaxed text-[#263238]">
                  {booking.diagnosticNotes ??
                    booking.brief ??
                    "No additional diagnostic notes provided."}
                </dd>
              </div>
            </dl>
          </Card>

          {canCancel ? (
            <Card className="space-y-3 border-[#D48A8A] bg-[#FDF3F3]">
              <h2 className="text-sm font-semibold text-[#7A2727]">
                {isAdminObserver
                  ? "Admin Override Cancellation"
                  : "12-Hour Cancellation Policy"}
              </h2>
              <p className="text-xs leading-relaxed text-[#7A2727]">
                {isAdminObserver
                  ? "Administrator cancellation closes this booking immediately and marks escrow for a full 100% student refund regardless of the 12-hour window."
                  : "Student cancellations made at least 12 hours before start time qualify for a full refund. Late student cancellations (<12 hours) after payment release compensation to the tutor. Tutor-initiated cancellations always grant a full student refund."}
              </p>

              {!showCancelBox ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowCancelBox(true)}
                >
                  Cancel This Session
                </Button>
              ) : (
                <div className="space-y-2.5 pt-1">
                  <Input
                    id="cancel-reason"
                    label="Cancellation Reason"
                    placeholder="e.g. Rescheduled campus exam"
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      onClick={handleCancel}
                      disabled={busyAction === "cancel"}
                      className="bg-[#991B1B] border-[#991B1B] hover:bg-[#7F1D1D]"
                    >
                      {busyAction === "cancel"
                        ? "Cancelling..."
                        : "Confirm Cancellation"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowCancelBox(false)}
                    >
                      Keep Session
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          ) : null}

          {canDispute ? (
            <Card className="space-y-3 border-[#CBD6DE] bg-[#F8FAFC]">
              <h2 className="text-sm font-semibold text-[#263238]">
                Escrow Issue Protection
              </h2>
              <p className="text-xs leading-relaxed text-[#4A5960]">
                Tutor did not show up, ended early, or marked the session held
                by mistake? Reporting an issue freezes the 24-hour auto-release
                until KOLEARA Admin reviews it.
              </p>

              {!showDisputeBox ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowDisputeBox(true)}
                >
                  Report Session Issue
                </Button>
              ) : (
                <div className="space-y-2.5 pt-1">
                  <Textarea
                    id="dispute-reason"
                    label="Issue Details (10-500 characters)"
                    placeholder="Describe what happened so KOLEARA Admin can verify and resolve escrow..."
                    rows={3}
                    maxLength={500}
                    value={disputeReason}
                    onChange={(e) => setDisputeReason(e.target.value)}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      onClick={handleDispute}
                      disabled={
                        busyAction === "dispute" ||
                        disputeReason.trim().length < 10
                      }
                      className="border-[#991B1B] bg-[#991B1B] hover:bg-[#7F1D1D]"
                    >
                      {busyAction === "dispute"
                        ? "Freezing Escrow..."
                        : "Freeze Escrow & Submit Report"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowDisputeBox(false)}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          ) : null}
        </aside>
      </div>
    </section>
  );
}

export default function SessionTrackerPage() {
  return (
    <Suspense
      fallback={
        <Card>
          <p className="text-sm text-[#4A5960]">Loading session room...</p>
        </Card>
      }
    >
      <SessionTrackerContent />
    </Suspense>
  );
}
