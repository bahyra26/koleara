import Link from "next/link";
import type { CheckoutViewData } from "@/lib/contracts";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { formatIdr, formatWibDateTime } from "@/lib/formatters";

type SuccessModalProps = {
  open: boolean;
  data: CheckoutViewData;
  onClose: () => void;
};

export function SuccessModal({ open, data, onClose }: SuccessModalProps) {
  const { booking, payment, tutor, course } = data;

  return (
    <Modal
      open={open}
      title="Payment Verified"
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
          <Link
            href={`/sesi/${booking.id}`}
            onClick={onClose}
            className={buttonClasses({ size: "sm" })}
          >
            Open Session Room
          </Link>
        </>
      }
    >
      <div className="space-y-3.5">
        <div className="flex items-center gap-2">
          <Badge variant="solid">Paid &amp; Held in Escrow</Badge>
        </div>

        <p className="text-sm text-[#4A5960]">
          Your payment has been verified. The meeting link, campus location, and
          tutor WhatsApp contact are now unlocked in your Session Room.
        </p>

        <dl className="space-y-1.5 rounded-xl border border-[#CBD6DE] bg-[#F5F9FC] p-3.5 text-xs">
          <div className="flex justify-between gap-2">
            <dt className="text-[#4A5960]">Tutor</dt>
            <dd className="font-medium text-[#263238]">{tutor.name}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-[#4A5960]">Course</dt>
            <dd className="font-medium text-[#263238]">{course.name}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-[#4A5960]">Topic</dt>
            <dd className="font-medium text-[#263238]">{booking.topic}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-[#4A5960]">Schedule</dt>
            <dd className="font-medium text-[#263238]">
              {formatWibDateTime(booking.startAt)}
            </dd>
          </div>
          <div className="flex justify-between gap-2 border-t border-[#CBD6DE] pt-1.5">
            <dt className="font-medium text-[#4A5960]">Total</dt>
            <dd className="font-bold text-[#263238] tabular-nums">
              {formatIdr(payment.amount)}
            </dd>
          </div>
        </dl>
      </div>
    </Modal>
  );
}
