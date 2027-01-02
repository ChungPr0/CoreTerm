import React from "react";
import { CloseButton } from "./ActionButtons";

export type ModalHeaderTone =
  | "primary"
  | "danger"
  | "warning"
  | "success"
  | "neutral";

export interface ModalHeaderProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  iconTone?: ModalHeaderTone;
  onClose?: () => void;
  showCloseButton?: boolean;
  closeDisabled?: boolean;
  className?: string;
}

const TONE_CLASSES: Record<ModalHeaderTone, string> = {
  primary: "bg-ct-accent-soft text-ct-accent-fg border border-ct-accent-border",
  danger: "bg-ct-danger-soft text-ct-danger-fg border border-ct-danger-border",
  warning: "bg-ct-warning-soft text-ct-warning-fg border border-ct-warning-border",
  success: "bg-ct-success-soft text-ct-success-fg border border-ct-success-border",
  neutral: "bg-ct-subtle text-ct-fg-muted border border-ct-border",
};

export const ModalHeader: React.FC<ModalHeaderProps> = ({
  title,
  subtitle,
  icon,
  iconTone = "primary",
  onClose,
  showCloseButton = true,
  closeDisabled = false,
  className = "",
}) => (
  <div
    data-tauri-drag-region="deep"
    className={`flex ${subtitle ? "items-start" : "items-center"} justify-between gap-3 border-b border-ct-border-subtle px-4 py-3 shrink-0 ${className}`.trim()}
  >
    <div className={`flex ${subtitle ? "items-start" : "items-center"} gap-2.5 min-w-0`}>
      {icon && (
        <div
          className={`${subtitle ? "mt-0.5 " : ""}rounded-ct-sm p-1.5 shrink-0 ${TONE_CLASSES[iconTone]}`}
        >
          {icon}
        </div>
      )}
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-ct-fg leading-snug">{title}</h3>
        {subtitle && (
          <p className="mt-0.5 text-xs text-ct-fg-muted leading-normal break-words">
            {subtitle}
          </p>
        )}
      </div>
    </div>

    {showCloseButton && onClose && (
      <CloseButton disabled={closeDisabled} onClick={onClose} />
    )}
  </div>
);

ModalHeader.displayName = "ModalHeader";
