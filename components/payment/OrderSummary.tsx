import type { CheckoutViewData, PaymentStatus } from "@/lib/contracts";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { formatIdr, formatWibDateTime } from "@/lib/formatters";

type OrderSummaryProps = {
  data: CheckoutViewData;
};

function paymentStatusInfo(status: PaymentStatus): {
  label: string;
  variant: "default" | "solid" | "outline" | "muted";
} {
  switch (status) {
    case "paid":
      return { label: "Paid & Verified", variant: "solid" };
    case "pending_verification":
      return { label: "Awaiting Admin Review", variant: "outline" };
    case "rejected":
      return { label: "Receipt Rejected: Re-upload", variant: "outline" };
    case "refunded":
      return { label: "Refund Queued", variant: "muted" };
    default:
      return { label: "Awaiting Payment", variant: "default" };
  }
}

export function OrderSummary({ data }: OrderSummaryProps) {
  const { booking, payment, tutor, learner, course } = data;
  const badge = paymentStatusInfo(payment.status);

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E3EAEE] pb-3.5">
        <div>
          <h2 className="text-lg font-semibold text-[#263238]">
            {course.name}: {booking.topic}
          </h2>
          <p className="text-xs text-[#4A5960]">Session Booking Summary</p>
        </div>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>

      <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-xs text-[#4A5960]">Student</dt>
          <dd className="font-medium text-[#263238]">
            {learner.name}
            {learner.nrp ? ` (NRP ${learner.nrp})` : ""}
          </dd>
          <dd className="break-all text-xs text-[#4A5960]">{learner.email}</dd>
        </div>
        <div>
          <dt className="text-xs text-[#4A5960]">Tutor</dt>
          <dd className="font-medium text-[#263238]">
            {tutor.name} ({tutor.department} ITS)
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[#4A5960]">Course</dt>
          <dd className="font-medium text-[#263238]">
            {course.name} ({course.code})
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[#4A5960]">Package &amp; Duration</dt>
          <dd className="font-medium text-[#263238] tabular-nums">
            {booking.sessionCount ?? 1} session(s) x {booking.durationMinutes} min
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[#4A5960]">Session Schedule (WIB)</dt>
          <dd className="font-medium text-[#263238]">
            {formatWibDateTime(booking.startAt)}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-[#4A5960]">Booking ID</dt>
          <dd className="break-all font-mono text-xs text-[#4A5960]">
            {booking.id}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[#4A5960]">Meeting Mode</dt>
          <dd className="font-medium text-[#263238]">
            {booking.meetingMode === "offline_its"
              ? "In-Person (ITS Campus)"
              : "Online"}
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-[#E3EAEE] pt-3.5">
        <span className="text-sm font-medium text-[#4A5960]">
          Escrow Total (0% Pilot Fee)
        </span>
        <span className="text-2xl font-bold text-[#263238] tabular-nums">
          {formatIdr(payment.amount)}
        </span>
      </div>
    </Card>
  );
}
