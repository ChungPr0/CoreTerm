import React, { useEffect, useState } from "react";
import { Check, Trash2, X } from "lucide-react";
import { UI_Z_INDEX } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import { Button, type ButtonVariant } from "./Button";
import { IconButton } from "./IconButton";
import { ModalShell } from "./ModalShell";
import { isPromiseLike } from "./useLockedAsyncButton";

export type ActionModalTone = "primary" | "danger" | "warning" | "success" | "neutral";
export type ActionModalSize = "sm" | "md" | "lg";

export interface ActionModalProps {
  isOpen: boolean;
  onClose: () => void;
  busy?: boolean;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  iconTone?: ActionModalTone;
  size?: ActionModalSize;
  zIndexClass?: string;
  panelClassName?: string;
  contentClassName?: string;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  showCloseButton?: boolean;
  children: React.ReactNode;
  footer?: React.ReactNode;
  confirmLabel?: string;
  confirmVariant?: ButtonVariant;
  confirmIcon?: React.ReactNode;
  cancelLabel?: string | null;
  onConfirm?: () => void | Promise<void>;
  onSubmit?: (e: React.FormEvent) => void;
  confirmDisabled?: boolean;
  confirmAutoFocus?: boolean;
  cancelAutoFocus?: boolean;
  formId?: string;
}

const TONE_CLASSES: Record<ActionModalTone, string> = {
  primary: "bg-ct-accent-soft text-ct-accent-fg border border-ct-accent-border",
  danger: "bg-ct-danger-soft text-ct-danger-fg border border-ct-danger-border",
  warning: "bg-ct-warning-soft text-ct-warning-fg border border-ct-warning-border",
  success: "bg-ct-success-soft text-ct-success-fg border border-ct-success-border",
  neutral: "bg-ct-subtle text-ct-fg-muted border border-ct-border",
};

const SIZE_CLASSES: Record<ActionModalSize, string> = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
};

export const ActionModal: React.FC<ActionModalProps> = ({
  isOpen,
  onClose,
  busy = false,
  title,
  subtitle,
  icon,
  iconTone = "primary",
  size = "md",
  zIndexClass = UI_Z_INDEX.modal,
  panelClassName = "",
  contentClassName = "",
  closeOnBackdrop = true,
  closeOnEscape = true,
  showCloseButton = true,
  children,
  footer,
  confirmLabel,
  confirmVariant = "primary",
  confirmIcon,
  cancelLabel,
  onConfirm,
  onSubmit,
  confirmDisabled = false,
  confirmAutoFocus = false,
  cancelAutoFocus = false,
  formId,
}) => {
  const { t } = useI18n();
  const [confirmPending, setConfirmPending] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setConfirmPending(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const isBusy = busy || confirmPending;
  const hasForm = !!(onSubmit || onConfirm);

  const defaultIcon =
    confirmVariant === "danger" ? (
      <Trash2 className="h-3.5 w-3.5" />
    ) : (
      <Check className="h-3.5 w-3.5" />
    );

  const resolvedConfirmIcon = confirmIcon === undefined ? defaultIcon : confirmIcon;

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy || confirmDisabled) return;
    if (onSubmit) {
      onSubmit(e);
      return;
    }
    if (onConfirm) {
      const res = onConfirm();
      if (isPromiseLike(res)) {
        setConfirmPending(true);
        Promise.resolve(res).finally(() => setConfirmPending(false));
      }
    }
  };

  const headerContent = (
    <div
      data-tauri-drag-region="deep"
      className="flex items-start justify-between gap-3 border-b border-ct-border-subtle px-4 py-3 shrink-0"
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {icon && (
          <div className={`mt-0.5 rounded-ct-sm p-1.5 shrink-0 ${TONE_CLASSES[iconTone]}`}>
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

      {showCloseButton && (
        <IconButton
          disabled={isBusy}
          onClick={onClose}
          title={t("common.close")}
          icon={<X className="h-4 w-4" />}
          size="sm"
        />
      )}
    </div>
  );

  const bodyContent = (
    <div className={`space-y-3 p-4 text-xs ${contentClassName}`}>{children}</div>
  );

  const footerContent = footer ? (
    <div className="flex items-center justify-end gap-2 border-t border-ct-border-subtle px-4 py-3 shrink-0">
      {footer}
    </div>
  ) : hasForm || confirmLabel ? (
    <div className="flex items-center justify-end gap-2 border-t border-ct-border-subtle px-4 py-3 shrink-0">
      {cancelLabel !== null && (
        <Button
          variant="secondary"
          size="sm"
          disabled={isBusy}
          autoFocus={cancelAutoFocus}
          onClick={onClose}
        >
          {cancelLabel ?? t("common.cancel")}
        </Button>
      )}
      <Button
        key={confirmLabel ?? "__default_confirm__"}
        type={hasForm ? "submit" : "button"}
        variant={confirmVariant}
        size="sm"
        disabled={isBusy || confirmDisabled}
        loading={isBusy}
        autoFocus={confirmAutoFocus}
        leftIcon={resolvedConfirmIcon ?? undefined}
      >
        {confirmLabel ?? t("common.confirm")}
      </Button>
    </div>
  ) : null;

  const innerContent = (
    <>
      {headerContent}
      {bodyContent}
      {footerContent}
    </>
  );

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      closeDisabled={isBusy}
      closeOnBackdrop={closeOnBackdrop}
      closeOnEscape={closeOnEscape}
      positionClassName="fixed inset-0"
      zIndexClass={zIndexClass}
      backdropClassName="bg-ct-backdrop backdrop-blur-sm"
      containerClassName="select-none items-center justify-center p-4"
      panelClassName={`w-full ${SIZE_CLASSES[size]} rounded-ct-xl border border-ct-border bg-ct-surface text-ct-fg shadow-ct-modal overflow-hidden flex flex-col ${panelClassName}`}
    >
      {hasForm ? (
        <form
          id={formId}
          noValidate
          role="dialog"
          aria-modal="true"
          onSubmit={handleFormSubmit}
          className="flex flex-col min-h-0"
        >
          {innerContent}
        </form>
      ) : (
        <div role="dialog" aria-modal="true" className="flex flex-col min-h-0">
          {innerContent}
        </div>
      )}
    </ModalShell>
  );
};
