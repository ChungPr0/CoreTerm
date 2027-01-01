import React from "react";
import { AlertTriangle, Trash2 } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { ActionModal } from "./ActionModal";
import { Checkbox } from "./Checkbox";

interface ConfirmDeleteModalProps {
  isOpen: boolean;
  title: string;
  itemName: string;
  itemDetail?: React.ReactNode;
  checkboxLabel?: string;
  checkboxChecked?: boolean;
  checkboxDisabled?: boolean;
  checkboxDisabledHint?: string;
  onCheckboxChange?: (checked: boolean) => void;
  note?: string;
  noteTone?: "danger" | "neutral";
  confirmLabel?: string;
  isDeleting?: boolean;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}

export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  isOpen,
  title,
  itemName,
  itemDetail,
  checkboxLabel,
  checkboxChecked = false,
  checkboxDisabled = false,
  checkboxDisabledHint,
  onCheckboxChange,
  note,
  noteTone = "neutral",
  confirmLabel,
  isDeleting = false,
  onCancel,
  onConfirm,
}) => {
  const { t } = useI18n();

  return (
    <ActionModal
      isOpen={isOpen}
      onClose={onCancel}
      busy={isDeleting}
      title={title}
      subtitle={t("common.delete_confirm_title")}
      icon={<Trash2 className="h-4 w-4" />}
      iconTone="danger"
      size="md"
      confirmLabel={confirmLabel ?? t("common.delete")}
      confirmVariant="danger"
      confirmIcon={<Trash2 className="h-3.5 w-3.5" />}
      cancelLabel={t("common.cancel")}
      confirmAutoFocus
      onConfirm={onConfirm}
    >
      <div className="rounded-ct-md border border-ct-border bg-ct-subtle px-3.5 py-3 space-y-1">
        <div className="font-semibold text-ct-fg break-words">{itemName}</div>
        {itemDetail &&
          (typeof itemDetail === "string" ? (
            <div className="text-[11px] text-ct-fg-muted font-mono break-all">
              {itemDetail}
            </div>
          ) : (
            <div className="min-w-0 text-[11px] text-ct-fg-muted">{itemDetail}</div>
          ))}
      </div>

      {checkboxLabel && (
        <label
          className={`flex items-center justify-between gap-2 p-2.5 rounded-ct-md border text-xs select-none transition-colors ${
            checkboxDisabled
              ? "bg-ct-subtle/60 border-ct-border-subtle text-ct-fg-disabled cursor-not-allowed"
              : checkboxChecked
                ? "bg-ct-danger-soft border-ct-danger-border text-ct-danger-fg cursor-pointer"
                : "bg-ct-subtle border-ct-border text-ct-fg-secondary hover:border-ct-border-strong cursor-pointer"
          }`}
        >
          <Checkbox
            tone="danger"
            disabled={checkboxDisabled || isDeleting}
            checked={checkboxChecked}
            onCheckedChange={onCheckboxChange}
            label={checkboxLabel}
          />
          {checkboxDisabled && checkboxDisabledHint && (
            <span className="text-[10px] text-ct-warning-fg font-mono">
              {checkboxDisabledHint}
            </span>
          )}
        </label>
      )}

      {note && (
        <div
          className={`p-2.5 rounded-ct-md border flex items-start gap-2 text-[11px] ${
            noteTone === "danger"
              ? "bg-ct-danger-soft border-ct-danger-border text-ct-danger-fg"
              : "bg-ct-warning-soft border-ct-warning-border text-ct-warning-fg"
          }`}
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span className="leading-snug">{note}</span>
        </div>
      )}
    </ActionModal>
  );
};
