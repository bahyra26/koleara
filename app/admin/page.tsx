"use client";

import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input, Select, Textarea } from "@/components/ui/Input";
import { Notice } from "@/components/ui/Notice";
import { useAuth } from "@/features/auth/useAuth";
import type { PaymentMode, VerificationBadge } from "@/lib/contracts";
import {
  formatIdr,
  formatWhatsappHref,
  formatWibDateTime,
  getInitials,
} from "@/lib/formatters";

type AdminTab =
  | "tutors"
  | "payments"
  | "disputes"
  | "users"
  | "qris"
  | "payouts";

export default function AdminConsolePage() {
  const router = useRouter();
  const {
    user,
    sessionToken,
    hydrated,
    isAdmin,
    viewMode,
    setViewMode,
    uploadFile,
    loginAdminWithKey,
    logout,
  } = useAuth();
  const [activeTab, setActiveTab] = useState<AdminTab>("payments");
  const [adminKeyInput, setAdminKeyInput] = useState("");
  const [adminLoginError, setAdminLoginError] = useState<string | null>(null);
  const [adminLoggingIn, setAdminLoggingIn] = useState(false);
  const [hydrationTimedOut, setHydrationTimedOut] = useState(false);

  useEffect(() => {
    if (hydrated) return;
    const timer = window.setTimeout(() => {
      setHydrationTimedOut(true);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [hydrated]);

  useEffect(() => {
    if (hydrated && isAdmin && viewMode !== "admin") {
      setViewMode("admin");
    }
  }, [hydrated, isAdmin, viewMode, setViewMode]);

  const authArgs =
    hydrated && isAdmin && sessionToken ? { sessionToken } : "skip";

  const pendingApps = useQuery(api.admin.listPendingApplications, authArgs);
  const pendingPayments = useQuery(api.admin.listPendingPayments, authArgs);
  const disputedBookings = useQuery(api.admin.listDisputedBookings, authArgs);
  const readyPayouts = useQuery(api.admin.listReadyPayouts, authArgs);
  const payoutHistory = useQuery(api.admin.listPayouts, authArgs);
  const pilotMetrics = useQuery(api.metrics.getPilotMetrics, authArgs);
  const allUsers = useQuery(api.auth.listUsers, authArgs);
  const paymentConfig = useQuery(api.payments.getPaymentConfig, {});

  const approveTutor = useMutation(api.admin.approveTutorApplication);
  const rejectTutor = useMutation(api.admin.rejectTutorApplication);
  const verifyPayment = useMutation(api.payments.simulateVerification);
  const resolveDispute = useMutation(api.admin.resolveDispute);
  const updatePaymentConfig = useMutation(api.payments.updatePaymentConfig);
  const createPayoutBatch = useMutation(api.admin.createPayoutBatch);

  const [badgeDrafts, setBadgeDrafts] = useState<
    Record<string, VerificationBadge>
  >({});
  const [rejectReasonDrafts, setRejectReasonDrafts] = useState<
    Record<string, string>
  >({});
  const [paymentRejectDrafts, setPaymentRejectDrafts] = useState<
    Record<string, string>
  >({});
  const [disputeNoteDrafts, setDisputeNoteDrafts] = useState<
    Record<string, string>
  >({});

  const [qrisModeOverride, setQrisMode] = useState<PaymentMode | null>(null);
  const [merchantNameOverride, setMerchantName] = useState<string | null>(null);
  const [accountInfoOverride, setAccountInfo] = useState<string | null>(null);
  const [instructionsOverride, setInstructions] = useState<string | null>(null);
  const [uploadedQrisStorageId, setUploadedQrisStorageId] =
    useState<Id<"_storage"> | null>(null);
  const [uploadedQrisPreview, setUploadedQrisPreview] = useState<string | null>(
    null
  );

  const [payoutProofs, setPayoutProofs] = useState<
    Record<string, { storageId: Id<"_storage">; fileName: string }>
  >({});

  const [userSearch, setUserSearch] = useState("");
  const [userRoleFilter, setUserRoleFilter] = useState<
    "all" | "learner" | "tutor" | "admin"
  >("all");

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: "neutral" | "emphasis";
    text: string;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (uploadedQrisPreview?.startsWith("blob:")) {
        URL.revokeObjectURL(uploadedQrisPreview);
      }
    };
  }, [uploadedQrisPreview]);

  const qrisMode: PaymentMode =
    qrisModeOverride ?? paymentConfig?.mode ?? "static_qris";
  const merchantName =
    merchantNameOverride ?? paymentConfig?.merchantName ?? "";
  const accountInfo =
    accountInfoOverride ?? paymentConfig?.accountInfo ?? "";
  const instructions =
    instructionsOverride ?? paymentConfig?.instructions ?? "";

  if (!hydrated && !hydrationTimedOut) {
    return (
      <Card className="mx-auto max-w-lg py-8 text-center">
        <p className="text-sm font-medium text-[#263238]">
          Loading KOLEARA Operations Console...
        </p>
        <p className="mt-1 text-xs text-[#4A5960]">
          Verifying your administrator session with Convex.
        </p>
      </Card>
    );
  }

  const handleAdminKeyLogin = async (e: FormEvent) => {
    e.preventDefault();
    setAdminLoginError(null);
    setAdminLoggingIn(true);
    const res = await loginAdminWithKey(adminKeyInput);
    setAdminLoggingIn(false);
    if (!res.ok) {
      setAdminLoginError(res.error);
      return;
    }
    setAdminKeyInput("");
  };

  if (!user || !sessionToken || !isAdmin) {
    return (
      <div className="mx-auto max-w-lg py-6 sm:py-10">
        <Card className="space-y-5">
          <div className="space-y-1">
            <Badge variant="outline">KOLEARA Operations Access</Badge>
            <h1 className="text-xl font-semibold text-[#263238]">
              Admin Console Sign-In
            </h1>
            <p className="text-sm text-[#4A5960]">
              {!hydrated && hydrationTimedOut
                ? "Koneksi sesi ke Convex (http://127.0.0.1:3210) belum merespons. Jika Anda memakai VPN browser (seperti Opera VPN), nonaktifkan sementara untuk localhost, pastikan pnpm exec convex dev aktif, atau masuk langsung menggunakan Admin Access Key di bawah."
                : user && !isAdmin
                  ? `Signed in as ${user.email} (non-admin). Enter the Admin Access Key below to sign straight in without email OTP.`
                  : "Sign in directly with the Admin Access Key (no email OTP required), or sign in with a team ITS email listed in KOLEARA_ADMIN_EMAILS."}
            </p>
          </div>

          <form onSubmit={handleAdminKeyLogin} className="space-y-4">
            <Input
              id="admin-access-key"
              type="password"
              label="Admin Access Key (KOLEARA_ADMIN_KEY)"
              placeholder="Enter KOLEARA_ADMIN_KEY"
              value={adminKeyInput}
              onChange={(e) => setAdminKeyInput(e.target.value)}
              helperText="Configure KOLEARA_ADMIN_KEY in Convex Environment Variables to lock admin console access in production."
            />

            {adminLoginError ? (
              <Notice tone="emphasis" role="alert">
                {adminLoginError}
              </Notice>
            ) : null}

            <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
              <Button
                type="submit"
                disabled={adminLoggingIn}
                className="w-full sm:w-auto"
              >
                {adminLoggingIn ? "Signing In..." : "Sign In as Admin"}
              </Button>
              {sessionToken ? (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full sm:w-auto"
                  onClick={() => {
                    void logout();
                  }}
                >
                  Reset Session
                </Button>
              ) : null}
              <Link
                href="/cari"
                className={buttonClasses({
                  variant: "outline",
                  className: "w-full sm:w-auto",
                })}
              >
                Back to Find Tutor
              </Link>
            </div>
          </form>
        </Card>
      </div>
    );
  }

  const handleApproveTutor = async (applicationId: string) => {
    setBusyKey(`approve-tutor-${applicationId}`);
    setFeedback(null);
    const badge = badgeDrafts[applicationId] ?? "grade";
    const res = await approveTutor({
      applicationId,
      badge,
      sessionToken,
    });
    setBusyKey(null);
    setFeedback(
      res.ok
        ? {
            tone: "neutral",
            text: `Approved tutor ${res.data.name} (${badge}). Uploaded credential file was automatically removed from storage.`,
          }
        : { tone: "emphasis", text: res.error }
    );
  };

  const handleRejectTutor = async (applicationId: string) => {
    setBusyKey(`reject-tutor-${applicationId}`);
    setFeedback(null);
    const res = await rejectTutor({
      applicationId,
      rejectionReason: rejectReasonDrafts[applicationId]?.trim() || undefined,
      sessionToken,
    });
    setBusyKey(null);
    setFeedback(
      res.rejected
        ? {
            tone: "neutral",
            text: "Application declined and credential file deleted from storage.",
          }
        : { tone: "emphasis", text: "Failed to decline tutor application." }
    );
  };

  const handleVerifyPayment = async (
    bookingId: string,
    decision: "approve" | "reject"
  ) => {
    setBusyKey(`pay-${decision}-${bookingId}`);
    setFeedback(null);
    const res = await verifyPayment({
      bookingId,
      decision,
      rejectionReason:
        decision === "reject"
          ? paymentRejectDrafts[bookingId]?.trim() || undefined
          : undefined,
      sessionToken,
    });
    setBusyKey(null);
    setFeedback(
      res.ok
        ? {
            tone: "neutral",
            text:
              decision === "approve"
                ? `Payment for ${bookingId} verified as PAID. Meeting link and WhatsApp contacts are now unlocked.`
                : `Transfer receipt for ${bookingId} rejected. The student can upload a new receipt.`,
          }
        : { tone: "emphasis", text: res.error }
    );
  };

  const handleQrisFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusyKey("upload-qris");
    setFeedback(null);
    const uploaded = await uploadFile(file);
    setBusyKey(null);
    if (!uploaded.ok) {
      setFeedback({ tone: "emphasis", text: uploaded.error });
      return;
    }
    if (uploadedQrisPreview) {
      URL.revokeObjectURL(uploadedQrisPreview);
    }
    setUploadedQrisStorageId(uploaded.data.storageId);
    setUploadedQrisPreview(URL.createObjectURL(file));
    setFeedback({
      tone: "neutral",
      text: `QRIS image "${uploaded.data.fileName}" uploaded. Click "Save QRIS Configuration" to publish across all checkouts.`,
    });
  };

  const handleSavePaymentConfig = async (e: FormEvent) => {
    e.preventDefault();
    setBusyKey("save-qris");
    setFeedback(null);
    const res = await updatePaymentConfig({
      sessionToken,
      mode: qrisMode,
      merchantName: merchantName.trim(),
      accountInfo: accountInfo.trim() || undefined,
      instructions: instructions.trim(),
      ...(uploadedQrisStorageId
        ? { qrisStorageId: uploadedQrisStorageId }
        : {}),
    });
    setBusyKey(null);
    if (!res.ok) {
      setFeedback({ tone: "emphasis", text: res.error });
      return;
    }
    if (uploadedQrisPreview) {
      URL.revokeObjectURL(uploadedQrisPreview);
    }
    setUploadedQrisStorageId(null);
    setUploadedQrisPreview(null);
    setFeedback({
      tone: "neutral",
      text: "QRIS configuration saved and live across all checkout pages.",
    });
  };

  const handlePayoutProofUpload = async (
    tutorId: string,
    event: ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusyKey(`upload-payout-${tutorId}`);
    const uploaded = await uploadFile(file);
    setBusyKey(null);
    if (!uploaded.ok) {
      setFeedback({ tone: "emphasis", text: uploaded.error });
      return;
    }
    setPayoutProofs((prev) => ({
      ...prev,
      [tutorId]: uploaded.data,
    }));
  };

  const handleCreatePayout = async (tutorId: string, bookingIds: string[]) => {
    setBusyKey(`payout-${tutorId}`);
    setFeedback(null);
    const proof = payoutProofs[tutorId];
    const res = await createPayoutBatch({
      tutorId,
      bookingIds,
      proofStorageId: proof?.storageId,
      proofFileName: proof?.fileName,
      sessionToken,
    });
    setBusyKey(null);
    setFeedback(
      res.ok
        ? {
            tone: "neutral",
            text: `Recorded payout batch of ${formatIdr(res.data.amount)} for ${bookingIds.length} completed session(s).`,
          }
        : { tone: "emphasis", text: res.error }
    );
  };

  const handleResolveDispute = async (
    bookingId: string,
    resolution: "refund_learner" | "release_tutor"
  ) => {
    setBusyKey(`dispute-${resolution}-${bookingId}`);
    setFeedback(null);
    const res = await resolveDispute({
      bookingId,
      resolution,
      resolutionNote: disputeNoteDrafts[bookingId]?.trim() || undefined,
      sessionToken,
    });
    setBusyKey(null);
    setFeedback(
      res.ok
        ? {
            tone: "neutral",
            text:
              resolution === "refund_learner"
                ? `Dispute for ${bookingId} resolved with a full student refund.`
                : `Dispute for ${bookingId} resolved; funds released to tutor payout queue.`,
          }
        : { tone: "emphasis", text: res.error }
    );
  };

  const activeQrisSrc =
    uploadedQrisPreview ?? paymentConfig?.qrisImageUrl ?? "/qris-koleara.svg";

  const userList = allUsers ?? [];
  const learnerCount = userList.filter((u) => u.role === "learner").length;
  const tutorCount = userList.filter((u) => u.role === "tutor").length;
  const adminCount = userList.filter((u) =>
    Boolean(u.isAdmin || u.role === "admin")
  ).length;
  const normalizedUserSearch = userSearch.trim().toLowerCase();
  const filteredUsers = [...userList]
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .filter((u) => {
      if (userRoleFilter === "learner" && u.role !== "learner") return false;
      if (userRoleFilter === "tutor" && u.role !== "tutor") return false;
      if (userRoleFilter === "admin" && !u.isAdmin && u.role !== "admin") {
        return false;
      }
      if (!normalizedUserSearch) return true;
      const haystack = [
        u.name,
        u.email,
        u.nrp ?? "",
        u.department ?? "",
        u.whatsapp ?? "",
        u.id,
        u.cohortYear ? String(u.cohortYear) : "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(normalizedUserSearch);
    });

  return (
    <section className="min-w-0 max-w-full space-y-5 pb-12 pt-1 sm:space-y-6 sm:pt-2">
      <div className="rounded-2xl border border-[#1E4761] bg-[#215273] p-4 text-white sm:p-6 lg:p-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold sm:text-2xl lg:text-3xl">
              Admin Operations Console
            </h1>
            <p className="mt-1 text-sm text-[#DCEAF3]">
              Verify QRIS escrow receipts, curate ITS tutor applications, review
              registered users, update merchant QRIS settings, and disburse
              tutor payouts.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setViewMode("user");
              router.push(
                !user.onboardedAt || !user.whatsapp
                  ? "/onboarding?next=%2Fcari"
                  : "/cari"
              );
            }}
            className="inline-flex min-h-11 w-full shrink-0 cursor-pointer items-center justify-center rounded-xl border border-white/30 bg-white/10 px-4 text-xs font-semibold text-white transition-colors hover:bg-white/20 sm:w-auto"
          >
            Switch to User View
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:mt-6 sm:grid-cols-3 sm:gap-3 lg:grid-cols-5">
          <div className="min-w-0 rounded-xl bg-[#183D56] p-3.5 sm:p-4">
            <p className="text-xs text-[#DCEAF3]">Pending QRIS Receipts</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">
              {pendingPayments?.length ?? 0}
            </p>
          </div>
          <div className="min-w-0 rounded-xl bg-[#183D56] p-3.5 sm:p-4">
            <p className="text-xs text-[#DCEAF3]">Tutor Applications</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">
              {pendingApps?.length ?? 0}
            </p>
          </div>
          <div className="min-w-0 rounded-xl bg-[#183D56] p-3.5 sm:p-4">
            <p className="text-xs text-[#DCEAF3]">Registered Users</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">
              {allUsers?.length ?? pilotMetrics?.totalUsers ?? 0}
            </p>
          </div>
          <div className="min-w-0 rounded-xl bg-[#183D56] p-3.5 sm:p-4">
            <p className="text-xs text-[#DCEAF3]">Tutors Ready for Payout</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">
              {readyPayouts?.length ?? 0}
            </p>
          </div>
          <div className="col-span-2 min-w-0 rounded-xl bg-[#183D56] p-3.5 sm:col-span-1 sm:p-4">
            <p className="text-xs text-[#DCEAF3]">Verified Escrow Volume</p>
            <p className="mt-1 break-words text-lg font-bold text-[#A7F3D0] tabular-nums sm:text-xl">
              {formatIdr(pilotMetrics?.totalRevenueIdr ?? 0)}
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
        aria-label="Admin console tabs"
      >
        {(
          [
            {
              id: "payments",
              label: "QRIS Verification",
              shortLabel: "QRIS Receipts",
              count: pendingPayments?.length ?? 0,
            },
            {
              id: "tutors",
              label: "Tutor Verification",
              shortLabel: "Tutor Apps",
              count: pendingApps?.length ?? 0,
            },
            {
              id: "disputes",
              label: "Escrow Disputes",
              shortLabel: "Disputes",
              count: disputedBookings?.length ?? 0,
            },
            {
              id: "users",
              label: "Registered Users",
              shortLabel: "Users",
              count: allUsers?.length ?? 0,
            },
            {
              id: "qris",
              label: "Static QRIS Settings",
              shortLabel: "QRIS Config",
            },
            {
              id: "payouts",
              label: "Payouts & Pilot Metrics",
              shortLabel: "Payouts",
              count: readyPayouts?.length ?? 0,
            },
          ] as ReadonlyArray<{
            id: AdminTab;
            label: string;
            shortLabel: string;
            count?: number;
          }>
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex min-h-11 min-w-0 items-center justify-between gap-2 rounded-xl border px-3 text-left text-xs font-semibold transition-colors sm:justify-center sm:px-4 sm:text-sm ${
                active
                  ? "border-[#285B7B] bg-[#285B7B] text-white"
                  : "border-[#7A8E9B] bg-white text-[#263238] hover:bg-[#F5F9FC]"
              }`}
            >
              <span className="min-w-0 truncate sm:hidden">
                {tab.shortLabel}
              </span>
              <span className="hidden sm:inline">{tab.label}</span>
              {tab.count !== undefined ? (
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                    active
                      ? "bg-white/20 text-white"
                      : "bg-[#EAF2F7] text-[#285B7B]"
                  }`}
                >
                  {tab.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div role="tabpanel" className="min-w-0">
      {activeTab === "payments" ? (
        !pendingPayments || pendingPayments.length === 0 ? (
          <Card className="py-12 text-center">
            <h2 className="text-base font-semibold text-[#263238]">
              No pending transfer receipts in queue
            </h2>
            <p className="mt-1 text-sm text-[#4A5960]">
              Receipts uploaded by students on checkout pages appear here in
              real time.
            </p>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {pendingPayments.map((pay) => (
              <Card key={pay.id} className="space-y-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-bold text-[#263238] tabular-nums">
                        {formatIdr(pay.amount)}
                      </h2>
                      <Badge variant="outline">Pending Review</Badge>
                    </div>
                    <p className="mt-1 break-all font-mono text-xs text-[#4A5960]">
                      Booking: {pay.bookingId}
                    </p>
                    {pay.submittedAt ? (
                      <p className="text-xs text-[#4A5960]">
                        Submitted: {formatWibDateTime(pay.submittedAt)}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 sm:justify-end">
                    <Link
                      href={`/sesi/${pay.bookingId}`}
                      className="inline-flex min-h-11 items-center text-xs font-semibold text-[#285B7B] underline underline-offset-4"
                    >
                      Session Detail
                    </Link>
                    <Link
                      href={`/pembayaran/${pay.bookingId}`}
                      className="inline-flex min-h-11 items-center text-xs font-semibold text-[#285B7B] underline underline-offset-4"
                    >
                      Open Checkout
                    </Link>
                  </div>
                </div>

                <dl className="grid grid-cols-1 gap-3 rounded-xl border border-[#DCE6EC] bg-[#F5F9FC] p-3.5 text-xs sm:grid-cols-2">
                  <div className="min-w-0">
                    <dt className="font-semibold text-[#4A5960]">
                      Ordered By (Student)
                    </dt>
                    <dd className="mt-0.5 break-words font-semibold text-[#263238]">
                      {pay.learnerName ?? pay.learnerId ?? "Unknown student"}
                      {pay.learnerNrp ? ` (NRP ${pay.learnerNrp})` : ""}
                    </dd>
                    {pay.learnerEmail ? (
                      <dd className="break-all text-[#4A5960]">
                        {pay.learnerEmail}
                      </dd>
                    ) : null}
                    {pay.learnerDepartment || pay.learnerWhatsapp ? (
                      <dd className="break-words text-[#4A5960]">
                        {[
                          pay.learnerDepartment,
                          pay.learnerWhatsapp
                            ? `WA: +${pay.learnerWhatsapp}`
                            : undefined,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </dd>
                    ) : null}
                  </div>
                  <div className="min-w-0">
                    <dt className="font-semibold text-[#4A5960]">
                      Tutor &amp; Session
                    </dt>
                    <dd className="mt-0.5 break-words font-semibold text-[#263238]">
                      {pay.tutorName ?? pay.tutorId ?? "Unknown tutor"}
                      {pay.courseName ? ` · ${pay.courseName}` : ""}
                    </dd>
                    {pay.topic ? (
                      <dd className="break-words text-[#4A5960]">
                        Topic: {pay.topic}
                      </dd>
                    ) : null}
                    {pay.startAt ? (
                      <dd className="text-[#4A5960] tabular-nums">
                        {formatWibDateTime(pay.startAt)} ·{" "}
                        {pay.sessionCount ?? 1} session(s)
                      </dd>
                    ) : null}
                  </div>
                </dl>

                {pay.proofUrl ? (
                  <div className="overflow-hidden rounded-xl border border-[#CBD6DE] bg-[#F8FAFC] p-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={pay.proofUrl}
                      alt={`Transfer receipt for ${pay.bookingId}`}
                      width={480}
                      height={320}
                      className="max-h-64 w-full rounded-lg object-contain"
                    />
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
                      <span className="min-w-0 truncate text-[#4A5960]">
                        {pay.proofName ?? "qris-receipt"}
                      </span>
                      <a
                        href={pay.proofUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex min-h-11 shrink-0 items-center font-semibold text-[#285B7B] underline underline-offset-4"
                      >
                        View Full Image
                      </a>
                    </div>
                  </div>
                ) : (
                  <Notice tone="neutral" className="text-xs">
                    File name: {pay.proofName ?? "No image attachment"}
                  </Notice>
                )}

                <Input
                  id={`pay-rej-${pay.bookingId}`}
                  label="Rejection Reason (Required only if rejecting)"
                  placeholder="e.g. Transfer amount mismatch or unreadable image"
                  value={paymentRejectDrafts[pay.bookingId] ?? ""}
                  onChange={(e) =>
                    setPaymentRejectDrafts((prev) => ({
                      ...prev,
                      [pay.bookingId]: e.target.value,
                    }))
                  }
                />

                <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
                  <Button
                    onClick={() => handleVerifyPayment(pay.bookingId, "approve")}
                    disabled={busyKey !== null}
                    className="w-full border-[#166534] bg-[#166534] hover:bg-[#14532D] sm:w-auto"
                  >
                    {busyKey === `pay-approve-${pay.bookingId}`
                      ? "Approving..."
                      : "Approve & Mark Paid"}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => handleVerifyPayment(pay.bookingId, "reject")}
                    disabled={busyKey !== null}
                    className="w-full sm:w-auto"
                  >
                    {busyKey === `pay-reject-${pay.bookingId}`
                      ? "Rejecting..."
                      : "Reject Receipt"}
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )
      ) : null}

      {activeTab === "tutors" ? (
        !pendingApps || pendingApps.length === 0 ? (
          <Card className="py-12 text-center">
            <h2 className="text-base font-semibold text-[#263238]">
              No pending tutor applications
            </h2>
            <p className="mt-1 text-sm text-[#4A5960]">
              New tutor applications submitted via /jadi-tutor appear here for
              academic credential review.
            </p>
          </Card>
        ) : (
          <div className="space-y-4">
            {pendingApps.map((app) => (
              <Card key={app.id} className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="break-words text-lg font-semibold text-[#263238]">
                        {app.name}
                      </h2>
                      <Badge variant="outline">Pending Verification</Badge>
                    </div>
                    <p className="mt-1 break-words text-sm text-[#4A5960] tabular-nums">
                      {app.department ?? "ITS"} · Cohort {app.cohort ?? "-"} ·
                      Rate <strong>{formatIdr(app.hourlyRate)}/session</strong>
                    </p>
                  </div>
                  <p className="text-xs text-[#4A5960]">
                    Submitted: {formatWibDateTime(app.createdAt)}
                  </p>
                </div>

                <p className="break-words rounded-xl bg-[#F8FAFC] p-3.5 text-sm text-[#263238]">
                  {app.bio}
                </p>

                <div className="grid grid-cols-1 gap-3 text-xs text-[#4A5960] sm:grid-cols-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#263238]">Courses</p>
                    <p className="break-words">{app.courseIds.join(", ")}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="font-semibold text-[#263238]">Topics</p>
                    <p className="break-words">{app.topics.join(", ")}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="font-semibold text-[#263238]">
                      Mode &amp; Languages
                    </p>
                    <p>
                      {app.teachingMode ?? "hybrid"} ·{" "}
                      {(app.languages ?? ["id"]).join("/").toUpperCase()}
                    </p>
                  </div>
                </div>

                {app.payoutBankOrWallet ? (
                  <p className="break-words text-xs text-[#4A5960]">
                    Payout Account:{" "}
                    <strong>
                      {app.payoutBankOrWallet} · {app.payoutAccountNumber} (
                      {app.payoutAccountName})
                    </strong>
                  </p>
                ) : null}

                {app.proofUrl ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#8EB4CE] bg-[#EAF2F7] px-3.5 py-2.5 text-xs sm:px-4">
                    <span className="min-w-0 break-all font-medium text-[#285B7B]">
                      Credential File: {app.proofFileName ?? "credential-proof"}
                    </span>
                    <a
                      href={app.proofUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-11 shrink-0 items-center font-semibold text-[#285B7B] underline underline-offset-4"
                    >
                      Inspect Transcript / TA Proof
                    </a>
                  </div>
                ) : (
                  <Notice tone="neutral" className="text-xs">
                    No credential file attached in storage.
                  </Notice>
                )}

                <div className="grid grid-cols-1 gap-3 border-t border-[#E3EAEE] pt-4 sm:grid-cols-2">
                  <Select
                    id={`app-badge-${app.id}`}
                    label="Verification Badge (On approval)"
                    value={badgeDrafts[app.id] ?? "grade"}
                    onChange={(e) =>
                      setBadgeDrafts((prev) => ({
                        ...prev,
                        [app.id]:
                          e.target.value === "asdos" ? "asdos" : "grade",
                      }))
                    }
                  >
                    <option value="grade">Verified Grade (AB / A)</option>
                    <option value="asdos">
                      Verified TA (Teaching / Lab Assistant)
                    </option>
                  </Select>
                  <Input
                    id={`app-rej-${app.id}`}
                    label="Decline Note (Optional)"
                    placeholder="e.g. Course grade not clearly visible on screenshot"
                    value={rejectReasonDrafts[app.id] ?? ""}
                    onChange={(e) =>
                      setRejectReasonDrafts((prev) => ({
                        ...prev,
                        [app.id]: e.target.value,
                      }))
                    }
                  />
                </div>

                <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                  <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
                    <Button
                      onClick={() => handleApproveTutor(app.id)}
                      disabled={busyKey !== null}
                      className="w-full sm:w-auto"
                    >
                      {busyKey === `approve-tutor-${app.id}`
                        ? "Approving..."
                        : "Approve & Publish Tutor"}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => handleRejectTutor(app.id)}
                      disabled={busyKey !== null}
                      className="w-full sm:w-auto"
                    >
                      {busyKey === `reject-tutor-${app.id}`
                        ? "Declining..."
                        : "Decline Application"}
                    </Button>
                  </div>
                  <span className="text-xs text-[#4A5960]">
                    Credential proof is deleted from storage immediately after
                    decision.
                  </span>
                </div>
              </Card>
            ))}
          </div>
        )
      ) : null}

      {activeTab === "disputes" ? (
        !disputedBookings || disputedBookings.length === 0 ? (
          <Card className="py-12 text-center">
            <h2 className="text-base font-semibold text-[#263238]">
              No active escrow disputes
            </h2>
            <p className="mt-1 text-sm text-[#4A5960]">
              Session issues reported by students or tutors appear here while
              automatic escrow payout stays frozen.
            </p>
          </Card>
        ) : (
          <div className="space-y-4">
            {disputedBookings.map(({ booking, learnerName, learnerEmail, tutorName }) => (
              <Card key={booking.id} className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="break-words text-lg font-semibold text-[#263238]">
                        {booking.topic} ({formatIdr(booking.price)})
                      </h2>
                      <Badge variant="solid">Escrow Frozen</Badge>
                    </div>
                    <p className="mt-1 break-words text-sm text-[#4A5960]">
                      Student: <strong>{learnerName}</strong> (
                      <span className="break-all">{learnerEmail}</span>) · Tutor:{" "}
                      <strong>{tutorName}</strong>
                    </p>
                    <p className="mt-0.5 text-xs text-[#4A5960] tabular-nums">
                      Scheduled: {formatWibDateTime(booking.startAt)} · ID:{" "}
                      <span className="break-all font-mono">{booking.id}</span>
                    </p>
                  </div>
                  <Link
                    href={`/sesi/${booking.id}`}
                    className="inline-flex min-h-11 shrink-0 items-center text-xs font-semibold text-[#285B7B] underline underline-offset-4"
                  >
                    Inspect Session Room
                  </Link>
                </div>

                <div className="break-words rounded-xl border border-[#D48A8A] bg-[#FDF3F3] p-3.5 text-sm text-[#7A2727]">
                  {booking.declineReason ?? "Issue reported without additional notes."}
                </div>

                <Input
                  id={`disp-note-${booking.id}`}
                  label="Admin Resolution Note (Optional)"
                  placeholder="e.g. Verified no-show via chat logs; issuing full refund"
                  value={disputeNoteDrafts[booking.id] ?? ""}
                  onChange={(e) =>
                    setDisputeNoteDrafts((prev) => ({
                      ...prev,
                      [booking.id]: e.target.value,
                    }))
                  }
                />

                <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
                  <Button
                    onClick={() => handleResolveDispute(booking.id, "refund_learner")}
                    disabled={busyKey !== null}
                    className="w-full border-[#991B1B] bg-[#991B1B] hover:bg-[#7F1D1D] sm:w-auto"
                  >
                    {busyKey === `dispute-refund_learner-${booking.id}`
                      ? "Refunding..."
                      : "Refund Student"}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => handleResolveDispute(booking.id, "release_tutor")}
                    disabled={busyKey !== null}
                    className="w-full sm:w-auto"
                  >
                    {busyKey === `dispute-release_tutor-${booking.id}`
                      ? "Releasing..."
                      : "Release Payout to Tutor"}
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )
      ) : null}

      {activeTab === "users" ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-[#263238]">
                Registered ITS Users
              </h2>
              <p className="text-xs text-[#4A5960] tabular-nums">
                Showing {filteredUsers.length} of {allUsers?.length ?? 0}{" "}
                user(s)
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_220px]">
            <Input
              id="admin-user-search"
              label="Search Users"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              placeholder="Name, ITS email, NRP, department, or WhatsApp..."
            />
            <Select
              id="admin-user-role-filter"
              label="Filter by Role"
              value={userRoleFilter}
              onChange={(e) =>
                setUserRoleFilter(
                  e.target.value as "all" | "learner" | "tutor" | "admin"
                )
              }
            >
              <option value="all">
                All Roles ({allUsers?.length ?? 0})
              </option>
              <option value="learner">Students ({learnerCount})</option>
              <option value="tutor">Tutors ({tutorCount})</option>
              <option value="admin">Admins ({adminCount})</option>
            </Select>
          </div>

          {allUsers === undefined ? (
            <p className="py-6 text-center text-sm text-[#4A5960]">
              Loading registered users...
            </p>
          ) : filteredUsers.length === 0 ? (
            <p className="py-6 text-center text-sm text-[#4A5960]">
              {userList.length === 0
                ? "No registered users found yet."
                : "No registered users match your current search or role filter."}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {filteredUsers.map((u) => {
                const initials = getInitials(u.name);
                const waHref = u.whatsapp
                  ? formatWhatsappHref(u.whatsapp)
                  : "";
                const waDisplay = waHref
                  ? waHref.slice("https://wa.me/".length)
                  : "";
                const isUserAdmin = Boolean(u.isAdmin || u.role === "admin");

                return (
                  <div
                    key={u.id}
                    className="flex min-w-0 max-w-full flex-col justify-between overflow-hidden rounded-2xl border border-[#CBD6DE] bg-[#F8FAFC] p-3.5 sm:p-4"
                  >
                    <div>
                      <div className="flex min-w-0 items-start gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#CBD6DE] bg-[#285B7B] text-xs font-semibold text-white">
                          {u.avatarUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={u.avatarUrl}
                              alt={u.name}
                              width={40}
                              height={40}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <span>{initials}</span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="break-words font-semibold leading-snug text-[#263238]">
                            {u.name}
                            {u.id === user.id ? (
                              <span className="ml-1.5 text-xs font-normal text-[#4A5960]">
                                (You)
                              </span>
                            ) : null}
                          </p>
                          <p className="mt-0.5 break-all text-xs text-[#4A5960]">
                            {u.email}
                          </p>
                        </div>
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        {isUserAdmin ? (
                          <Badge variant="solid">Admin</Badge>
                        ) : null}
                        {u.role === "tutor" ? (
                          <Badge variant="default">Tutor</Badge>
                        ) : u.role === "learner" ? (
                          <Badge variant="outline">Student</Badge>
                        ) : null}
                        {u.onboardedAt ? (
                          <Badge variant="default">Onboarded</Badge>
                        ) : (
                          <Badge variant="muted">Pending Onboarding</Badge>
                        )}
                      </div>

                      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-[#E3EAEE] pt-3 text-xs">
                        <div className="min-w-0">
                          <dt className="text-[#4A5960]">NRP</dt>
                          <dd className="mt-0.5 break-all font-medium text-[#263238] tabular-nums">
                            {u.nrp ?? "-"}
                          </dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="text-[#4A5960]">Cohort / Lang</dt>
                          <dd className="mt-0.5 font-medium text-[#263238] tabular-nums">
                            {u.cohortYear ?? "-"} ·{" "}
                            {(u.preferredLanguage ?? "id").toUpperCase()}
                          </dd>
                        </div>
                        <div className="col-span-2 min-w-0 sm:col-span-1">
                          <dt className="text-[#4A5960]">Department</dt>
                          <dd className="mt-0.5 break-words font-medium text-[#263238]">
                            {u.department || "Not set"}
                          </dd>
                        </div>
                        <div className="col-span-2 min-w-0 sm:col-span-1">
                          <dt className="text-[#4A5960]">Joined</dt>
                          <dd className="mt-0.5 font-medium text-[#263238] tabular-nums">
                            {u.createdAt ? formatWibDateTime(u.createdAt) : "-"}
                          </dd>
                        </div>
                      </dl>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#E3EAEE] pt-2.5 text-xs">
                      <span className="min-w-0 break-all font-mono text-[11px] text-[#5C6B73]">
                        {u.id}
                      </span>
                      {waHref ? (
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex min-h-11 shrink-0 items-center rounded-xl border border-[#8EB4CE] bg-white px-3 text-xs font-semibold text-[#285B7B] transition-colors hover:bg-[#EAF2F7] tabular-nums"
                        >
                          WA +{waDisplay}
                        </a>
                      ) : (
                        <span className="text-[11px] font-medium text-[#5C6B73]">
                          WA not set
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      ) : null}

      {activeTab === "qris" ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card className="space-y-4">
            <div>
              <h2 className="text-lg font-semibold text-[#263238]">
                Static QRIS &amp; Gateway Configuration
              </h2>
              <p className="mt-1 text-xs text-[#4A5960]">
                Upload one official KOLEARA QRIS image here. Every student
                checkout page displays the latest configuration immediately.
              </p>
            </div>

            <form onSubmit={handleSavePaymentConfig} className="space-y-4">
              <Select
                id="qris-payment-mode"
                label="Active Checkout Mode"
                value={qrisMode}
                onChange={(e) =>
                  setQrisMode(
                    e.target.value === "midtrans" ? "midtrans" : "static_qris"
                  )
                }
              >
                <option value="static_qris">
                  KOLEARA Static QRIS + Admin Verification (Primary)
                </option>
                <option
                  value="midtrans"
                  disabled={!paymentConfig?.midtransEnabled}
                >
                  Midtrans Snap{" "}
                  {paymentConfig?.midtransEnabled
                    ? "(Enabled)"
                    : "(Set MIDTRANS_SERVER_KEY in Convex env first)"}
                </option>
              </Select>

              <Input
                id="qris-merchant"
                label="QRIS Merchant Name"
                placeholder="KOLEARA ITS"
                value={merchantName}
                onChange={(e) => setMerchantName(e.target.value)}
                required
              />

              <Input
                id="qris-account"
                label="Additional Account / NMID Info (Optional)"
                placeholder="e.g. BCA 1234567890 (KOLEARA Treasury)"
                value={accountInfo}
                onChange={(e) => setAccountInfo(e.target.value)}
              />

              <Textarea
                id="qris-instructions"
                label="Student Checkout Instructions"
                rows={3}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                required
              />

              <div className="min-w-0 space-y-1.5">
                <label
                  htmlFor="qris-photo-upload"
                  className="block text-sm font-medium text-[#263238]"
                >
                  Upload Official QRIS Image (PNG, JPG, WebP)
                </label>
                <input
                  id="qris-photo-upload"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleQrisFileChange}
                  disabled={busyKey === "upload-qris"}
                  className="block min-h-11 min-w-0 max-w-full w-full rounded-xl border border-[#7A8E9B] bg-[#F8FAFC] px-3 py-2 text-sm text-[#263238] file:mr-3 file:rounded-lg file:border-0 file:bg-[#285B7B] file:px-3.5 file:py-1.5 file:text-xs file:font-semibold file:text-white hover:file:bg-[#1E4761]"
                />
                {busyKey === "upload-qris" ? (
                  <p className="text-xs text-[#285B7B]">
                    Uploading QRIS image to Convex Storage...
                  </p>
                ) : null}
              </div>

              <Button
                type="submit"
                disabled={busyKey !== null}
                className="w-full sm:w-auto"
              >
                {busyKey === "save-qris"
                  ? "Saving..."
                  : "Save QRIS Configuration"}
              </Button>
            </form>
          </Card>

          <Card className="flex flex-col items-center justify-center space-y-4 bg-[#F8FAFC] text-center">
            <p className="text-xs font-semibold text-[#4A5960]">
              Live Student Checkout Preview
            </p>
            <div className="max-w-full overflow-hidden rounded-2xl border border-[#CBD6DE] bg-white p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={activeQrisSrc}
                alt={`QRIS preview for ${merchantName || "KOLEARA"}`}
                width={288}
                height={288}
                className="mx-auto max-h-72 w-full max-w-[260px] rounded-lg object-contain sm:max-h-80 sm:max-w-[288px]"
              />
            </div>
            <p className="text-sm font-semibold text-[#263238]">
              {merchantName || "KOLEARA ITS"}
            </p>
            {accountInfo ? (
              <p className="break-words text-xs text-[#4A5960]">
                {accountInfo}
              </p>
            ) : null}
          </Card>
        </div>
      ) : null}

      {activeTab === "payouts" ? (
        <div className="space-y-6">
          <Card className="space-y-4">
            <h2 className="text-lg font-semibold text-[#263238]">
              Tutor Payout Queue (Ready to Disburse)
            </h2>
            {!readyPayouts || readyPayouts.length === 0 ? (
              <p className="text-sm text-[#4A5960]">
                All completed session earnings have been disbursed, or no
                bookings are currently in ready_for_payout state.
              </p>
            ) : (
              <div className="space-y-3">
                {readyPayouts.map((item) => {
                  const uploadedProof = payoutProofs[item.tutorId];
                  const fileInputId = `payout-proof-${item.tutorId}`;
                  return (
                    <div
                      key={item.tutorId}
                      className="min-w-0 space-y-3 rounded-2xl border border-[#CBD6DE] bg-[#F8FAFC] p-3.5 sm:p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-[#263238]">
                            {item.tutorName}
                          </p>
                          <p className="break-words text-xs text-[#4A5960] tabular-nums">
                            {item.bookingIds.length} completed session(s) ·{" "}
                            {item.payoutAccount
                              ? `${item.payoutAccount.bankOrWallet} ${item.payoutAccount.accountNumber} (${item.payoutAccount.accountName})`
                              : "Tutor has not saved a payout account yet"}
                          </p>
                        </div>
                        <p className="shrink-0 text-lg font-bold text-[#166534] tabular-nums">
                          {formatIdr(item.totalAmount)}
                        </p>
                      </div>

                      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <label
                            htmlFor={fileInputId}
                            className="text-xs font-medium text-[#263238]"
                          >
                            Optional Transfer Receipt
                          </label>
                          <input
                            id={fileInputId}
                            type="file"
                            accept="image/jpeg,image/png,image/webp,application/pdf"
                            onChange={(e) =>
                              handlePayoutProofUpload(item.tutorId, e)
                            }
                            className="min-h-11 min-w-0 max-w-full w-full rounded-xl border border-[#7A8E9B] bg-white px-2.5 py-1.5 text-xs text-[#263238] file:mr-2.5 file:rounded-lg file:border-0 file:bg-[#EAF2F7] file:px-3 file:py-1 file:text-xs file:font-semibold file:text-[#285B7B]"
                          />
                        </div>
                        {uploadedProof ? (
                          <span className="break-all text-xs font-semibold text-[#166534]">
                            Attached: {uploadedProof.fileName}
                          </span>
                        ) : null}
                        <Button
                          size="sm"
                          onClick={() =>
                            handleCreatePayout(item.tutorId, item.bookingIds)
                          }
                          disabled={busyKey !== null}
                          className="w-full sm:w-auto"
                        >
                          {busyKey === `payout-${item.tutorId}`
                            ? "Recording..."
                            : "Record Payout Transfer"}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {payoutHistory && payoutHistory.length > 0 ? (
            <Card className="space-y-3">
              <h2 className="text-base font-semibold text-[#263238]">
                Recent Payout Batches
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {payoutHistory.slice(0, 10).map((p) => (
                  <div
                    key={p.id}
                    className="min-w-0 rounded-xl border border-[#CBD6DE] bg-[#F8FAFC] p-3.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 break-all font-semibold text-[#263238] tabular-nums">
                        {p.tutorId}: {formatIdr(p.amount)}
                      </span>
                      <Badge variant="solid">Paid Out</Badge>
                    </div>
                    <p className="mt-1 text-[#4A5960] tabular-nums">
                      {p.bookingIds.length} session(s) ·{" "}
                      {p.paidOutAt ? formatWibDateTime(p.paidOutAt) : "-"}
                    </p>
                    {p.proofUrl ? (
                      <a
                        href={p.proofUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 inline-flex min-h-11 items-center font-semibold text-[#285B7B] underline underline-offset-4"
                      >
                        Transfer Receipt
                      </a>
                    ) : null}
                  </div>
                ))}
              </div>
            </Card>
          ) : null}

          {pilotMetrics ? (
            <Card className="space-y-4">
              <h2 className="text-lg font-semibold text-[#263238]">
                KOLEARA Pilot Performance Metrics
              </h2>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                <MetricBox
                  label="Total Users"
                  value={String(pilotMetrics.totalUsers)}
                />
                <MetricBox
                  label="Verified Tutors"
                  value={String(pilotMetrics.totalVerifiedTutors)}
                />
                <MetricBox
                  label="Total Bookings"
                  value={String(pilotMetrics.totalBookings)}
                />
                <MetricBox
                  label="Completed Sessions"
                  value={String(pilotMetrics.completedBookings)}
                />
                <MetricBox
                  label="Acceptance Rate"
                  value={`${pilotMetrics.acceptanceRatePercent}%`}
                />
                <MetricBox
                  label="Payment Completion"
                  value={`${pilotMetrics.paymentCompletionRatePercent}%`}
                />
                <MetricBox
                  label="Session Completion"
                  value={`${pilotMetrics.sessionCompletionRatePercent}%`}
                />
                <MetricBox
                  label="Median Time to Accept"
                  value={
                    pilotMetrics.medianTimeToAcceptMinutes !== null
                      ? `${pilotMetrics.medianTimeToAcceptMinutes} min`
                      : "-"
                  }
                />
                <MetricBox
                  label="Median Time to 1st Request"
                  value={
                    pilotMetrics.medianTimeToFirstRequestMinutes !== null
                      ? `${pilotMetrics.medianTimeToFirstRequestMinutes} min`
                      : "-"
                  }
                />
                <MetricBox
                  label="Avg Clarity Rating"
                  value={`${pilotMetrics.averageClarityRating}/5`}
                />
                <MetricBox
                  label="Avg Pacing Rating"
                  value={`${pilotMetrics.averagePacingRating}/5`}
                />
                <MetricBox
                  label="Total Reviews"
                  value={String(pilotMetrics.totalReviews)}
                />
                <MetricBox
                  label="Total Escrow Volume"
                  value={formatIdr(pilotMetrics.totalRevenueIdr)}
                />
                <MetricBox
                  label="Currently Held"
                  value={formatIdr(pilotMetrics.totalEscrowHeldIdr)}
                />
                <MetricBox
                  label="Total Disbursed"
                  value={formatIdr(pilotMetrics.totalPaidOutIdr)}
                />
                <MetricBox
                  label="Cancelled / Expired"
                  value={`${pilotMetrics.cancelledBookings} / ${pilotMetrics.expiredBookings}`}
                />
              </div>
            </Card>
          ) : null}
        </div>
      ) : null}
      </div>
    </section>
  );
}

function MetricBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-[#CBD6DE] bg-[#F8FAFC] p-3 sm:p-3.5">
      <p className="text-xs font-medium text-[#4A5960]">{label}</p>
      <p className="mt-1 break-words text-base font-bold text-[#263238] tabular-nums sm:text-lg">
        {value}
      </p>
    </div>
  );
}
