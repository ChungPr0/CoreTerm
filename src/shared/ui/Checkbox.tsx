import React, { forwardRef } from "react";
import { Check } from "lucide-react";

export type CheckboxTone = "sky" | "accent" | "rose" | "danger" | "emerald" | "success";

export interface CheckboxProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size" | "onChange"> {
  checked?: boolean;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onCheckedChange?: (checked: boolean) => void;
  label?: React.ReactNode;
  description?: React.ReactNode;
  tone?: CheckboxTone;
  size?: "sm" | "md";
  containerClassName?: string;
  boxClassName?: string;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(
  (
    {
      checked = false,
      onChange,
      onCheckedChange,
      label,
      description,
      tone = "accent",
      size = "md",
      disabled = false,
      className = "",
      containerClassName = "",
      boxClassName = "",
      id,
      ...rest
    },
    ref
  ) => {
    const isSm = size === "sm";
    const boxSize = isSm ? "w-3.5 h-3.5" : "w-4 h-4";
    const iconSize = isSm ? "w-2.5 h-2.5 stroke-[3]" : "w-3 h-3 stroke-[3]";

    const toneClasses =
      tone === "rose" || tone === "danger"
        ? "bg-ct-danger border-ct-danger text-ct-danger-on"
        : tone === "emerald" || tone === "success"
          ? "bg-ct-success border-ct-success text-ct-success-on"
          : "bg-ct-accent border-ct-accent text-ct-accent-on";

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      if (disabled) return;
      onChange?.(e);
      onCheckedChange?.(e.target.checked);
    };

    const visualBox = (
      <div
        className={`relative ${boxSize} rounded-ct-xs border flex items-center justify-center transition-all duration-150 shrink-0 peer-focus-visible:ring-2 peer-focus-visible:ring-ct-ring peer-focus-visible:border-ct-accent ${
          checked
            ? toneClasses
            : "bg-ct-input border-ct-border-strong hover:border-ct-accent group-hover:border-ct-accent"
        } ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"} ${boxClassName}`}
      >
        <Check
          className={`${iconSize} transition-transform duration-150 ${
            checked ? "scale-100 opacity-100" : "scale-50 opacity-0"
          }`}
        />
      </div>
    );

    const hiddenInput = (
      <input
        ref={ref}
        type="checkbox"
        id={id}
        checked={checked}
        disabled={disabled}
        onChange={handleChange}
        className="peer sr-only"
        {...rest}
      />
    );

    if (!label && !description) {
      return (
        <label
          className={`inline-flex items-center justify-center relative cursor-pointer group ${
            disabled ? "cursor-not-allowed opacity-50" : ""
          } ${className}`}
        >
          {hiddenInput}
          {visualBox}
        </label>
      );
    }

    return (
      <label
        className={`group inline-flex items-center gap-2 select-none relative ${
          disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
        } ${containerClassName} ${className}`}
      >
        {hiddenInput}
        {visualBox}
        <div className="flex flex-col">
          {label && (
            <span className="text-xs text-ct-fg font-medium transition-colors">
              {label}
            </span>
          )}
          {description && (
            <span className="text-[11px] text-ct-fg-muted">{description}</span>
          )}
        </div>
      </label>
    );
  }
);

Checkbox.displayName = "Checkbox";
