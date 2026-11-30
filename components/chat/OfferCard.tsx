"use client";

import { useState } from "react";
import Link from "next/link";
import type { Booking, Course, Payment } from "@/lib/contracts";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { formatIdr, formatWibDateTime } from "@/lib/formatters";

type OfferCardProps = {
  booking: Booking;
  course?: Course;
  payment?: Payment;
  tutorName: string;
  isLearner: boolean;
  onAccept: (bookingId: string) => Promise<{ ok: boolean; error?: string }>;
  onDecline: (bookingId: string) => Promise<{ ok: boolean; error?: string }>;
};

function getOfferStatusBadge(
  booking: Booking,
  payment?: Payment
): { label: string; variant: "default" | "solid" | "outline" | "muted" } {
  if (
    booking.status === "paid" ||
    booking.status === "completed" ||
    booking.status === "tutor_marked_done" ||
    payment?.status === "paid"
  ) {
    return { label: "Paid & Confirmed", variant: "solid" };
  }
  if (booking.status === "declined") {
    return { label: "Offer Declined", variant: "muted" };
  }
  if (booking.status === "accepted") {
    if (payment?.status === "pending_verification") {
      return {
        label: "Awaiting Admin Verification",
        variant: "outline",
      };
    }
    if (payment?.status === "rejected") {
      return {
        label: "Receipt Rejected: Re-upload",
        variant: "outline",
      };
    }
    return { label: "Accepted: Ready to Pay", variant: "outline" };
  }
  return { label: "Awaiting Student Response", variant: "default" };
}

export function OfferCard({
  booking,
  course,
  payment,
  tutorName,
  isLearner,
  onAccept,
  onDecline,
}: OfferCardProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const badge = getOfferStatusBadge(booking, payment);

  const handleAccept = async () => {
    if (busy || booking.status !== "offered") return;
    setBusy(true);
    setError(null);
    const res = await onAccept(booking.id);
    if (!res.ok) {
      setError(res.error ?? "Failed to accept session offer.");
    }
    setBusy(false);
  };

  const handleDecline = async () => {
    if (busy || booking.status !== "offered") return;
    setBusy(true);
    setError(null);
    const res = await onDecline(booking.id);
    if (!res.ok) {
      setError(res.error ?? "Failed to decline session offer.");
    }
    setBusy(false);
  };

  return (
    <div className="my-1.5 rounded-2xl border border-[#8EB4CE] bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E3EAEE] pb-3">
        <div>
          <h3 className="text-sm font-semibold text-[#263238]">
            {course?.name ?? booking.courseId}: {booking.topic}
          </h3>
          <p className="text-xs text-[#4A5960]">
            Session Offer by {tutorName}
          </p>
        </div>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>

      <dl className="mt-3 grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
        <div>
          <dt className="text-[#4A5960]">Schedule (WIB)</dt>
          <dd className="font-medium text-[#263238]">
            {formatWibDateTime(booking.startAt)}
          </dd>
        </div>
        <div>
          <dt className="text-[#4A5960]">Duration &amp; Mode</dt>
          <dd className="font-medium text-[#263238]">
            {booking.durationMinutes} min ·{" "}
            {booking.meetingMode === "offline_its"
              ? "In-Person (ITS Campus)"
              : "Online"}
          </dd>
        </div>
        <div>
          <dt className="text-[#4A5960]">Session Total</dt>
          <dd className="text-sm font-bold text-[#263238] tabular-nums">
            {formatIdr(booking.price)}
          </dd>
        </div>
        <div>
          <dt className="text-[#4A5960]">Booking ID</dt>
          <dd className="break-all font-mono text-[#4A5960]">{booking.id}</dd>
        </div>
      </dl>

      {booking.brief ? (
        <p className="mt-3 break-words rounded-xl bg-[#F5F9FC] px-3 py-2 text-xs text-[#263238]">
          Notes: {booking.brief}
        </p>
      ) : null}

      {error ? (
        <Notice tone="emphasis" role="alert" className="mt-3 text-xs">
          {error}
        </Notice>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2.5 border-t border-[#E3EAEE] pt-3">
        {booking.status === "offered" ? (
          isLearner ? (
            <>
              <Button
                size="sm"
                variant="primary"
                onClick={handleAccept}
                disabled={busy}
              >
                Accept Offer
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={handleDecline}
                disabled={busy}
              >
                Decline
              </Button>
            </>
          ) : (
            <p className="text-xs text-[#4A5960]">
              Waiting for the student to accept or decline this session offer.
            </p>
          )
        ) : null}

        {booking.status === "accepted" ? (
          isLearner ? (
            <Link
              href={`/pembayaran/${booking.id}`}
              className={buttonClasses({ size: "sm" })}
            >
              {payment?.status === "pending_verification"
                ? "View Verification Status"
                : payment?.status === "rejected"
                  ? "Re-upload QRIS Receipt"
                  : "Proceed to QRIS Checkout"}
            </Link>
          ) : (
            <p className="text-xs text-[#4A5960]">
              Offer accepted by student.{" "}
              {payment?.status === "pending_verification"
                ? "Transfer receipt is awaiting admin verification."
                : "Waiting for the student to complete payment."}
            </p>
          )
        ) : null}

        {booking.status === "paid" ||
        booking.status === "tutor_marked_done" ||
        booking.status === "completed" ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-medium text-[#285B7B]">
              Escrow payment verified.
            </span>
            <Link
              href={`/sesi/${booking.id}`}
              className="inline-flex min-h-11 items-center text-xs font-semibold text-[#285B7B] underline underline-offset-4"
            >
              Open Session Room
            </Link>
          </div>
        ) : null}

        {booking.status === "declined" ? (
          <p className="text-xs text-[#4A5960]">
            This offer was declined and cannot proceed to checkout.
          </p>
        ) : null}
      </div>
    </div>
  );
}
