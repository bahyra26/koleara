import type { HTMLAttributes } from "react";

type CardProps = HTMLAttributes<HTMLDivElement> & {
  padded?: boolean;
};

export function Card({
  padded = true,
  className = "",
  ...props
}: CardProps) {
  return (
    <div
      className={`min-w-0 max-w-full rounded-2xl border border-[#CBD6DE] bg-white ${padded ? "p-4 sm:p-6" : ""} ${className}`}
      {...props}
    />
  );
}
