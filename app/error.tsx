"use client";

import Link from "next/link";
import { Button, buttonClasses } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/Notice";

export default function GlobalErrorBoundary({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto max-w-lg py-10">
      <EmptyState
        title="Temporary Connection Issue"
        description="This page could not load due to a network interruption or expired session. Try reloading or return to the home page."
        action={
          <div className="flex flex-wrap gap-2.5">
            <Button onClick={() => reset()}>Reload Page</Button>
            <Link href="/" className={buttonClasses({ variant: "outline" })}>
              Back to Home
            </Link>
          </div>
        }
      />
    </div>
  );
}
