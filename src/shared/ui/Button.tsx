import React, { forwardRef } from "react";
import { BaseButton, type BaseButtonProps } from "./BaseButton";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "success"
  | "danger"
  | "outline"
  | "ghost";

export type ButtonSize = "2xs" | "xs" | "sm" | "md" | "lg" | "icon";

export interface ButtonProps
  extends Omit<BaseButtonProps, "reserveContent" | "spinnerClassName"> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  active?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  reserveLabels?: React.ReactNode[];
}

const SIZE_CLASSES: Record<ButtonSize, { box: string; gap: string; spinner: string }> = {
  "2xs": {
    box: "h-5 px-1.5 text-[10px] rounded-ct-xs",
    gap: "gap-1",
    spinner: "w-2.5 h-2.5",
  },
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
      instant = false,
      active = false,
      leftIcon,
      rightIcon,
      reserveLabels,
      lockKey,
      className = "",
      ...rest
    },
    forwardedRef
  ) => {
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
    const effectiveLockKey =
      lockKey !== undefined ? `${size}::${String(lockKey)}` : size;

    const renderInner = (labelNode: React.ReactNode) => (
      <>
        {leftIcon && <span className="shrink-0 flex items-center">{leftIcon}</span>}
        {labelNode != null && labelNode !== false && (
          <span className="truncate">{labelNode}</span>
        )}
        {rightIcon && <span className="shrink-0 flex items-center">{rightIcon}</span>}
      </>
    );

    const reserveContent = reserveLabels?.map((lbl, idx) => (
      <React.Fragment key={idx}>{renderInner(lbl)}</React.Fragment>
    ));

    return (
      <BaseButton
        ref={forwardedRef}
        loading={loading}
        instant={instant}
        lockKey={effectiveLockKey}
        spinnerClassName={sizeSpec.spinner}
        reserveContent={reserveContent}
        className={`inline-flex items-center justify-center whitespace-nowrap border disabled:opacity-50 ${variantClasses} ${sizeSpec.box} ${sizeSpec.gap} ${className}`}
        {...rest}
      >
        {renderInner(children)}
      </BaseButton>
    );
  }
);

Button.displayName = "Button";
