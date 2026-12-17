import React, { forwardRef } from "react";
import { Loader2 } from "lucide-react";
import { useLockedAsyncButton } from "./useLockedAsyncButton";

export type IconButtonTone =
  | "default"
  | "neutral"
  | "sky"
  | "accent"
  | "rose"
  | "danger"
  | "emerald"
  | "success"
  | "amber"
  | "warning";

export type IconButtonSize = "xs" | "sm" | "md" | "lg";

export interface IconButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: React.ReactNode;
  tone?: IconButtonTone;
  size?: IconButtonSize;
  bordered?: boolean;
  active?: boolean;
  loading?: boolean;
}

type CanonicalTone = "neutral" | "accent" | "danger" | "success" | "warning";

function normalizeTone(tone: IconButtonTone): CanonicalTone {
  switch (tone) {
    case "sky":
    case "accent":
      return "accent";
    case "rose":
    case "danger":
      return "danger";
    case "emerald":
    case "success":
      return "success";
    case "amber":
    case "warning":
      return "warning";
    default:
      return "neutral";
  }
}

const SIZE_CLASSES: Record<IconButtonSize, { box: string; spinner: string }> = {
  xs: { box: "h-5 w-5 rounded-ct-xs", spinner: "w-2.5 h-2.5" },
  sm: { box: "h-6 w-6 rounded-ct-sm", spinner: "w-3 h-3" },
  md: { box: "h-7 w-7 rounded-ct-md", spinner: "w-3.5 h-3.5" },
  lg: { box: "h-8 w-8 rounded-ct-md", spinner: "w-4 h-4" },
};

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    {
      icon,
      children,
      tone = "default",
      size = "md",
      bordered = false,
      active = false,
      loading = false,
      type = "button",
      tabIndex = -1,
      className = "",
      style,
      disabled = false,
      title,
      "aria-label": ariaLabel,
      onClick,
      ...rest
    },
    forwardedRef
  ) => {
    const { ref, isBusy, isDisabled, lockedStyle, handleClick } =
      useLockedAsyncButton({
        disabled,
        loading,
        style,
        onClick,
        forwardedRef,
      });

    const canonicalTone = normalizeTone(tone);

    const toneClasses = active
      ? {
          neutral: "bg-ct-active text-ct-fg border-ct-border-strong",
          accent: "border-ct-accent-border bg-ct-accent-soft text-ct-accent-fg",
          danger: "border-ct-danger-border bg-ct-danger-soft text-ct-danger-fg",
          success: "border-ct-success-border bg-ct-success-soft text-ct-success-fg",
          warning: "border-ct-warning-border bg-ct-warning-soft text-ct-warning-fg",
        }[canonicalTone]
      : {
          neutral: bordered
            ? "hover:border-ct-border-strong hover:bg-ct-hover hover:text-ct-fg text-ct-fg-muted"
            : "text-ct-fg-muted hover:text-ct-fg hover:bg-ct-hover",
          accent: bordered
            ? "hover:border-ct-accent-border hover:bg-ct-accent-soft hover:text-ct-accent-fg text-ct-fg-muted"
            : "text-ct-fg-muted hover:text-ct-accent-fg hover:bg-ct-hover",
          danger: bordered
            ? "hover:border-ct-danger-border hover:bg-ct-danger-soft hover:text-ct-danger-fg text-ct-fg-muted"
            : "text-ct-fg-muted hover:text-ct-danger-fg hover:bg-ct-hover",
          success: bordered
            ? "hover:border-ct-success-border hover:bg-ct-success-soft hover:text-ct-success-fg text-ct-fg-muted"
            : "text-ct-fg-muted hover:text-ct-success-fg hover:bg-ct-hover",
          warning: bordered
            ? "hover:border-ct-warning-border hover:bg-ct-warning-soft hover:text-ct-warning-fg text-ct-fg-muted"
            : "text-ct-fg-muted hover:text-ct-warning-fg hover:bg-ct-hover",
        }[canonicalTone];

    const borderClasses = active
      ? ""
      : bordered
        ? "border-ct-border bg-ct-surface"
        : "border-transparent";

    const sizeSpec = SIZE_CLASSES[size];

    return (
      <button
        ref={ref}
        type={type}
        tabIndex={tabIndex}
        disabled={isDisabled}
        aria-busy={isBusy || undefined}
        data-tooltip={title || undefined}
        aria-label={ariaLabel || title}
        style={lockedStyle}
        onClick={handleClick}
        className={`relative inline-flex items-center justify-center shrink-0 overflow-hidden select-none transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-ct-ring cursor-pointer border box-border disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none ${borderClasses} ${toneClasses} ${sizeSpec.box} ${className}`}
        {...rest}
      >
        <span
          aria-hidden={isBusy || undefined}
          className={`inline-flex items-center justify-center ${
            isBusy ? "invisible" : ""
          }`}
        >
          {icon || children}
        </span>
        {isBusy && (
          <span
            data-button-spinner="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center"
          >
            <Loader2 className={`${sizeSpec.spinner} animate-spin shrink-0`} />
          </span>
        )}
      </button>
    );
  }
);

IconButton.displayName = "IconButton";
