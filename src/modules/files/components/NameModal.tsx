import React, { useEffect, useRef, useState } from "react";
import { FilePlus, FolderPlus, Pencil } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { ActionModal, Input, useAlert } from "@/shared/ui";
import { formatLocalizedError } from "@/shared/utils/formatError";
import type { FileItem } from "../types";

export type NameModalPrompt =
  | { kind: "mkdir" }
  | { kind: "newfile" }
  | { kind: "rename"; item: FileItem };

export interface NameModalProps {
  prompt: NameModalPrompt | null;
  confirmLabel?: string;
  onCancel: () => void;
  onSubmit: (value: string) => Promise<void>;
}

export const NameModal: React.FC<NameModalProps> = ({
  prompt,
  confirmLabel,
  onCancel,
  onSubmit,
}) => {
  const { t } = useI18n();
  const alert = useAlert();
  const isOpen = prompt !== null;
  const kind = prompt?.kind ?? "mkdir";
  const initialValue = prompt?.kind === "rename" ? prompt.item.name : "";

  const [value, setValue] = useState(initialValue);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setValue(initialValue);
    setSaving(false);
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 30);
    return () => window.clearTimeout(id);
  }, [isOpen, initialValue]);

  const trimmed = value.trim();
  const isRename = kind === "rename";
  const isNewFile = kind === "newfile";

  const title = isRename
    ? t("files.modal_rename_title")
    : isNewFile
      ? t("files.modal_new_file_title")
      : t("files.modal_new_folder_title");

  const subTitle =
    prompt?.kind === "rename"
      ? t("files.modal_rename_sub", { name: prompt.item.name })
      : isNewFile
        ? t("files.modal_new_file_sub")
        : t("files.modal_new_folder_sub");

  const label = isRename
    ? t("files.modal_rename_label")
    : isNewFile
      ? t("files.modal_new_file_label")
      : t("files.modal_new_folder_label");

  const modalIcon = isNewFile ? (
    <FilePlus className="h-4 w-4" />
  ) : isRename ? (
    <Pencil className="h-4 w-4" />
  ) : (
    <FolderPlus className="h-4 w-4" />
  );
  const confirmBtnIcon = isNewFile ? (
    <FilePlus className="h-3.5 w-3.5" />
  ) : isRename ? (
    <Pencil className="h-3.5 w-3.5" />
  ) : (
    <FolderPlus className="h-3.5 w-3.5" />
  );

  const handleSubmit = async () => {
    if (saving) return;
    if (!trimmed) return void alert.error(t("files.name_required"));
    if (trimmed === "." || trimmed === "..") {
      return void alert.error(t("errors.sftp_entry_name_invalid", { name: trimmed }));
    }
    if (trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("\0")) {
      return void alert.error(t("errors.sftp_entry_name_separators", { name: trimmed }));
    }
    setSaving(true);
    try {
      await onSubmit(trimmed);
    } catch (err) {
      alert.error(formatLocalizedError(err, t));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ActionModal
      isOpen={isOpen}
      onClose={onCancel}
      busy={saving}
      title={title}
      subtitle={subTitle}
      icon={modalIcon}
      iconTone={isRename ? "warning" : "primary"}
      size="md"
      confirmLabel={confirmLabel}
      confirmVariant="primary"
      confirmIcon={confirmBtnIcon}
      confirmDisabled={saving || !trimmed}
      onConfirm={handleSubmit}
    >
      <div className="rounded-ct-md border border-ct-border bg-ct-subtle px-3.5 py-3">
        <label className="block text-[11px] font-medium text-ct-fg-muted mb-1.5">
          {`${label} *`}
        </label>
        <Input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          disabled={saving}
        />
      </div>
    </ActionModal>
  );
};
