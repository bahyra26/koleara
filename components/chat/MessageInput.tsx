"use client";

import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/Button";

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
          placeholder={placeholder}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (error) setError(null);
          }}
          onKeyDown={handleKeyDown}
          className="flex-1 resize-none rounded-xl border border-[#7A8E9B] bg-white px-3.5 py-2.5 text-sm text-[#263238] placeholder:text-[#5C6B73] focus:border-[#285B7B]"
        />
        <Button type="submit" disabled={text.trim().length === 0 || sending}>
          {sending ? "Sending..." : "Send"}
        </Button>
      </div>
      <p className="mt-1.5 text-[11px] text-[#4A5960]">
        Press Enter to send, Shift+Enter for a new line.
      </p>
    </form>
  );
}
