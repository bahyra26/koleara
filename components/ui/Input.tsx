import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";

type BaseFieldProps = {
  id: string;
  label: string;
  helperText?: string;
  error?: string;
};

function controlClasses(hasError: boolean, className: string): string {
  return `min-h-11 min-w-0 max-w-full w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-[#263238] placeholder:text-[#5C6B73] transition-colors duration-150 focus:border-[#285B7B] disabled:bg-[#F2F5F7] disabled:text-[#5C6B73] ${
    hasError
      ? "border-[#991B1B] ring-1 ring-[#991B1B]"
      : "border-[#7A8E9B]"
  } ${className}`.trim();
}

function Field({
  id,
  label,
  helperText,
  error,
  children,
}: BaseFieldProps & {
  children: (describedBy: string | undefined) => ReactNode;
}) {
  const describedBy = error
    ? `${id}-error`
    : helperText
      ? `${id}-helper`
      : undefined;

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-[#263238]">
        {label}
      </label>
      {children(describedBy)}
      {error ? (
        <p
          id={`${id}-error`}
          role="alert"
          className="text-xs font-medium text-[#991B1B]"
        >
          {error}
        </p>
      ) : helperText ? (
        <p id={`${id}-helper`} className="text-xs text-[#4A5960]">
          {helperText}
        </p>
      ) : null}
    </div>
  );
}

type InputProps = BaseFieldProps & InputHTMLAttributes<HTMLInputElement>;

export function Input({
  id,
  label,
  helperText,
  error,
  className = "",
  ...props
}: InputProps) {
  return (
    <Field id={id} label={label} helperText={helperText} error={error}>
      {(describedBy) => (
        <input
          id={id}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={describedBy}
          className={controlClasses(Boolean(error), className)}
          {...props}
        />
      )}
    </Field>
  );
}

type TextareaProps = BaseFieldProps &
  TextareaHTMLAttributes<HTMLTextAreaElement>;

export function Textarea({
  id,
  label,
  helperText,
  error,
  className = "",
  ...props
}: TextareaProps) {
  return (
    <Field id={id} label={label} helperText={helperText} error={error}>
      {(describedBy) => (
        <textarea
          id={id}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={describedBy}
          className={controlClasses(Boolean(error), className)}
          {...props}
        />
      )}
    </Field>
  );
}

type SelectProps = BaseFieldProps & SelectHTMLAttributes<HTMLSelectElement>;

export function Select({
  id,
  label,
  helperText,
  error,
  className = "",
  children,
  ...props
}: SelectProps) {
  return (
    <Field id={id} label={label} helperText={helperText} error={error}>
      {(describedBy) => (
        <select
          id={id}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={describedBy}
          className={controlClasses(Boolean(error), className)}
          {...props}
        >
          {children}
        </select>
      )}
    </Field>
  );
}
