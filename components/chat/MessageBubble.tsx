import type { Message } from "@/lib/contracts";
import { formatWibTime } from "@/lib/formatters";

type MessageBubbleProps = {
  message: Message;
  senderName: string;
  isMine: boolean;
};

export function MessageBubble({
  message,
  senderName,
  isMine,
}: MessageBubbleProps) {
  return (
    <div className={`flex flex-col ${isMine ? "items-end" : "items-start"}`}>
      <span className="mb-1 text-[11px] font-medium text-[#4A5960]">
        {senderName}
      </span>
      <div
        className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap break-words sm:max-w-[75%] ${
          isMine
            ? "bg-[#285B7B] text-white"
            : "border border-[#CBD6DE] bg-white text-[#263238]"
        }`}
      >
        <p>{message.content}</p>
        <p
          className={`mt-1 text-right text-[11px] tabular-nums ${
            isMine ? "text-[#DCEAF3]" : "text-[#5C6B73]"
          }`}
        >
          {formatWibTime(message.createdAt)}
          {isMine ? (message.readAt ? " · Read" : " · Sent") : ""}
        </p>
      </div>
    </div>
  );
}
