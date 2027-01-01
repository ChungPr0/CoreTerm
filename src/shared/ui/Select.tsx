import React, { forwardRef, useMemo, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { UI_Z_INDEX } from "@/shared/defaults";
import { MenuItemButton } from "./MenuItemButton";
import { PopoverMenu } from "./PopoverMenu";

export interface SelectOption {
  value: string | number;
  label: React.ReactNode;
  disabled?: boolean;
}

export interface SelectProps {
  label?: React.ReactNode;
  labelExtra?: React.ReactNode;
  error?: React.ReactNode;
  helperText?: React.ReactNode;
  selectSize?: "sm" | "md";
  variant?: "default" | "surface";
  options?: SelectOption[];
  children?: React.ReactNode;
  value?: string | number;
  defaultValue?: string | number;
  placeholder?: string;
  disabled?: boolean;
  name?: string;
  id?: string;
  "aria-label"?: string;
  className?: string;
  containerClassName?: string;
  selectClassName?: string;
  onChange?: (e: React.ChangeEvent<HTMLSelectElement>) => void;
  onValueChange?: (value: string | number) => void;
}

export const Select = forwardRef<HTMLButtonElement, SelectProps>(
  (
    {
      label,
      labelExtra,
      error,
      helperText,
      selectSize = "md",
      variant = "default",
      options,
      children,
      value,
      placeholder,
      disabled = false,
      name,
      id,
      "aria-label": ariaLabel,
      className = "",
      containerClassName = "",
      selectClassName = "",
      onChange,
      onValueChange,
    },
    ref
  ) => {
    const [isOpen, setIsOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const optionElsRef = useRef<Array<HTMLButtonElement | null>>([]);

    const parsedOptions: SelectOption[] = useMemo(() => {
      if (options && options.length > 0) return options;
      const list: SelectOption[] = [];
      React.Children.forEach(children, (child) => {
        if (React.isValidElement(child)) {
          const childProps = child.props as {
            value?: string | number;
            children?: React.ReactNode;
            disabled?: boolean;
          };
          list.push({
            value: childProps.value ?? "",
            label: childProps.children ?? String(childProps.value ?? ""),
            disabled: Boolean(childProps.disabled),
          });
        }
      });
      return list;
    }, [options, children]);

    const selectedOption = useMemo(() => {
      if (value !== undefined) {
        return parsedOptions.find((opt) => String(opt.value) === String(value));
      }
      return parsedOptions[0];
    }, [parsedOptions, value]);

    const commitValue = (val: string | number) => {
      onValueChange?.(val);
      if (onChange) {
        const fakeEvent = {
          target: { value: String(val), name: name ?? "" },
          currentTarget: { value: String(val), name: name ?? "" },
          preventDefault: () => {},
          stopPropagation: () => {},
        } as unknown as React.ChangeEvent<HTMLSelectElement>;
        onChange(fakeEvent);
      }
    };

    const handleSelect = (val: string | number) => {
      setIsOpen(false);
      commitValue(val);
    };

    const stepOption = (delta: 1 | -1) => {
      if (parsedOptions.length === 0) return;
      const currentIndex = parsedOptions.findIndex(
        (opt) => String(opt.value) === String(value)
      );
      let idx =
        currentIndex >= 0
          ? currentIndex + delta
          : delta > 0
            ? 0
            : parsedOptions.length - 1;
      while (idx >= 0 && idx < parsedOptions.length) {
        if (!parsedOptions[idx].disabled) {
          const targetIdx = idx;
          commitValue(parsedOptions[targetIdx].value);
          window.requestAnimationFrame(() => {
            optionElsRef.current[targetIdx]?.scrollIntoView({ block: "nearest" });
          });
          return;
        }
        idx += delta;
      }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
      if (disabled) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setIsOpen((prev) => !prev);
      } else if (e.key === "Escape" && isOpen) {
        e.preventDefault();
        e.stopPropagation();
        setIsOpen(false);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        if (!isOpen) setIsOpen(true);
        stepOption(1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (!isOpen) setIsOpen(true);
        stepOption(-1);
      } else if (e.key === "Tab") {
        if (isOpen) setIsOpen(false);
      }
    };

    const sizeClasses =
      selectSize === "sm" ? "h-7 text-xs px-2.5" : "h-8 text-xs px-3";

    const variantClasses =
      variant === "surface"
        ? "bg-ct-surface border-ct-border"
        : "bg-ct-input border-ct-border";

    const errorClasses = error
      ? "border-ct-danger focus:border-ct-danger focus:ring-1 focus:ring-ct-danger-border focus-visible:border-ct-danger focus-visible:ring-2 focus-visible:ring-ct-danger-border"
      : isOpen
        ? "border-ct-accent ring-1 ring-ct-ring"
        : "focus:border-ct-accent focus:ring-1 focus:ring-ct-ring focus-visible:border-ct-accent focus-visible:ring-2 focus-visible:ring-ct-ring";

    const widthClass = /\bw-/.test(containerClassName) ? "" : "w-full";

    const selectElement = (
      <div
        ref={containerRef}
        className={`relative inline-block ${widthClass} ${containerClassName}`}
      >
        <button
          ref={ref}
          id={id}
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          onClick={() => !disabled && setIsOpen((prev) => !prev)}
          onKeyDown={handleKeyDown}
          className={`w-full rounded-ct-md border text-ct-fg transition-colors focus:outline-none flex items-center justify-between gap-2 text-left select-none ${
            disabled
              ? "opacity-50 cursor-not-allowed"
              : "cursor-pointer hover:border-ct-border-strong"
          } ${sizeClasses} ${variantClasses} ${errorClasses} ${selectClassName} ${className}`}
        >
          <span className="truncate flex-1">
            {selectedOption ? selectedOption.label : placeholder || ""}
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-ct-fg-muted shrink-0 transition-transform duration-150 ${
              isOpen ? "rotate-180 text-ct-accent-fg" : ""
            }`}
          />
        </button>

        <PopoverMenu
          isOpen={isOpen && parsedOptions.length > 0}
          onClose={() => setIsOpen(false)}
          anchorRef={containerRef}
          portal
          matchAnchorWidth
          maxHeightPx={224}
          className={`${UI_Z_INDEX.popover} rounded-ct-md bg-ct-elevated border border-ct-border shadow-ct-popover p-1 overflow-y-auto select-none`}
        >
          {parsedOptions.map((opt, idx) => {
            const isSelected = String(opt.value) === String(value);
            return (
              <MenuItemButton
                key={String(opt.value)}
                ref={(el) => {
                  optionElsRef.current[idx] = el;
                }}
                active={isSelected}
                disabled={opt.disabled}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleSelect(opt.value)}
              >
                <span className="truncate">{opt.label}</span>
                {isSelected && (
                  <Check className="w-3.5 h-3.5 text-ct-accent-fg shrink-0" />
                )}
              </MenuItemButton>
            );
          })}
        </PopoverMenu>
      </div>
    );

    if (!label && !error && !helperText) {
      return selectElement;
    }

    return (
      <div className="space-y-1 w-full">
        {(label || labelExtra) && (
          <div className="flex items-center justify-between text-ct-fg-secondary font-medium">
            {label && <label className="block">{label}</label>}
            {labelExtra && <div>{labelExtra}</div>}
          </div>
        )}
        {selectElement}
        {error && <p className="text-[11px] text-ct-danger-fg">{error}</p>}
        {helperText && !error && (
          <p className="text-[11px] text-ct-fg-muted">{helperText}</p>
        )}
      </div>
    );
  }
);

Select.displayName = "Select";
