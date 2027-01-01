import React, { forwardRef } from "react";
import { BaseButton, type BaseButtonProps } from "./BaseButton";

export type IconButtonTone =
  | "default"
  | "neutral"
  | "accent"
  | "danger"
  | "success"
  | "warning";

export type IconButtonSize = "xs" | "sm" | "md" | "lg" | "xl";

export interface IconButtonProps
  extends Omit<BaseButtonProps, "reserveContent" | "spinnerClassName"> {
  icon?: React.ReactNode;
  tone?: IconButtonTone;
  size?: IconButtonSize;
  bordered?: boolean;
  active?: boolean;
}

type CanonicalTone = "neutral" | "accent" | "danger" | "success" | "warning";

function normalizeTone(tone: IconButtonTone): CanonicalTone {
  return tone === "default" ? "neutral" : tone;
}

const SIZE_CLASSES: Record<IconButtonSize, { box: string; spinner: string }> = {
  xs: { box: "h-5 w-5 rounded-ct-xs", spinner: "w-2.5 h-2.5" },
  sm: { box: "h-6 w-6 rounded-ct-sm", spinner: "w-3 h-3" },
  md: { box: "h-7 w-7 rounded-ct-md", spinner: "w-3.5 h-3.5" },
  lg: { box: "h-8 w-8 rounded-ct-md", spinner: "w-4 h-4" },
  xl: { box: "h-9 w-9 rounded-ct-md", spinner: "w-4 h-4" },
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
      instant = false,
      lockMode = "fixed",
      lockKey,
      tabIndex = -1,
      className = "",
      title,
      "aria-label": ariaLabel,
      ...rest
    },
    forwardedRef
  ) => {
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
            : "text-ct-fg-muted hover:text-ct-accent-fg hover:bg-ct-accent-soft",
          danger: bordered
            ? "hover:border-ct-danger-border hover:bg-ct-danger-soft hover:text-ct-danger-fg text-ct-fg-muted"
            : "text-ct-fg-muted hover:text-ct-danger-fg hover:bg-ct-danger-soft",
          success: bordered
            ? "hover:border-ct-success-border hover:bg-ct-success-soft hover:text-ct-success-fg text-ct-fg-muted"
            : "text-ct-fg-muted hover:text-ct-success-fg hover:bg-ct-success-soft",
          warning: bordered
            ? "hover:border-ct-warning-border hover:bg-ct-warning-soft hover:text-ct-warning-fg text-ct-fg-muted"
            : "text-ct-fg-muted hover:text-ct-warning-fg hover:bg-ct-warning-soft",
        }[canonicalTone];

    const borderClasses = active
      ? ""
      : bordered
        ? "border-ct-border bg-ct-surface"
        : "border-transparent";

    const sizeSpec = SIZE_CLASSES[size];
    const effectiveLockKey =
      lockKey !== undefined ? `${size}::${String(lockKey)}` : size;

    return (
      <BaseButton
        ref={forwardedRef}
        tabIndex={tabIndex}
        loading={loading}
        instant={instant}
        lockMode={lockMode}
        lockKey={effectiveLockKey}
        title={title}
        aria-label={ariaLabel || title}
        spinnerClassName={sizeSpec.spinner}
        className={`inline-flex items-center justify-center focus-visible:ring-2 focus-visible:ring-ct-ring border disabled:opacity-40 ${borderClasses} ${toneClasses} ${sizeSpec.box} ${className}`}
        {...rest}
      >
        {icon || children}
      </BaseButton>
    );
  }
);

IconButton.displayName = "IconButton";
