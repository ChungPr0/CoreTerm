import React, { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { SudoConfirmModal } from "@/modules/files";
import { useI18n } from "@/shared/i18n";
import { Button, Checkbox, sanitizeTooltipText } from "@/shared/ui";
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
    <SudoConfirmModal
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
      description={
        prompt?.direction === "UPLOAD"
          ? t("sftp.sudo_upload_desc")
          : t("sftp.sudo_download_desc")
      }
      targetPath={
        prompt ? (prompt.direction === "UPLOAD" ? prompt.dest_path : prompt.source_path) : undefined
      }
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
      <Checkbox
        checked={applyAll}
        onCheckedChange={setApplyAll}
        label={t("sftp.sudo_apply_all")}
        containerClassName="pt-1 text-ct-fg-secondary"
      />
    </SudoConfirmModal>
  );
};
