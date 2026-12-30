import React, { forwardRef } from "react";
import { Loader2 } from "lucide-react";
import {
  useLockedAsyncButton,
  type ButtonLockMode,
} from "./useLockedAsyncButton";

export interface BaseButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  loading?: boolean;
  instant?: boolean;
  lockMode?: ButtonLockMode;
  lockKey?: string | number;
  spinnerClassName?: string;
  contentClassName?: string;
  reserveContent?: React.ReactNode[];
  "data-tooltip"?: string;
}

export const BaseButton = forwardRef<HTMLButtonElement, BaseButtonProps>(
  (
    {
      children,
      loading = false,
      instant = false,
      lockMode = "auto",
      lockKey,
      spinnerClassName = "w-3.5 h-3.5",
      contentClassName = "justify-center",
      reserveContent,
      disabled = false,
      className = "",
      style,
      type = "button",
      title,
      "data-tooltip": dataTooltip,
      onClick,
      ...rest
    },
    forwardedRef
  ) => {
    const {
      ref,
      isBusy,
      isDisabled,
      resolvedLockMode,
      lockedStyle,
      handleClick,
    } = useLockedAsyncButton({
      disabled,
      loading,
      instant,
      lockMode,
      lockKey,
      className,
      style,
      onClick,
      forwardedRef,
    });

    const shrinkClass = resolvedLockMode === "fixed" ? "shrink-0" : "";
    const hasReserves = Boolean(reserveContent && reserveContent.length > 0);

    return (
      <button
        ref={ref}
        type={type}
        disabled={isDisabled}
        aria-busy={isBusy || undefined}
        data-tooltip={dataTooltip ?? (title || undefined)}
        style={lockedStyle}
        onClick={handleClick}
        className={`relative overflow-hidden select-none box-border transition-[background-color,border-color,color,box-shadow,opacity] duration-150 ease-out focus:outline-none cursor-pointer disabled:cursor-not-allowed disabled:pointer-events-none ${shrinkClass} ${className}`}
        {...rest}
      >
        {hasReserves ? (
          <span className="inline-grid items-center justify-items-center min-w-0 max-w-full [gap:inherit]">
            <span
              aria-hidden={isBusy || undefined}
              className={`[grid-area:1/1] inline-flex items-center min-w-0 max-w-full [gap:inherit] [justify-content:inherit] ${contentClassName} ${
                isBusy ? "invisible" : ""
              }`}
            >
              {children}
            </span>
            {reserveContent!.map((ghost, idx) => (
              <span
                key={idx}
                aria-hidden="true"
                className={`[grid-area:1/1] invisible pointer-events-none select-none inline-flex items-center min-w-0 max-w-full [gap:inherit] [justify-content:inherit] ${contentClassName}`}
              >
                {ghost}
              </span>
            ))}
          </span>
        ) : (
          <span
            aria-hidden={isBusy || undefined}
            className={`inline-flex items-center min-w-0 max-w-full [gap:inherit] [justify-content:inherit] ${contentClassName} ${
              isBusy ? "invisible" : ""
            }`}
          >
            {children}
          </span>
        )}

        {isBusy && (
          <span
            data-button-spinner="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center"
          >
            <Loader2 className={`${spinnerClassName} animate-spin shrink-0`} />
          </span>
        )}
      </button>
    );
  }
);

BaseButton.displayName = "BaseButton";
