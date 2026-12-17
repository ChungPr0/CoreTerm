import React from "react";
import { AlertCircle, RefreshCw, RotateCw, ShieldAlert } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { ActionModal, Button } from "@/shared/ui";

interface EditorLoadErrorViewProps {
  isOpen?: boolean;
  closeOnEscape?: boolean;
  loadError: string;
  loadErrDisconnected: boolean;
  loadErrPermissionDenied?: boolean;
  connecting: boolean;
  retrying?: boolean;
  isAutoReconnect?: boolean;
  onForceClose: () => void;
  onReconnectAndReload: () => void;
  onRetryLoad: () => void;
  onRetryLoadWithSudo?: () => void;
}

export const EditorLoadErrorView: React.FC<EditorLoadErrorViewProps> = ({
  isOpen = true,
  closeOnEscape = true,
  loadError,
  loadErrDisconnected,
  loadErrPermissionDenied = false,
  connecting,
  retrying = false,
  isAutoReconnect = false,
  onForceClose,
  onReconnectAndReload,
  onRetryLoad,
  onRetryLoadWithSudo,
}) => {
  const { t } = useI18n();
  const blockClose = retrying || (connecting && !(loadErrDisconnected && isAutoReconnect));

  return (
    <ActionModal
      isOpen={isOpen}
      onClose={onForceClose}
      busy={blockClose}
      title={t("editor.load_err_title")}
      icon={<AlertCircle className="h-4 w-4" />}
      iconTone="danger"
      size="sm"
      closeOnBackdrop={false}
      closeOnEscape={closeOnEscape}
      footer={
        <>
          <Button
            variant="secondary"
            size="sm"
            disabled={blockClose}
            onClick={onForceClose}
          >
            {t("common.close")}
          </Button>
          {loadErrDisconnected ? (
            <Button
              variant="primary"
              size="sm"
              loading={connecting}
              leftIcon={<RotateCw className="w-3.5 h-3.5" />}
              onClick={onReconnectAndReload}
            >
              {t("editor.reconnect_and_reload")}
            </Button>
          ) : loadErrPermissionDenied && onRetryLoadWithSudo ? (
            <Button
              variant="primary"
              size="sm"
              loading={retrying}
              leftIcon={<ShieldAlert className="w-3.5 h-3.5" />}
              onClick={onRetryLoadWithSudo}
            >
              {t("sftp.retry_as_sudo")}
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              loading={retrying}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={onRetryLoad}
            >
              {t("editor.retry")}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-1.5 leading-relaxed">
        <p className="text-xs font-medium text-ct-danger-fg break-words select-text">{loadError}</p>
        <p className="text-xs text-ct-fg-muted">
          {loadErrDisconnected
            ? t("editor.load_err_sftp_desc")
            : loadErrPermissionDenied
              ? t("editor.load_err_sudo_desc")
              : t("editor.load_err_desc")}
        </p>
      </div>
    </ActionModal>
  );
};
