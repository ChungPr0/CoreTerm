import React from "react";
import { Download, Upload } from "lucide-react";
import { NameModal, SudoConfirmModal } from "@/modules/files";
import { UI_Z_INDEX } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import type { SftpDragPreview } from "../hooks/useSftpFileDrag";
import type {
  FileItem,
  SftpTransferConflictEventDto,
  SftpTransferSudoEventDto,
} from "../types";
import { ChmodModal } from "./ChmodModal";
import { ConflictModal, type ConflictAction } from "./ConflictModal";
import { SudoTransferModal, type SftpActionSudoPrompt } from "./SudoTransferModal";
import { TransferConfirmModal, type PendingTransfer } from "./TransferConfirmModal";

export type NamePromptState =
  | { kind: "mkdir"; targetKind: "local" | "remote" }
  | { kind: "newfile"; targetKind: "local" | "remote" }
  | { kind: "rename"; targetKind: "local" | "remote"; item: FileItem };

interface SftpOverlaysProps {
  pendingTransfer: PendingTransfer | null;
  transferBusy: boolean;
  onCancelTransfer: () => void;
  onConfirmTransfer: () => Promise<void>;
  activeConflict: SftpTransferConflictEventDto | null;
  onResolveConflict: (action: ConflictAction, applyAll: boolean) => void;
  activeTransferSudo: SftpTransferSudoEventDto | null;
  onResolveTransferSudo: (useSudo: boolean, applyAll: boolean) => void;
  actionSudoPrompt: SftpActionSudoPrompt | null;
  actionSudoBusy: boolean;
  onCancelActionSudo: () => void;
  onConfirmActionSudo: () => Promise<void>;
  nameModal: NamePromptState | null;
  onCancelNameModal: () => void;
  onSubmitNameModal: (value: string) => Promise<void>;
  chmodItem: FileItem | null;
  onCloseChmod: () => void;
  onConfirmChmod: (nextMode: number) => Promise<void>;
  dragPreview: SftpDragPreview | null;
}

export const SftpOverlays: React.FC<SftpOverlaysProps> = ({
  pendingTransfer,
  transferBusy,
  onCancelTransfer,
  onConfirmTransfer,
  activeConflict,
  onResolveConflict,
  activeTransferSudo,
  onResolveTransferSudo,
  actionSudoPrompt,
  actionSudoBusy,
  onCancelActionSudo,
  onConfirmActionSudo,
  nameModal,
  onCancelNameModal,
  onSubmitNameModal,
  chmodItem,
  onCloseChmod,
  onConfirmChmod,
  dragPreview,
}) => {
  const { t } = useI18n();

  return (
    <>
      <TransferConfirmModal
        transfer={pendingTransfer}
        busy={transferBusy}
        onCancel={onCancelTransfer}
        onConfirm={onConfirmTransfer}
      />

      <ConflictModal conflict={activeConflict} onResolve={onResolveConflict} />

      <SudoTransferModal
        prompt={activeTransferSudo}
        onResolve={onResolveTransferSudo}
      />

      <SudoConfirmModal
        isOpen={actionSudoPrompt !== null}
        onClose={onCancelActionSudo}
        busy={actionSudoBusy}
        title={actionSudoPrompt?.title}
        description={actionSudoPrompt?.description ?? ""}
        targetPath={actionSudoPrompt?.targetPath}
        onConfirm={onConfirmActionSudo}
      />

      <NameModal
        prompt={nameModal}
        onCancel={onCancelNameModal}
        onSubmit={onSubmitNameModal}
      />

      <ChmodModal
        isOpen={chmodItem !== null}
        targetName={chmodItem?.name ?? ""}
        initialMode={chmodItem?.mode ?? 0o644}
        onClose={onCloseChmod}
        onConfirm={onConfirmChmod}
      />

      {dragPreview && (
        <div
          style={{
            left: Math.min(dragPreview.clientX + 14, window.innerWidth - 250),
            top: Math.max(8, Math.min(dragPreview.clientY + 14, window.innerHeight - 44)),
          }}
          className={`pointer-events-none fixed ${UI_Z_INDEX.tooltip} flex max-w-[240px] select-none items-center gap-2 rounded-ct-md border border-ct-accent-border bg-ct-elevated/95 px-2.5 py-1.5 text-xs text-ct-fg shadow-ct-popover`}
        >
          {dragPreview.fromKind === "local" ? (
            <Upload className="h-3.5 w-3.5 shrink-0 text-ct-accent-fg" />
          ) : (
            <Download className="h-3.5 w-3.5 shrink-0 text-ct-success-fg" />
          )}
          <span className="truncate font-medium">
            {dragPreview.count > 1
              ? t("files.selected_count", { count: dragPreview.count })
              : dragPreview.label}
          </span>
          {dragPreview.targetKind && (
            <span
              className={`shrink-0 rounded-ct-xs px-1.5 py-0.5 text-[10px] font-semibold max-w-[100px] truncate ${
                dragPreview.targetKind === "remote"
                  ? "bg-ct-accent-soft text-ct-accent-fg"
                  : "bg-ct-success-soft text-ct-success-fg"
              }`}
              data-tooltip={dragPreview.targetDirName || undefined}
            >
              {dragPreview.targetDirName
                ? `→ ${dragPreview.targetDirName}`
                : dragPreview.targetKind === "remote"
                ? t("sftp.confirm_upload_btn")
                : t("sftp.confirm_download_btn")}
            </span>
          )}
        </div>
      )}
    </>
  );
};
