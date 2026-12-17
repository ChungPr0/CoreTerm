import React, { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { ActionModal, Button, Checkbox, sanitizeTooltipText } from "@/shared/ui";
import type { SftpTransferSudoEventDto } from "../types";

export interface SftpActionSudoPrompt {
  title: string;
  description: string;
  targetPath?: string;
  onConfirm: () => Promise<void>;
}

interface SudoTransferModalProps {
  prompt: SftpTransferSudoEventDto | null;
  onResolve: (useSudo: boolean, applyToAll: boolean) => void;
}

export const SudoTransferModal: React.FC<SudoTransferModalProps> = ({
  prompt,
  onResolve,
}) => {
  const { t } = useI18n();
  const [applyAll, setApplyAll] = useState(false);

  useEffect(() => {
    setApplyAll(false);
  }, [prompt?.prompt_id]);

  return (
    <ActionModal
      isOpen={!!prompt}
      onClose={() => onResolve(false, applyAll)}
      closeOnBackdrop={false}
      closeOnEscape={false}
      showCloseButton={false}
      title={t("sftp.sudo_prompt_title")}
      subtitle={
        prompt
          ? t("sftp.sudo_transfer_subtitle", { name: sanitizeTooltipText(prompt.file_name) })
          : undefined
      }
      icon={<ShieldAlert className="h-4 w-4" />}
      iconTone="warning"
      size="md"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2 w-full">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onResolve(false, applyAll)}
          >
            {t("sftp.conflict_skip")}
          </Button>
          <Button
            variant="primary"
            size="sm"
            leftIcon={<ShieldAlert className="h-3.5 w-3.5" />}
            onClick={() => onResolve(true, applyAll)}
          >
            {t("sftp.retry_as_sudo")}
          </Button>
        </div>
      }
    >
      {prompt && (
        <div className="space-y-2.5 text-xs">
          <p className="text-ct-fg-secondary leading-relaxed">
            {prompt.direction === "UPLOAD"
              ? t("sftp.sudo_upload_desc")
              : t("sftp.sudo_download_desc")}
          </p>
          <div
            className="truncate rounded-ct-sm border border-ct-border bg-ct-subtle px-2.5 py-1.5 font-mono text-[11px] text-ct-warning-fg"
            data-tooltip={prompt.direction === "UPLOAD" ? prompt.dest_path : prompt.source_path}
          >
            {sanitizeTooltipText(
              prompt.direction === "UPLOAD" ? prompt.dest_path : prompt.source_path
            )}
          </div>
          <Checkbox
            checked={applyAll}
            onCheckedChange={setApplyAll}
            label={t("sftp.sudo_apply_all")}
            containerClassName="pt-1 text-ct-fg-secondary"
          />
        </div>
      )}
    </ActionModal>
  );
};
