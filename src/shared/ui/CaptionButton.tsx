import React, { forwardRef } from "react";

export interface CaptionButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: "default" | "close";
}

export const CaptionButton = forwardRef<HTMLButtonElement, CaptionButtonProps>(
  (
    {
      tone = "default",
      type = "button",
      tabIndex = -1,
      className = "",
      children,
      ...rest
    },
    ref
  ) => {
    const toneClasses =
      tone === "close"
        ? "text-ct-fg-muted hover:bg-ct-danger hover:text-ct-danger-on"
        : "text-ct-fg-muted hover:bg-ct-hover hover:text-ct-fg";

    return (
      <button
        ref={ref}
        type={type}
        tabIndex={tabIndex}
        className={`h-full w-11 flex items-center justify-center transition-colors select-none focus:outline-none ${toneClasses} ${className}`}
        {...rest}
      >
        {children}
      </button>
    );
  }
);

CaptionButton.displayName = "CaptionButton";
