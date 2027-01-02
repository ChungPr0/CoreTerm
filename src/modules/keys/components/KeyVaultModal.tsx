import React from "react";
import { KeyRound } from "lucide-react";
import { UI_Z_INDEX } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import {
  ConfirmDeleteModal,
  ModalHeader,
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
        zIndexClass={UI_Z_INDEX.modalBase}
        panelClassName="bg-ct-surface border border-ct-border text-ct-fg rounded-ct-xl shadow-ct-modal w-full max-w-2xl overflow-hidden flex flex-col max-h-full select-none"
      >
        <ModalHeader
          title={t("vault.title")}
          icon={<KeyRound className="h-4 w-4" />}
          iconTone="success"
          onClose={onClose}
        />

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
