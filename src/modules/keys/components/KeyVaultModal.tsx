import React from "react";
import { KeyRound, X } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import {
  ConfirmDeleteModal,
  IconButton,
  ModalShell,
  PathDisplay,
} from "@/shared/ui";
import { useKeyVault } from "../hooks/useKeyVault";
import { KeyGenerateImportForm } from "./KeyGenerateImportForm";
import { KeyCardList } from "./KeyCardList";

interface KeyVaultModalProps {
  isOpen: boolean;
  onClose: () => void;
  onKeysChanged: () => void;
}

export const KeyVaultModal: React.FC<KeyVaultModalProps> = ({
  isOpen,
  onClose,
  onKeysChanged,
}) => {
  const { t } = useI18n();
  const vault = useKeyVault({ isOpen, onKeysChanged });

  if (!isOpen) return null;

  return (
    <>
      <ModalShell
        isOpen={isOpen}
        onClose={onClose}
        closeDisabled={!!vault.pendingDeleteKey || vault.loading}
        positionClassName="fixed inset-0"
        zIndexClass="z-[60]"
        panelClassName="bg-ct-surface border border-ct-border text-ct-fg rounded-ct-xl shadow-ct-modal w-full max-w-2xl overflow-hidden flex flex-col max-h-full select-none"
      >
        <div
          data-tauri-drag-region="deep"
          className="flex items-center justify-between gap-3 border-b border-ct-border-subtle px-4 py-3 shrink-0"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="rounded-ct-sm p-1.5 shrink-0 bg-ct-success-soft text-ct-success-fg border border-ct-success-border">
              <KeyRound className="h-4 w-4" />
            </div>
            <h3 className="text-sm font-semibold text-ct-fg leading-snug">
              {t("vault.title")}
            </h3>
          </div>
          <IconButton
            size="sm"
            instant
            onClick={onClose}
            title={t("common.close")}
            icon={<X className="h-4 w-4" />}
          />
        </div>

        <div className="py-5 pl-5 pr-[15px] space-y-4 overflow-y-auto text-xs">
          <KeyGenerateImportForm
            mode={vault.mode}
            onModeChange={vault.setMode}
            name={vault.name}
            onNameChange={vault.setName}
            nameInputRef={vault.nameInputRef}
            keyType={vault.keyType}
            onKeyTypeChange={vault.setKeyType}
            comment={vault.comment}
            onCommentChange={vault.setComment}
            passphrase={vault.passphrase}
            onPassphraseChange={vault.setPassphrase}
            sourcePath={vault.sourcePath}
            onSourcePathChange={vault.setSourcePath}
            sourcePathInputRef={vault.sourcePathInputRef}
            copyManaged={vault.copyManaged}
            onCopyManagedChange={vault.setCopyManaged}
            setDefault={vault.setDefault}
            onSetDefaultChange={vault.setSetDefault}
            loading={vault.loading}
            onSubmit={vault.handleSubmit}
          />

          <KeyCardList
            keys={vault.keys}
            copiedId={vault.copiedId}
            onToggleDefault={vault.handleToggleDefault}
            onCopyPub={vault.handleCopyPub}
            onRequestDelete={vault.openDeleteKeyConfirm}
          />
        </div>
      </ModalShell>

      <ConfirmDeleteModal
        isOpen={!!vault.pendingDeleteKey}
        title={t("vault.delete_confirm")}
        itemName={
          vault.pendingDeleteKey
            ? `${vault.pendingDeleteKey.name} (${vault.pendingDeleteKey.key_type})`
            : ""
        }
        itemDetail={
          vault.pendingDeleteKey ? (
            <PathDisplay path={vault.pendingDeleteKey.private_key_path} />
          ) : undefined
        }
        checkboxLabel={t("vault.delete_disk")}
        checkboxChecked={vault.pendingDeleteDisk}
        checkboxDisabled={!vault.pendingDeleteKey?.file_exists}
        checkboxDisabledHint={t("vault.file_missing")}
        onCheckboxChange={vault.setDeleteDiskInConfirm}
        note={
          vault.pendingDeleteDisk
            ? t("vault.delete_disk_warning")
            : t("vault.delete_keep_disk_note")
        }
        noteTone={vault.pendingDeleteDisk ? "danger" : "neutral"}
        isDeleting={vault.deletingKeyLoading}
        onCancel={vault.closeDeleteKeyConfirm}
        onConfirm={vault.confirmDeleteKey}
      />
    </>
  );
};
