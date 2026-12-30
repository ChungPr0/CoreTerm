import { forwardRef } from "react";
import { BaseButton, type BaseButtonProps } from "./BaseButton";

export type MenuItemTone = "default" | "accent" | "danger" | "warning";

export interface MenuItemButtonProps
  extends Omit<BaseButtonProps, "reserveContent" | "spinnerClassName"> {
  active?: boolean;
  tone?: MenuItemTone;
  compact?: boolean;
}

export const MenuItemButton = forwardRef<HTMLButtonElement, MenuItemButtonProps>(
  (
    {
      active = false,
      tone = "default",
      compact = false,
      disabled = false,
      loading = false,
      instant = true,
      lockMode = "stretch",
      lockKey,
      tabIndex = -1,
      className = "",
      children,
      ...rest
    },
    ref
  ) => {
    const boxClass = compact ? "h-7 px-2 rounded-ct-sm" : "h-8 px-2.5 rounded-ct-md";
    const spinnerClass = compact ? "w-3 h-3" : "w-3.5 h-3.5";
    const sizeKey = compact ? "compact" : "default";
    const effectiveLockKey =
      lockKey !== undefined ? `${sizeKey}::${String(lockKey)}` : sizeKey;

    const toneClass = disabled
      ? "text-ct-fg-disabled"
      : tone === "danger"
        ? "text-ct-danger-fg hover:bg-ct-danger-soft"
        : tone === "warning"
          ? "text-ct-warning-fg hover:bg-ct-warning-soft"
          : active || tone === "accent"
            ? "bg-ct-accent-soft text-ct-accent-fg font-medium"
            : "text-ct-fg-secondary hover:bg-ct-hover hover:text-ct-fg";

    return (
      <BaseButton
        ref={ref}
        tabIndex={tabIndex}
        disabled={disabled}
        loading={loading}
        instant={instant}
        lockMode={lockMode}
        lockKey={effectiveLockKey}
        spinnerClassName={spinnerClass}
        contentClassName="w-full justify-between"
        className={`w-full flex items-center justify-between gap-2 text-left text-xs whitespace-nowrap focus-visible:ring-2 focus-visible:ring-ct-ring disabled:opacity-50 ${boxClass} ${toneClass} ${className}`}
        {...rest}
      >
        {children}
      </BaseButton>
    );
  }
);

MenuItemButton.displayName = "MenuItemButton";
