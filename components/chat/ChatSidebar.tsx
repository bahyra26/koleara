"use client";

import Link from "next/link";
import type { ConversationSummary, User } from "@/lib/contracts";
import { Badge } from "@/components/ui/Badge";
import { formatWibShortDate, getInitials } from "@/lib/formatters";

type ChatSidebarProps = {
  conversations: ConversationSummary[];
  activeConversationId?: string;
  currentUser: User;
};

export function ChatSidebar({
  conversations,
  activeConversationId,
  currentUser,
}: ChatSidebarProps) {
  return (
    <aside
      aria-label="Conversations list"
      className="flex h-full flex-col overflow-hidden rounded-2xl border border-[#CBD6DE] bg-white"
    >
      <div className="space-y-1 border-b border-[#E3EAEE] p-4">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-base font-semibold text-[#263238] tabular-nums">
            Messages ({conversations.length})
          </h1>
          <Link
            href="/cari"
            className="inline-flex min-h-11 items-center px-2 text-xs font-semibold text-[#285B7B] underline underline-offset-4 hover:text-[#1E4761]"
          >
            Find Tutor
          </Link>
        </div>
        <p className="truncate text-xs text-[#4A5960]">
          Signed in as <strong>{currentUser.name}</strong>
        </p>
      </div>

      {conversations.length === 0 ? (
        <div className="p-6 text-center text-sm text-[#4A5960]">
          <p>No active conversations yet.</p>
          <Link
            href="/cari"
            className="mt-2 inline-flex min-h-11 items-center font-semibold text-[#285B7B] underline underline-offset-4"
          >
            Browse verified tutors to start chatting
          </Link>
        </div>
      ) : (
        <ul className="divide-y divide-[#E3EAEE] overflow-y-auto">
          {conversations.map((item) => {
            const isActive = item.conversation.id === activeConversationId;
            const roleLabel =
              item.peerRoleLabel === "Tutor" ? "Tutor" : "Student";
            const preview = item.lastMessage
              ? item.lastMessage.type === "offer"
                ? "[60-Minute Session Offer]"
                : item.lastMessage.content ?? ""
              : "No messages yet.";

            return (
              <li key={item.conversation.id}>
                <Link
                  href={`/chat/${item.conversation.id}`}
                  aria-current={isActive ? "page" : undefined}
                  className={`flex items-start gap-3 px-4 py-3.5 transition-colors ${
                    isActive
                      ? "bg-[#EAF2F7]"
                      : "bg-white hover:bg-[#F5F9FC]"
                  }`}
                >
                  <div
                    aria-hidden="true"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#8EB4CE] bg-[#F5F9FC] text-xs font-semibold text-[#285B7B]"
                  >
                    {getInitials(item.peerName)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-sm font-semibold text-[#263238]">
                        {item.peerName}
                      </p>
                      {item.unreadCount > 0 ? (
                        <Badge variant="solid" className="tabular-nums">
                          {item.unreadCount}
                        </Badge>
                      ) : null}
                    </div>
                    <p className="text-[11px] text-[#4A5960]">
                      {roleLabel} ·{" "}
                      {formatWibShortDate(item.conversation.lastMessageAt)}
                    </p>
                    <p className="mt-1 truncate text-xs text-[#4A5960]">
                      {preview}
                    </p>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
