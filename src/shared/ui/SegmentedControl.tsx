import React, { useRef } from "react";
import { BaseButton } from "./BaseButton";

export interface SegmentOption<T extends string = string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  disabled?: boolean;
  loading?: boolean;
}

export interface SegmentedControlProps<T extends string = string> {
  value: T;
  onChange: (value: T) => void;
  options: Array<SegmentOption<T>>;
  size?: "sm" | "md";
  fullWidth?: boolean;
  instant?: boolean;
  className?: string;
  disabled?: boolean;
  "aria-label"?: string;
}

export function SegmentedControl<T extends string = string>({
  value,
  onChange,
  options,
  size = "md",
  fullWidth = true,
  instant = true,
  className = "",
  disabled = false,
  "aria-label": ariaLabel,
}: SegmentedControlProps<T>) {
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const containerSizeClasses = {
    sm: "h-7 p-0.5 gap-1 rounded-ct-md text-xs",
    md: "h-8 p-0.5 gap-1 rounded-ct-md text-xs",
  }[size];

  const itemSizeClasses = {
    sm: "h-[22px] px-2.5 rounded-ct-sm gap-1.5",
    md: "h-[26px] px-3 rounded-ct-sm gap-1.5",
  }[size];

  const spinnerSizeClass = size === "sm" ? "w-3 h-3" : "w-3.5 h-3.5";

  const activeIdx = options.findIndex(
    (opt) => opt.value === value && !(disabled || opt.disabled)
  );
  const fallbackIdx =
    activeIdx >= 0
      ? activeIdx
      : options.findIndex((opt) => !(disabled || opt.disabled));

  const moveSelection = (currentIndex: number, delta: 1 | -1) => {
    if (disabled || options.length === 0) return;
    for (let step = 1; step <= options.length; step++) {
      const nextIdx = (currentIndex + delta * step + options.length) % options.length;
      const candidate = options[nextIdx];
      if (!candidate.disabled) {
        onChange(candidate.value);
        itemRefs.current[nextIdx]?.focus();
        return;
      }
    }
  };

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={`${fullWidth ? "flex w-full" : "inline-flex w-auto"} items-center bg-ct-subtle border border-ct-border box-border select-none ${containerSizeClasses} ${className}`}
    >
      {options.map((opt, idx) => {
        const isSelected = opt.value === value;
        const isDisabled = disabled || opt.disabled;
        const isTabStop = !isDisabled && idx === fallbackIdx;

        return (
          <BaseButton
            key={opt.value}
            ref={(el) => {
              itemRefs.current[idx] = el;
            }}
            role="radio"
            instant={instant}
            loading={opt.loading}
            lockMode={fullWidth ? "stretch" : "fixed"}
            lockKey={size}
            spinnerClassName={spinnerSizeClass}
            disabled={isDisabled}
            onClick={() => !isDisabled && onChange(opt.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                e.preventDefault();
                moveSelection(idx, 1);
              } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                e.preventDefault();
                moveSelection(idx, -1);
              }
            }}
            className={`${fullWidth ? "flex-1 min-w-0" : "whitespace-nowrap"} inline-flex items-center justify-center font-medium focus-visible:ring-2 focus-visible:ring-ct-ring disabled:opacity-40 ${itemSizeClasses} ${
              isSelected
                ? "bg-ct-accent text-ct-accent-on shadow-ct-sm"
                : "text-ct-fg-muted hover:text-ct-fg hover:bg-ct-hover"
            }`}
            tabIndex={isTabStop ? 0 : -1}
            aria-checked={isSelected}
          >
            {opt.icon && <span className="shrink-0 flex items-center">{opt.icon}</span>}
            <span className="truncate">{opt.label}</span>
          </BaseButton>
        );
      })}
    </div>
  );
}

SegmentedControl.displayName = "SegmentedControl";
