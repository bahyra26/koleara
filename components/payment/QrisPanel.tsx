"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { Notice } from "@/components/ui/Notice";
import type { PaymentConfig } from "@/lib/contracts";
import { formatIdr } from "@/lib/formatters";

type QrisPanelProps = {
  amount: number;
  config?: PaymentConfig | null;
};

export function QrisPanel({ amount, config }: QrisPanelProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const merchantName = config?.merchantName || "KOLEARA ITS";
  const qrisUrl = config?.qrisImageUrl || "/qris-koleara.svg";
  const instructions =
    config?.instructions ||
    "Scan the KOLEARA QRIS code below with your mobile banking or e-wallet app, enter the exact session amount, then upload your transfer receipt.";

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-[#263238]">
          QRIS Checkout: {merchantName}
        </h2>
        <Badge variant="solid">KOLEARA Escrow QRIS</Badge>
      </div>

      <div className="flex flex-col items-center gap-3.5 rounded-2xl border border-[#CBD6DE] bg-[#F5F9FC] p-5 text-center">
        {!imgFailed ? (
          <div className="overflow-hidden rounded-2xl border border-[#7A9BB3] bg-white p-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={qrisUrl}
              alt={`QRIS code for ${merchantName}`}
              width={288}
              height={288}
              onError={() => setImgFailed(true)}
              className="h-64 w-64 object-contain sm:h-72 sm:w-72"
            />
          </div>
        ) : (
          <div className="flex h-60 w-60 flex-col items-center justify-center rounded-2xl border border-dashed border-[#7A9BB3] bg-white p-4 text-center">
            <p className="text-sm font-semibold text-[#285B7B]">
              QRIS Image Unavailable
            </p>
            <p className="mt-1.5 text-xs text-[#4A5960]">
              Admins can upload the official QRIS image in <strong>/admin</strong>{" "}
              or place <code>public/qris-koleara.svg</code>.
            </p>
          </div>
        )}

        <div className="space-y-1">
          <p className="text-xs font-medium text-[#4A5960]">
            Exact Transfer Amount
          </p>
          <p className="text-2xl font-bold text-[#263238] tabular-nums">
            {formatIdr(amount)}
          </p>
          {config?.accountInfo ? (
            <p className="text-xs text-[#4A5960]">{config.accountInfo}</p>
          ) : null}
        </div>
      </div>

      <Notice title="Escrow Protection">
        {instructions} Funds remain <strong>held in KOLEARA escrow</strong> and
        are released to the tutor only after session completion is confirmed.
      </Notice>
    </Card>
  );
}
