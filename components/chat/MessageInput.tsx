"use client";

import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/Button";
import { MAX_MESSAGE_LENGTH } from "@/lib/validators";

type MessageInputProps = {
  placeholder: string;
  onSend: (text: string) => Promise<{ ok: boolean; error?: string }>;
};

export function MessageInput({ placeholder, onSend }: MessageInputProps) {
  const inputId = useId();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submitMessage = async () => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setSending(true);
    const res = await onSend(trimmed);
    setSending(false);
    if (!res.ok) {
      setError(res.error ?? "Failed to send message.");
      return;
    }
    setText("");
    setError(null);
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    submitMessage();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submitMessage();
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="border-t border-[#E3EAEE] bg-white p-3.5"
    >
      {error ? (
        <p role="alert" className="mb-2 text-xs font-medium text-[#991B1B]">
          {error}
        </p>
      ) : null}
      <div className="flex items-end gap-2.5">
        <label htmlFor={inputId} className="sr-only">
          Message text
        </label>
        <textarea
          id={inputId}
          rows={2}
          maxLength={MAX_MESSAGE_LENGTH}
          placeholder={placeholder}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (error) setError(null);
          }}
          onKeyDown={handleKeyDown}
          className="flex-1 resize-none rounded-xl border border-[#7A8E9B] bg-white px-3.5 py-2.5 text-sm text-[#263238] placeholder:text-[#5C6B73] focus:border-[#285B7B]"
        />
        <Button
          type="submit"
          disabled={text.trim().length === 0 || sending}
          className="group gap-2"
        >
          <span>{sending ? "Sending..." : "Send"}</span>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="shrink-0 transition-transform duration-150 group-hover:translate-x-0.5"
          >
            <path d="M3.714 3.048a.498.498 0 0 0-.683.627l2.843 7.627a2 2 0 0 1 0 1.396l-2.842 7.627a.498.498 0 0 0 .682.627l18-8.5a.5.5 0 0 0 0-.904z" />
            <path d="M6 12h16" />
          </svg>
        </Button>
      </div>
      <p className="mt-1.5 text-[11px] text-[#4A5960]">
        Press Enter to send, Shift+Enter for a new line.
      </p>
    </form>
  );
}
