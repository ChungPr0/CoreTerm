import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { UI_Z_INDEX } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import {
  AddButton,
  CancelButton,
  CloseButton,
  DeleteButton,
  ResetButton,
  SaveButton,
} from "./ActionButtons";
import { Button, type ButtonVariant } from "./Button";
import { isTopmostModalPanel, ModalShell } from "./ModalShell";
import { isPromiseLike } from "./useLockedAsyncButton";

export type ActionModalTone = "primary" | "danger" | "warning" | "success" | "neutral";
export type ActionModalSize = "sm" | "md" | "lg";
export type ActionModalConfirmAction =
  | "confirm"
  | "save"
  | "add"
  | "delete"
  | "reset"
  | "close";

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
  confirmAction?: ActionModalConfirmAction;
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

const INTERACTIVE_ENTER_TARGET_SELECTOR =
  "button, textarea, select, input, a, [role='button'], [contenteditable='true']";

export interface ActionModalEnterEventLike {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  defaultPrevented?: boolean;
  isComposing?: boolean;
  nativeEvent?: { isComposing?: boolean };
  target: EventTarget | null;
}

export function shouldActionModalEnterSubmit(
  e: ActionModalEnterEventLike,
  blocked: boolean
): boolean {
  if (
    blocked ||
    e.defaultPrevented ||
    e.key !== "Enter" ||
    e.shiftKey ||
    e.ctrlKey ||
    e.altKey ||
    e.metaKey ||
    e.isComposing ||
    e.nativeEvent?.isComposing
  ) {
    return false;
  }
  const target = e.target as { closest?: (selector: string) => unknown } | null;
  if (target?.closest?.(INTERACTIVE_ENTER_TARGET_SELECTOR)) {
    return false;
  }
  return true;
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
  confirmAction,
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
  const formRef = useRef<HTMLFormElement | null>(null);

  const isBusy = busy || confirmPending;
  const hasForm = !!(onSubmit || onConfirm);

  const triggerConfirm = useCallback(
    (syntheticEvent?: React.FormEvent) => {
      if (isBusy || confirmDisabled) return;
      if (onSubmit) {
        if (syntheticEvent) {
          onSubmit(syntheticEvent);
        } else {
          formRef.current?.requestSubmit();
        }
        return;
      }
      if (onConfirm) {
        const res = onConfirm();
        if (isPromiseLike(res)) {
          setConfirmPending(true);
          Promise.resolve(res).finally(() => setConfirmPending(false));
        }
      }
    },
    [isBusy, confirmDisabled, onSubmit, onConfirm]
  );

  useEffect(() => {
    if (!isOpen) {
      setConfirmPending(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !hasForm) return;
    const onWindowKeyDown = (e: KeyboardEvent) => {
      const panel = formRef.current?.closest(
        '[data-modal-panel="true"]'
      ) as HTMLElement | null;
      if (!isTopmostModalPanel(panel)) return;
      if (document.querySelector('[data-popover-menu="true"]')) return;
      if (
        e.key !== "Enter" ||
        e.shiftKey ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        e.isComposing
      ) {
        return;
      }
      const target = e.target as Node | null;
      if (!panel || !target || !panel.contains(target)) {
        e.preventDefault();
        e.stopPropagation();
        if (!isBusy && !confirmDisabled) {
          triggerConfirm();
        }
        return;
      }
      if (shouldActionModalEnterSubmit(e, isBusy || confirmDisabled)) {
        e.preventDefault();
        e.stopPropagation();
        triggerConfirm();
      }
    };
    window.addEventListener("keydown", onWindowKeyDown, true);
    return () => window.removeEventListener("keydown", onWindowKeyDown, true);
  }, [isOpen, hasForm, isBusy, confirmDisabled, triggerConfirm]);

  if (!isOpen) return null;

  const resolvedConfirmAction: ActionModalConfirmAction =
    confirmAction ??
    (confirmIcon !== undefined
      ? "confirm"
      : confirmLabel === t("common.save")
        ? "save"
        : confirmLabel === t("common.add")
          ? "add"
          : confirmVariant === "danger"
            ? "delete"
            : "confirm");

  const confirmKey = `${resolvedConfirmAction}::${confirmLabel ?? "__default_confirm__"}`;
  const confirmSharedProps = {
    type: (hasForm ? "submit" : "button") as "submit" | "button",
    size: "sm" as const,
    disabled: isBusy || confirmDisabled,
    loading: isBusy,
    autoFocus: confirmAutoFocus,
    "data-autofocus": confirmAutoFocus ? "true" : undefined,
  };

  const renderConfirmButton = () => {
    if (confirmIcon === undefined) {
      if (resolvedConfirmAction === "save") {
        return (
          <SaveButton key={confirmKey} {...confirmSharedProps}>
            {confirmLabel ?? t("common.save")}
          </SaveButton>
        );
      }
      if (resolvedConfirmAction === "add") {
        return (
          <AddButton key={confirmKey} solid {...confirmSharedProps}>
            {confirmLabel ?? t("common.add")}
          </AddButton>
        );
      }
      if (resolvedConfirmAction === "delete") {
        return (
          <DeleteButton key={confirmKey} solid {...confirmSharedProps}>
            {confirmLabel ?? t("common.delete")}
          </DeleteButton>
        );
      }
      if (resolvedConfirmAction === "reset") {
        return (
          <ResetButton
            key={confirmKey}
            danger={confirmVariant === "danger"}
            {...confirmSharedProps}
          >
            {confirmLabel ?? t("ctx.reset_split")}
          </ResetButton>
        );
      }
      if (resolvedConfirmAction === "close") {
        return (
          <CloseButton
            key={confirmKey}
            iconOnly={false}
            tone={confirmVariant === "danger" ? "danger" : "neutral"}
            {...confirmSharedProps}
          >
            {confirmLabel ?? t("common.close")}
          </CloseButton>
        );
      }
    }

    const resolvedConfirmIcon =
      confirmIcon === undefined ? <Check className="h-3.5 w-3.5" /> : confirmIcon;

    return (
      <Button
        key={confirmKey}
        variant={confirmVariant}
        leftIcon={resolvedConfirmIcon ?? undefined}
        {...confirmSharedProps}
      >
        {confirmLabel ?? t("common.confirm")}
      </Button>
    );
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    triggerConfirm(e);
  };

  const handleFormKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if (shouldActionModalEnterSubmit(e, isBusy || confirmDisabled)) {
      e.preventDefault();
      handleFormSubmit(e);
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
        <CloseButton disabled={isBusy} onClick={onClose} />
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
        <CancelButton
          size="sm"
          disabled={isBusy}
          autoFocus={cancelAutoFocus}
          data-autofocus={cancelAutoFocus ? "true" : undefined}
          onClick={onClose}
        >
          {cancelLabel ?? t("common.cancel")}
        </CancelButton>
      )}
      {renderConfirmButton()}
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
          ref={formRef}
          id={formId}
          noValidate
          role="dialog"
          aria-modal="true"
          onSubmit={handleFormSubmit}
          onKeyDown={handleFormKeyDown}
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
