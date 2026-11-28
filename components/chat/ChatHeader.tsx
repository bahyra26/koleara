"use client";

import Link from "next/link";
import type { Tutor, User } from "@/lib/contracts";
import { Badge } from "@/components/ui/Badge";

type ChatHeaderProps = {
  learner: User;
  tutor: Tutor;
  isLearner: boolean;
};

export function ChatHeader({ learner, tutor, isLearner }: ChatHeaderProps) {
  const peerName = isLearner ? tutor.name : learner.name;
  const peerRole = isLearner ? "ITS Tutor" : "ITS Student";

  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#E3EAEE] bg-white px-4 py-3.5">
      <div className="flex items-center gap-3">
        <Link
          href="/chat"
          className="inline-flex min-h-11 items-center rounded-xl border border-[#7A8E9B] px-3 text-xs font-semibold text-[#263238] hover:bg-[#F5F9FC] md:hidden"
        >
          Threads
        </Link>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-[#263238]">
              {peerName}
            </h2>
            <Badge variant="muted">{peerRole}</Badge>
          </div>
          <p className="text-xs text-[#4A5960]">
            {tutor.department} ITS · Real-time chat
          </p>
        </div>
      </div>

      <Link
        href={`/tutor/${tutor.id}`}
        className="inline-flex min-h-11 items-center px-2 text-xs font-semibold text-[#285B7B] underline underline-offset-4 hover:text-[#1E4761]"
      >
        View Tutor Profile
      </Link>
    </div>
  );
}
