"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import type { Id } from "@/convex/_generated/dataModel";
import { OrderSummary } from "@/components/payment/OrderSummary";
import { ProofForm } from "@/components/payment/ProofForm";
import { QrisPanel } from "@/components/payment/QrisPanel";
import { SuccessModal } from "@/components/payment/SuccessModal";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState, Notice } from "@/components/ui/Notice";
import { useAuth } from "@/features/auth/useAuth";
import { useCheckout } from "@/features/payment/usePayment";
import { formatWibDateTime } from "@/lib/formatters";

export function CheckoutView() {
  const params = useParams<{ id: string }>();
  const bookingId = typeof params.id === "string" ? params.id : "";
  return <CheckoutContent key={bookingId} bookingId={bookingId} />;
}

function CheckoutContent({ bookingId }: { bookingId: string }) {
  const router = useRouter();
  const { user, isAdmin, viewMode, hydrated } = useAuth();
  const {
    data,
    startPayment,
    submitProof,
    adminVerifyPayment,
    createMidtransSnap,
  } = useCheckout(bookingId);

  const [qrisOpen, setQrisOpen] = useState(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [successModalOpen, setSuccessModalOpen] = useState(false);
  const hadUserRef = useRef(false);

  useEffect(() => {
    if (user) {
      hadUserRef.current = true;
      return;
    }
    if (hydrated && !hadUserRef.current) {
      router.replace(
        `/login?next=${encodeURIComponent(`/pembayaran/${bookingId}`)}`
      );
    }
  }, [hydrated, user, bookingId, router]);

  if (!hydrated) {
    return (
      <Card>
        <p className="text-sm text-[#4A5960]">Loading payment details...</p>
      </Card>
    );
  }

  if (!user) {
    return (
      <Card className="mx-auto max-w-md space-y-3">
        <h1 className="text-lg font-semibold text-[#263238]">
          ITS Sign-In Required
        </h1>
        <p className="text-sm text-[#4A5960]">
          Sign in with your ITS student account to access escrow checkout.
        </p>
        <Link
          href={`/login?next=${encodeURIComponent(`/pembayaran/${bookingId}`)}`}
          className={buttonClasses()}
        >
          Sign In with ITS Email
        </Link>
      </Card>
    );
  }

  if (!data) {
    return (
      <EmptyState
        title="Checkout Not Found"
        description={`Booking "${bookingId}" was not found or does not belong to your account.`}
        action={
          <div className="flex flex-wrap gap-2.5">
            <Link href="/sesi" className={buttonClasses()}>
              View My Sessions
            </Link>
            <Link href="/cari" className={buttonClasses({ variant: "outline" })}>
              Find a Tutor
            </Link>
          </div>
        }
      />
    );
  }

  const { booking, payment, paymentConfig } = data;
  const isOwnerLearner = user.id === booking.learnerId;

  if (
    booking.status === "offered" ||
    booking.status === "requested" ||
    booking.status === "declined" ||
    booking.status === "cancelled" ||
    booking.status === "expired"
  ) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <EmptyState
          title="Checkout Not Available Yet"
          description={
            booking.status === "requested"
              ? "Your session request is still awaiting tutor approval. Checkout opens automatically once the tutor accepts."
              : booking.status === "offered"
                ? "Accept the session offer in chat first before proceeding to checkout."
                : `This booking is marked "${booking.status}" and can no longer be paid.`
          }
          action={
            <Link href={`/sesi/${booking.id}`} className={buttonClasses()}>
              Open Session Room
            </Link>
          }
        />
      </div>
    );
  }

  const handleOpenQris = async () => {
    setActionError(null);
    setBusy(true);
    const res = await startPayment();
    setBusy(false);
    if (!res.ok) {
      setActionError(res.error);
      return;
    }
    setQrisOpen(true);
  };

  const handleMidtransSnap = async () => {
    setActionError(null);
    setBusy(true);
    const res = await createMidtransSnap();
    setBusy(false);
    if (!res.ok) {
      setActionError(res.error);
      return;
    }
    window.open(res.data.redirectUrl, "_blank", "noopener,noreferrer");
  };

  const handleSubmitProof = async (args: {
    proofName: string;
    proofStorageId: Id<"_storage">;
  }) => {
    setActionError(null);
    const res = await submitProof(args);
    if (res.ok) {
      setQrisOpen(false);
    }
    return res;
  };

  const handleAdminDecision = async (decision: "approve" | "reject") => {
    setActionError(null);
    setBusy(true);
    const res = await adminVerifyPayment(decision);
    setBusy(false);
    if (!res.ok) {
      setActionError(res.error);
      return;
    }
    if (decision === "approve") {
      setSuccessModalOpen(true);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5 py-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#263238]">
            Tutoring Session Checkout
          </h1>
          <p className="mt-0.5 text-sm text-[#4A5960]">
            KOLEARA 0% Fee Pilot Escrow Protection
          </p>
        </div>
        <Link
          href={`/sesi/${booking.id}`}
          className="inline-flex min-h-11 items-center text-sm font-semibold text-[#285B7B] underline underline-offset-4 hover:text-[#1E4761]"
        >
          Back to Session Room
        </Link>
      </div>

      <OrderSummary data={data} />

      {booking.paymentDeadlineAt && payment.status === "unpaid" ? (
        <Notice title="Payment Window">
          Complete payment before{" "}
          <strong>{formatWibDateTime(booking.paymentDeadlineAt)}</strong> so
          your reserved time slot stays locked.
        </Notice>
      ) : null}

      {actionError ? (
        <Notice tone="emphasis" role="alert">
          {actionError}
        </Notice>
      ) : null}

      {isOwnerLearner &&
      (payment.status === "unpaid" || payment.status === "rejected") ? (
        <div className="space-y-4">
          {payment.status === "rejected" ? (
            <Notice title="Transfer Receipt Rejected" tone="emphasis" role="alert">
              {payment.rejectionReason ??
                "Your previous receipt could not be verified. Please upload a clear screenshot of the completed transfer."}
            </Notice>
          ) : null}

          {paymentConfig?.midtransEnabled ? (
            <Card className="space-y-3 bg-[#F5F9FC]">
              <p className="text-sm font-semibold text-[#263238]">
                Instant Checkout (Midtrans QRIS / Snap)
              </p>
              <Button fullWidth disabled={busy} onClick={handleMidtransSnap}>
                {busy ? "Preparing Midtrans..." : "Pay Instantly via Midtrans"}
              </Button>
            </Card>
          ) : null}

          {!qrisOpen ? (
            <Button fullWidth disabled={busy} onClick={handleOpenQris}>
              Show KOLEARA QRIS Code
            </Button>
          ) : (
            <>
              <QrisPanel amount={payment.amount} config={paymentConfig} />
              <ProofForm onSubmitProof={handleSubmitProof} />
            </>
          )}
        </div>
      ) : null}

      {payment.status === "pending_verification" ? (
        <div className="space-y-4">
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#263238]">
                Awaiting Admin Verification
              </h2>
              <Badge variant="outline">Pending Verification</Badge>
            </div>
            <p className="text-sm text-[#4A5960]">
              Transfer receipt{" "}
              <code className="break-all rounded bg-[#F5F9FC] px-1.5 py-0.5 font-mono text-xs text-[#263238]">
                {payment.proofName ?? "qris-receipt"}
              </code>
              {payment.submittedAt
                ? ` was received on ${formatWibDateTime(payment.submittedAt)}`
                : " was received"}
              . This page updates automatically in real time as soon as an admin
              approves your payment.
            </p>
            {payment.proofUrl ? (
              <div className="overflow-hidden rounded-xl border border-[#CBD6DE] bg-[#F8FAFC] p-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={payment.proofUrl}
                  alt="Uploaded transfer receipt"
                  width={480}
                  height={320}
                  className="mx-auto max-h-60 w-auto rounded-lg object-contain"
                />
              </div>
            ) : null}
          </Card>

          {isAdmin && viewMode === "admin" ? (
            <Card className="space-y-3 bg-[#F5F9FC]">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#263238]">
                  Verify Static QRIS Transfer
                </h3>
                <Badge variant="solid">Admin Quick Action</Badge>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <Button
                  disabled={busy}
                  onClick={() => handleAdminDecision("approve")}
                >
                  Approve &amp; Unlock Session
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => handleAdminDecision("reject")}
                >
                  Reject Receipt
                </Button>
              </div>
            </Card>
          ) : null}
        </div>
      ) : null}

      {payment.status === "paid" ? (
        <Card className="space-y-3 bg-[#F5F9FC]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#263238]">
              Payment Verified &amp; Held in Escrow
            </h2>
            <Badge variant="solid">Paid</Badge>
          </div>
          <p className="text-sm text-[#4A5960]">
            Verified
            {payment.verifiedAt
              ? ` on ${formatWibDateTime(payment.verifiedAt)}`
              : ""}
            . Funds remain protected in KOLEARA escrow until your session is
            completed.
          </p>
          <div className="flex flex-wrap gap-2.5 pt-1">
            <Link
              href={`/sesi/${booking.id}`}
              className={buttonClasses({ size: "sm" })}
            >
              Open Session Room (Link &amp; WhatsApp)
            </Link>
            <Link
              href={`/chat/${booking.conversationId}`}
              className={buttonClasses({ variant: "outline", size: "sm" })}
            >
              Message Tutor
            </Link>
          </div>
        </Card>
      ) : null}

      <SuccessModal
        open={successModalOpen && payment.status === "paid"}
        data={data}
        onClose={() => setSuccessModalOpen(false)}
      />
    </div>
  );
}
