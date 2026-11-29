"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Notice } from "@/components/ui/Notice";
import { useAuth } from "@/features/auth/useAuth";
import {
  MAX_NAME_LENGTH,
  sanitizeReturnPath,
  validateItsEmail,
} from "@/lib/validators";

type AuthFormProps = {
  mode: "login" | "signup";
};

export function AuthForm({ mode }: AuthFormProps) {
  const searchParams = useSearchParams();
  return (
    <AuthFormContent
      key={`${mode}:${searchParams.toString()}`}
      mode={mode}
      rawNext={searchParams.get("next")}
      initialEmail={searchParams.get("email") ?? ""}
    />
  );
}

function AuthFormContent({
  mode,
  rawNext,
  initialEmail,
}: {
  mode: "login" | "signup";
  rawNext: string | null;
  initialEmail: string;
}) {
  const router = useRouter();
  const { user, requestEmailOtp, verifyEmailOtp, logout } = useAuth();

  const returnPath = sanitizeReturnPath(rawNext, "/cari");

  const [name, setName] = useState("");
  const [email, setEmail] = useState(initialEmail);
  const [emailTouched, setEmailTouched] = useState(Boolean(initialEmail));
  const [step, setStep] = useState<"credentials" | "otp">("credentials");
  const [normalizedEmail, setNormalizedEmail] = useState("");
  const [deliveryMode, setDeliveryMode] = useState<"resend" | "demo">("resend");
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [otp, setOtp] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const emailValidation = validateItsEmail(email);
  const trimmedNameLen = name.trim().length;
  const nameValid =
    mode === "login" ||
    (trimmedNameLen >= 2 && trimmedNameLen <= MAX_NAME_LENGTH);
  const canRequestOtp = emailValidation.valid && nameValid && !submitting;

  const queryWithNext = rawNext
    ? `?next=${encodeURIComponent(returnPath)}`
    : "";

  const signupWithEmailHref = `/signup?email=${encodeURIComponent(
    emailValidation.normalized || email.trim()
  )}${rawNext ? `&next=${encodeURIComponent(returnPath)}` : ""}`;

  const handleRequestOtp = async (event: FormEvent) => {
    event.preventDefault();
    setEmailTouched(true);
    setFormError(null);
    setErrorCode(null);
    setSubmitting(true);

    const result = await requestEmailOtp({
      email,
      mode,
      name: mode === "signup" ? name : undefined,
    });
    setSubmitting(false);

    if (!result.ok) {
      setFormError(result.error);
      setErrorCode(result.code ?? null);
      return;
    }

    setNormalizedEmail(result.data.email);
    setDeliveryMode(result.data.delivery);
    setDevOtpHint(result.data.demoOtp ?? null);
    setOtp("");
    setStep("otp");
  };

  const handleVerifyOtp = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    setErrorCode(null);
    setSubmitting(true);

    const result = await verifyEmailOtp({
      email: normalizedEmail,
      otp,
      mode,
      name: mode === "signup" ? name : undefined,
    });
    setSubmitting(false);

    if (!result.ok) {
      setFormError(result.error);
      setErrorCode(result.code ?? null);
      return;
    }

    const signedUser = result.data.user;
    const isAdminUser =
      Boolean(signedUser.isAdmin) || signedUser.role === "admin";
    if (isAdminUser) {
      router.push("/admin");
      return;
    }

    if (!signedUser.onboardedAt) {
      router.push(`/onboarding?next=${encodeURIComponent(returnPath)}`);
      return;
    }

    router.push(returnPath);
  };

  if (user) {
    const isAdminUser = Boolean(user.isAdmin) || user.role === "admin";
    const continueHref = isAdminUser ? "/admin" : returnPath;
    return (
      <div className="mx-auto max-w-md space-y-4 py-6">
        <Card className="space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <h1 className="text-xl font-semibold text-[#263238]">
                Signed in as {user.name}
              </h1>
              <Badge variant="default">Active Session</Badge>
            </div>
            <p className="text-sm text-[#4A5960]">
              {user.email} (
              {user.role === "admin"
                ? "Admin"
                : user.role === "tutor"
                  ? "ITS Tutor"
                  : "ITS Student"}
              )
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Button onClick={() => router.push(continueHref)}>
              {isAdminUser ? "Open Admin Console" : "Continue to App"}
            </Button>
            <Button
              variant="outline"
              onClick={async () => {
                await logout();
              }}
            >
              Sign Out
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md space-y-4 py-6">
      <Card className="space-y-5">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold text-[#263238]">
            {mode === "login"
              ? "Sign in to KOLEARA"
              : "Create ITS Student Account"}
          </h1>
          <p className="text-sm text-[#4A5960]">
            {mode === "login"
              ? "Enter your ITS student email to receive a 6-digit verification code."
              : "Verify with your official 10-digit NRP @student.its.ac.id address."}
          </p>
        </div>

        {step === "credentials" ? (
          <form onSubmit={handleRequestOtp} className="space-y-4" noValidate>
            {mode === "signup" ? (
              <Input
                id={`auth-${mode}-name`}
                label="Full Name"
                type="text"
                autoComplete="name"
                placeholder="e.g. Bima Pratama"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setFormError(null);
                }}
                error={
                  name.length > 0 && !nameValid
                    ? `Full name must be between 2 and ${MAX_NAME_LENGTH} characters.`
                    : undefined
                }
                required
              />
            ) : null}

            <Input
              id={`auth-${mode}-email`}
              label="ITS Student Email"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="5025261001@student.its.ac.id"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setEmailTouched(true);
                setFormError(null);
                setErrorCode(null);
              }}
              onBlur={() => setEmailTouched(true)}
              helperText="Required format: 10-digit NRP + @student.its.ac.id."
              error={
                emailTouched && !emailValidation.valid
                  ? emailValidation.error
                  : undefined
              }
              required
            />

            {formError ? (
              <Notice tone="emphasis" role="alert">
                <p>{formError}</p>
                {errorCode === "USER_NOT_FOUND" ? (
                  <p className="mt-2">
                    <Link
                      href={signupWithEmailHref}
                      className="font-semibold underline underline-offset-4"
                    >
                      Sign up with this email
                    </Link>
                  </p>
                ) : null}
                {errorCode === "EMAIL_EXISTS" ? (
                  <p className="mt-2">
                    <Link
                      href={`/login?email=${encodeURIComponent(
                        emailValidation.normalized
                      )}${rawNext ? `&next=${encodeURIComponent(returnPath)}` : ""}`}
                      className="font-semibold underline underline-offset-4"
                    >
                      Go to Sign In
                    </Link>
                  </p>
                ) : null}
              </Notice>
            ) : null}

            <Button type="submit" fullWidth disabled={!canRequestOtp}>
              {submitting ? "Sending OTP Code..." : "Send OTP Code"}
            </Button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-4" noValidate>
            {deliveryMode === "resend" ? (
              <Notice title="OTP Code Sent to ITS Email">
                <p>
                  We sent a 6-digit code to{" "}
                  <strong className="break-all">{normalizedEmail}</strong>.
                  Check your <strong>Inbox</strong> or <strong>Junk</strong>{" "}
                  folder in ITS Outlook (valid for 10 minutes).
                </p>
              </Notice>
            ) : (
              <Notice title="Verification OTP (Development Mode)" tone="emphasis">
                <p>
                  Development OTP fallback is enabled for{" "}
                  <strong className="break-all">{normalizedEmail}</strong>:
                </p>
                {devOtpHint ? (
                  <p className="mt-2 font-mono text-lg font-bold tracking-widest text-[#263238]">
                    {devOtpHint}
                  </p>
                ) : null}
              </Notice>
            )}

            <Input
              id={`auth-${mode}-otp`}
              label="Enter 6-Digit OTP Code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="6-digit code"
              value={otp}
              onChange={(e) => {
                setOtp(e.target.value.replace(/[^\d]/g, ""));
                setFormError(null);
              }}
              required
            />

            {formError ? (
              <Notice tone="emphasis" role="alert">
                {formError}
              </Notice>
            ) : null}

            <div className="flex flex-col gap-2">
              <Button
                type="submit"
                fullWidth
                disabled={otp.trim().length !== 6 || submitting}
              >
                {submitting ? "Verifying..." : "Verify & Sign In"}
              </Button>
              <Button
                type="button"
                variant="outline"
                fullWidth
                onClick={() => {
                  setStep("credentials");
                  setOtp("");
                  setFormError(null);
                }}
              >
                Change Email
              </Button>
            </div>
          </form>
        )}

        <div className="border-t border-neutral-200 pt-4 text-sm text-[#5B686D]">
          {mode === "login" ? (
            <p>
              New to KOLEARA?{" "}
              <Link
                href={`/signup${queryWithNext}`}
                className="font-semibold text-[#3979A5] underline underline-offset-4"
              >
                Sign Up
              </Link>
            </p>
          ) : (
            <p>
              Already have an account?{" "}
              <Link
                href={`/login${queryWithNext}`}
                className="font-semibold text-[#3979A5] underline underline-offset-4"
              >
                Sign In
              </Link>
            </p>
          )}
        </div>
      </Card>
    </div>
  );
}
