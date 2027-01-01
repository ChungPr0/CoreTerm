import React from "react";
import { AlertTriangle } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { ActionModal, CancelButton, DeleteButton, SaveButton } from "@/shared/ui";
import type { EditorDiscardAction } from "../types";

interface EditorDiscardModalProps {
  confirmDiscard: EditorDiscardAction;
  closeOnEscape?: boolean;
  fileName: string;
  saving: boolean;
  canSaveAndClose: boolean;
  onCancel: () => void;
  onDiscard: () => void;
  onSaveAndClose: () => void;
}

export const EditorDiscardModal: React.FC<EditorDiscardModalProps> = ({
  confirmDiscard,
  closeOnEscape = true,
  fileName,
  saving,
  canSaveAndClose,
  onCancel,
  onDiscard,
  onSaveAndClose,
}) => {
  const { t } = useI18n();

  return (
    <ActionModal
      isOpen={confirmDiscard !== null}
      onClose={onCancel}
      closeOnEscape={closeOnEscape}
      busy={saving}
      title={
        confirmDiscard === "close"
          ? t("editor.unsaved_close_title")
          : t("editor.unsaved_reload_title")
      }
      subtitle={fileName}
      icon={<AlertTriangle className="h-4 w-4" />}
      iconTone="warning"
      size="sm"
      footer={
        <>
          <CancelButton disabled={saving} onClick={onCancel} />
          <DeleteButton solid disabled={saving} onClick={onDiscard}>
            {t("editor.discard")}
          </DeleteButton>
          {confirmDiscard === "close" && canSaveAndClose && (
            <SaveButton loading={saving} onClick={onSaveAndClose}>
              {t("editor.save_and_close")}
            </SaveButton>
          )}
        </>
      }
    >
      <p className="text-ct-fg-secondary leading-relaxed">
        {confirmDiscard === "close"
          ? t("editor.unsaved_close_msg")
          : t("editor.unsaved_reload_msg")}
      </p>
    </ActionModal>
  );
};
