import { forwardRef } from "react";
import { BaseButton, type BaseButtonProps } from "./BaseButton";

export interface BreadcrumbItemProps
  extends Omit<BaseButtonProps, "reserveContent" | "spinnerClassName"> {
  active?: boolean;
}

export const BreadcrumbItem = forwardRef<HTMLButtonElement, BreadcrumbItemProps>(
  (
    {
      active = false,
      instant = true,
      lockMode = "fixed",
      tabIndex = -1,
      className = "",
      children,
      ...rest
    },
    ref
  ) => (
    <BaseButton
      ref={ref}
      tabIndex={tabIndex}
      instant={instant}
      lockMode={lockMode}
      spinnerClassName="w-2.5 h-2.5"
      reserveContent={[
        <span key="bold" className="font-semibold truncate">
          {children}
        </span>,
      ]}
      className={`inline-flex h-5 items-center justify-center rounded-ct-xs px-1 whitespace-nowrap focus-visible:ring-1 focus-visible:ring-ct-ring disabled:opacity-40 ${
        active
          ? "font-semibold text-ct-fg hover:bg-ct-hover"
          : "text-ct-fg-secondary hover:bg-ct-hover hover:text-ct-fg"
      } ${className}`}
      {...rest}
    >
      <span className="truncate">{children}</span>
    </BaseButton>
  )
);

BreadcrumbItem.displayName = "BreadcrumbItem";
