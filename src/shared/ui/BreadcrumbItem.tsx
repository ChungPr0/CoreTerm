import React, { forwardRef } from "react";

export interface BreadcrumbItemProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
}

export const BreadcrumbItem = forwardRef<HTMLButtonElement, BreadcrumbItemProps>(
  (
    {
      active = false,
      type = "button",
      tabIndex = -1,
      className = "",
      children,
      ...rest
    },
    ref
  ) => (
    <button
      ref={ref}
      type={type}
      tabIndex={tabIndex}
      className={`inline-flex h-5 shrink-0 items-center rounded-ct-xs px-1 transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-ct-ring ${
        active
          ? "font-semibold text-ct-fg hover:bg-ct-hover"
          : "text-ct-fg-secondary hover:bg-ct-hover hover:text-ct-fg"
      } ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
);

BreadcrumbItem.displayName = "BreadcrumbItem";
