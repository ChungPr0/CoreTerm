import React from "react";
import { ShieldAlert } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { ActionModal, type ActionModalSize, sanitizeTooltipText } from "@/shared/ui";

export interface SudoConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm?: () => void | Promise<void>;
  busy?: boolean;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  description: React.ReactNode;
  targetPath?: string;
  confirmLabel?: string;
  confirmAutoFocus?: boolean;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  showCloseButton?: boolean;
  size?: ActionModalSize;
  footer?: React.ReactNode;
  children?: React.ReactNode;
}

export const SudoConfirmModal: React.FC<SudoConfirmModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  busy = false,
  title,
  subtitle,
  description,
  targetPath,
  confirmLabel,
  confirmAutoFocus = true,
  closeOnBackdrop = true,
  closeOnEscape = true,
  showCloseButton = true,
  size = "sm",
  footer,
  children,
}) => {
  const { t } = useI18n();

  return (
    <ActionModal
      isOpen={isOpen}
      onClose={onClose}
      busy={busy}
      title={title ?? t("sftp.sudo_prompt_title")}
      subtitle={subtitle}
      icon={<ShieldAlert className="h-4 w-4" />}
      iconTone="warning"
      size={size}
      closeOnBackdrop={closeOnBackdrop}
      closeOnEscape={closeOnEscape}
      showCloseButton={showCloseButton}
      footer={footer}
      confirmLabel={confirmLabel ?? t("sftp.retry_as_sudo")}
      confirmVariant="primary"
      confirmIcon={<ShieldAlert className="h-3.5 w-3.5" />}
      confirmAutoFocus={confirmAutoFocus}
      onConfirm={onConfirm}
    >
      <div className="space-y-2 text-xs leading-relaxed">
        <p className="text-ct-fg-secondary">{description}</p>
        {targetPath && (
          <div
            className="truncate rounded-ct-sm border border-ct-border bg-ct-subtle px-2.5 py-1.5 font-mono text-[11px] text-ct-warning-fg"
            data-tooltip={targetPath}
          >
            {sanitizeTooltipText(targetPath)}
          </div>
        )}
        {children}
      </div>
    </ActionModal>
  );
};
