import React, { forwardRef } from "react";

export type MenuItemTone = "default" | "accent" | "danger" | "warning";

export interface MenuItemButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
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
      type = "button",
      tabIndex = -1,
      className = "",
      children,
      ...rest
    },
    ref
  ) => {
    const padClass = compact ? "px-2 py-1 rounded-ct-sm" : "px-2.5 py-1.5 rounded-ct-md";

    const toneClass = disabled
      ? "text-ct-fg-disabled cursor-not-allowed opacity-50"
      : tone === "danger"
        ? "text-ct-danger-fg hover:bg-ct-danger-soft cursor-pointer"
        : tone === "warning"
          ? "text-ct-warning-fg hover:bg-ct-warning-soft cursor-pointer"
          : active || tone === "accent"
            ? "bg-ct-accent-soft text-ct-accent-fg font-medium cursor-pointer"
            : "text-ct-fg-secondary hover:bg-ct-hover hover:text-ct-fg cursor-pointer";

    return (
      <button
        ref={ref}
        type={type}
        tabIndex={tabIndex}
        disabled={disabled}
        className={`w-full flex items-center justify-between gap-2 text-left text-xs select-none transition-[background-color,color,opacity] duration-150 ease-out focus:outline-none focus-visible:ring-2 focus-visible:ring-ct-ring ${padClass} ${toneClass} ${className}`}
        {...rest}
      >
        {children}
      </button>
    );
  }
);

MenuItemButton.displayName = "MenuItemButton";
