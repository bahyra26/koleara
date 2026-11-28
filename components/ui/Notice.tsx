import type { ReactNode } from "react";

type NoticeProps = {
  title?: string;
  children: ReactNode;
  tone?: "neutral" | "emphasis";
  role?: "status" | "alert";
  className?: string;
};

export function Notice({
  title,
  children,
  tone = "neutral",
  role,
  className = "",
}: NoticeProps) {
  const toneClass =
    tone === "emphasis"
      ? "border-[#D48A8A] bg-[#FDF3F3] text-[#7A2727]"
      : "border-[#8EB4CE] bg-[#F5F9FC] text-[#263238]";

  return (
    <div
      role={role}
      className={`rounded-xl border px-4 py-3 text-sm ${toneClass} ${className}`}
    >
      {title ? (
        <p
          className={`mb-1 font-semibold ${
            tone === "emphasis" ? "text-[#7A2727]" : "text-[#263238]"
          }`}
        >
          {title}
        </p>
      ) : null}
      <div className={tone === "emphasis" ? "text-[#7A2727]" : "text-[#4A5960]"}>
        {children}
      </div>
    </div>
  );
}

type EmptyStateProps = {
  title: string;
  description: string;
  action?: ReactNode;
};

export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <div className="rounded-2xl border border-dashed border-[#8EB4CE] bg-[#F8FAFC] px-6 py-10 text-center">
      <h2 className="text-base font-semibold text-[#263238]">{title}</h2>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-[#4A5960]">
        {description}
      </p>
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  );
}
