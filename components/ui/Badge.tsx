import type { HTMLAttributes } from "react";

type BadgeVariant = "default" | "solid" | "outline" | "muted";

type BadgeProps = HTMLAttributes<HTMLSpanElement> & {
  variant?: BadgeVariant;
};

const variantClasses: Record<BadgeVariant, string> = {
  default: "bg-[#EAF2F7] text-[#285B7B] border border-[#8EB4CE]",
  solid: "bg-[#3979A5] text-white border border-[#3979A5]",
  outline: "bg-white text-[#3979A5] border border-[#8EB4CE]",
  muted: "bg-[#F2F5F7] text-[#6C777C] border border-[#CBD6DE]",
};

export function Badge({
  variant = "default",
  className = "",
  ...props
}: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${variantClasses[variant]} ${className}`}
      {...props}
    />
  );
}
