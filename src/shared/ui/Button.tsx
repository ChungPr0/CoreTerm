import React, { forwardRef } from "react";
import { Loader2 } from "lucide-react";
import { useLockedAsyncButton } from "./useLockedAsyncButton";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "success"
  | "danger"
  | "outline"
  | "ghost";

export type ButtonSize = "xs" | "sm" | "md" | "lg" | "icon";

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  active?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const SIZE_CLASSES: Record<ButtonSize, { box: string; gap: string; spinner: string }> = {
  xs: {
    box: "h-6 px-2 text-[11px] rounded-ct-sm",
    gap: "gap-1",
    spinner: "w-3 h-3",
  },
  sm: {
    box: "h-7 px-2.5 text-xs rounded-ct-md",
    gap: "gap-1.5",
    spinner: "w-3.5 h-3.5",
  },
  md: {
    box: "h-8 px-3.5 text-xs rounded-ct-md",
    gap: "gap-1.5",
    spinner: "w-3.5 h-3.5",
  },
  lg: {
    box: "h-9 px-4 text-sm rounded-ct-md",
    gap: "gap-2",
    spinner: "w-4 h-4",
  },
  icon: {
    box: "h-7 w-7 p-0 rounded-ct-md",
    gap: "gap-0",
    spinner: "w-3.5 h-3.5",
  },
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      children,
      variant = "secondary",
      size = "md",
      loading = false,
      active = false,
      leftIcon,
      rightIcon,
      disabled = false,
      className = "",
      style,
      type = "button",
      title,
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

    const variantClasses = active
      ? "border-ct-accent-border bg-ct-accent-soft text-ct-accent-fg hover:bg-ct-accent-soft-hover active:bg-ct-accent-soft-hover font-medium shadow-ct-sm focus-visible:ring-2 focus-visible:ring-ct-ring"
      : {
          primary:
            "border-transparent bg-ct-accent hover:bg-ct-accent-hover active:bg-ct-accent-active text-ct-accent-on font-medium shadow-ct-sm focus-visible:ring-2 focus-visible:ring-ct-ring",
          secondary:
            "border-ct-border bg-ct-subtle hover:bg-ct-hover active:bg-ct-active text-ct-fg font-medium focus-visible:ring-2 focus-visible:ring-ct-ring-neutral",
          success:
            "border-transparent bg-ct-success hover:bg-ct-success-hover active:bg-ct-success-active text-ct-success-on font-medium shadow-ct-sm focus-visible:ring-2 focus-visible:ring-ct-ring",
          danger:
            "border-transparent bg-ct-danger hover:bg-ct-danger-hover active:bg-ct-danger-active text-ct-danger-on font-medium shadow-ct-sm focus-visible:ring-2 focus-visible:ring-ct-ring",
          outline:
            "border-ct-border hover:border-ct-border-strong bg-ct-surface hover:bg-ct-hover active:bg-ct-active text-ct-fg font-medium focus-visible:ring-2 focus-visible:ring-ct-ring-neutral",
          ghost:
            "border-transparent text-ct-fg-muted hover:text-ct-fg hover:bg-ct-hover active:bg-ct-active font-medium focus-visible:ring-2 focus-visible:ring-ct-ring-neutral",
        }[variant];

    const sizeSpec = SIZE_CLASSES[size];

    return (
      <button
        ref={ref}
        type={type}
        disabled={isDisabled}
        aria-busy={isBusy || undefined}
        data-tooltip={title || undefined}
        style={lockedStyle}
        onClick={handleClick}
        className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden select-none whitespace-nowrap transition-[background-color,border-color,color,box-shadow,opacity] duration-150 ease-out focus:outline-none cursor-pointer border box-border disabled:opacity-50 disabled:cursor-not-allowed disabled:pointer-events-none ${variantClasses} ${sizeSpec.box} ${className}`}
        {...rest}
      >
        <span
          aria-hidden={isBusy || undefined}
          className={`inline-flex items-center justify-center min-w-0 max-w-full ${sizeSpec.gap} ${
            isBusy ? "invisible" : ""
          }`}
        >
          {leftIcon && <span className="shrink-0 flex items-center">{leftIcon}</span>}
          {children != null && children !== false && (
            <span className="truncate">{children}</span>
          )}
          {rightIcon && <span className="shrink-0 flex items-center">{rightIcon}</span>}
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

Button.displayName = "Button";
