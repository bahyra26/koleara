import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "secondary" | "outline" | "ghost";
export type ButtonSize = "sm" | "md";

type StyleOptions = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
};

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & StyleOptions;

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-[#3979A5] text-white border border-[#3979A5] hover:bg-[#2E668D] active:bg-[#265779] disabled:bg-[#DCE5EC] disabled:border-[#DCE5EC] disabled:text-[#5C6B73]",
  secondary:
    "bg-[#EAF2F7] text-[#285B7B] border border-[#7A9BB3] hover:bg-[#DCEAF3] active:bg-[#CFE1EE] disabled:bg-[#F2F5F7] disabled:border-[#CBD6DE] disabled:text-[#5C6B73]",
  outline:
    "bg-white text-[#263238] border border-[#7A8E9B] hover:bg-[#F5F9FC] active:bg-[#EAF2F7] disabled:bg-[#F8FAFB] disabled:border-[#CBD6DE] disabled:text-[#5C6B73]",
  ghost:
    "bg-transparent text-[#3979A5] border border-transparent hover:bg-[#EAF2F7] active:bg-[#DCEAF3] disabled:text-[#5C6B73]",
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: "min-h-11 px-3.5 py-2 text-sm",
  md: "min-h-11 px-5 py-2.5 text-sm",
};

export function buttonClasses({
  variant = "primary",
  size = "md",
  fullWidth = false,
  className = "",
}: StyleOptions = {}): string {
  return `inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed ${variantClasses[variant]} ${sizeClasses[size]} ${fullWidth ? "w-full" : ""} ${className}`.trim();
}

export function Button({
  variant = "primary",
  size = "md",
  fullWidth = false,
  className = "",
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClasses({ variant, size, fullWidth, className })}
      {...props}
    />
  );
}
