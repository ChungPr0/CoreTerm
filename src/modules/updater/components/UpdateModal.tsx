import React, { useState } from "react";
import { ArrowUpCircle, Download, ExternalLink, RotateCw } from "lucide-react";
import { UPDATER_RELEASES_LATEST_URL } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import { ActionModal, useAlert } from "@/shared/ui";
import { formatLocalizedError } from "@/shared/utils/formatError";
import { fmtSize } from "@/shared/utils/formatters";
import { windowApi } from "@/modules/workspace/api/windowApi";
import { useUpdaterStore } from "../hooks/useUpdaterStore";
import {
  parseInlineTokens,
  parseReleaseNoteBlocks,
} from "../utils/releaseNotes";

interface UpdateModalProps {
  onRequestRestartAndInstall: () => void;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  onRequestRestartAndInstall,
}) => {
  const { t } = useI18n();
  const alert = useAlert();
  const isOpen = useUpdaterStore((s) => s.isModalOpen);
  const closeModal = useUpdaterStore((s) => s.closeModal);
  const phase = useUpdaterStore((s) => s.phase);
  const latest = useUpdaterStore((s) => s.latest);
  const progress = useUpdaterStore((s) => s.progress);
  const downloadUpdate = useUpdaterStore((s) => s.downloadUpdate);
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen || !latest?.available || !latest.version) {
    return null;
  }

  const isPortable = !latest.can_install_in_app;
  const isMsi = latest.install_kind === "msi";
  const isDownloading = phase === "downloading" || submitting;
  const isReady = phase === "ready" || latest.is_downloaded;

  const handleConfirm = async () => {
    if (isPortable) {
      const targetUrl = latest.release_url || UPDATER_RELEASES_LATEST_URL;
      closeModal();
      await windowApi.windowOpenUrl(targetUrl).catch((err) => {
        alert.error(formatLocalizedError(err, t));
      });
      return;
    }

    if (isReady) {
      closeModal();
      onRequestRestartAndInstall();
      return;
    }

    setSubmitting(true);
    try {
      const ok = await downloadUpdate();
      if (ok) {
        closeModal();
        onRequestRestartAndInstall();
      }
    } catch (err) {
      alert.error(formatLocalizedError(err, t));
    } finally {
      setSubmitting(false);
    }
  };

  const confirmLabel = isPortable
    ? t("updater.download_release_btn")
    : isReady
      ? t("updater.restart_to_update_btn")
      : t("updater.update_now_btn");

  const confirmIcon = isPortable ? (
    <ExternalLink className="h-3.5 w-3.5" />
  ) : isReady ? (
    <RotateCw className="h-3.5 w-3.5" />
  ) : (
    <Download className="h-3.5 w-3.5" />
  );

  const pct = Math.min(100, Math.max(0, progress?.percent ?? 0));
  const noteBlocks = parseReleaseNoteBlocks(latest.release_notes ?? "");

  const handleOpenLink = (url: string) => {
    void windowApi.windowOpenUrl(url).catch((err) => {
      alert.error(formatLocalizedError(err, t));
    });
  };

  const renderInline = (text: string) =>
    parseInlineTokens(text).map((token, idx) => {
      if (token.type === "bold") {
        return (
          <strong key={idx} className="font-semibold text-ct-fg">
            {token.text}
          </strong>
        );
      }
      if (token.type === "code") {
        return (
          <code
            key={idx}
            className="rounded bg-ct-subtle px-1 py-0.5 font-mono text-[11px] text-ct-fg"
          >
            {token.text}
          </code>
        );
      }
      if (token.type === "link") {
        return (
          <a
            key={idx}
            href={token.url}
            onClick={(e) => {
              e.preventDefault();
              handleOpenLink(token.url);
            }}
            className="inline text-ct-accent-fg underline decoration-ct-accent-fg/40 underline-offset-2 hover:decoration-ct-accent-fg break-all cursor-pointer"
          >
            {token.label}
          </a>
        );
      }
      return <React.Fragment key={idx}>{token.text}</React.Fragment>;
    });

  return (
    <ActionModal
      isOpen={isOpen}
      onClose={closeModal}
      busy={isDownloading}
      title={t("updater.modal_title")}
      subtitle={t("updater.modal_subtitle", {
        current: latest.current_version,
        latest: latest.version,
      })}
      icon={<ArrowUpCircle className="h-4 w-4" />}
      iconTone={isReady ? "success" : "primary"}
      size="md"
      cancelLabel={t("updater.later_btn")}
      confirmLabel={confirmLabel}
      confirmVariant="primary"
      confirmIcon={confirmIcon}
      confirmAutoFocus
      onConfirm={handleConfirm}
    >
      <div className="space-y-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-medium text-ct-fg-muted">
            <span>{t("updater.release_notes")}</span>
            {latest.asset_size ? (
              <span className="font-mono text-[10px] text-ct-fg-subtle">
                {fmtSize(latest.asset_size)}
              </span>
            ) : null}
          </div>
          <div className="max-h-56 overflow-y-auto rounded-ct-lg border border-ct-border bg-ct-panel p-3.5 text-xs leading-relaxed text-ct-fg-secondary select-text space-y-2.5">
            {noteBlocks.length > 0 ? (
              noteBlocks.map((block, idx) => {
                if (block.type === "heading") {
                  return (
                    <h4
                      key={idx}
                      className="text-xs font-semibold text-ct-fg first:mt-0 mt-1"
                    >
                      {renderInline(block.text)}
                    </h4>
                  );
                }
                if (block.type === "list") {
                  return (
                    <ul key={idx} className="list-disc pl-4 space-y-1">
                      {block.items.map((item, itemIdx) => (
                        <li key={itemIdx} className="text-ct-fg-secondary">
                          {renderInline(item)}
                        </li>
                      ))}
                    </ul>
                  );
                }
                return (
                  <p key={idx} className="text-ct-fg-secondary">
                    {renderInline(block.text)}
                  </p>
                );
              })
            ) : (
              <p className="text-ct-fg-muted">
                {t("updater.no_release_notes", { version: latest.version })}
              </p>
            )}
          </div>
        </div>

        {phase === "downloading" && (
          <div className="space-y-1.5 rounded-ct-lg border border-ct-accent-border bg-ct-accent-soft p-2.5">
            <div className="flex items-center justify-between text-[11px] text-ct-accent-fg">
              <span>{t("updater.downloading_label")}</span>
              <span className="font-mono">
                {progress && progress.total_bytes > 0
                  ? `${fmtSize(progress.downloaded_bytes)} / ${fmtSize(progress.total_bytes)} (${pct}%)`
                  : `${pct}%`}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-ct-subtle">
              <div
                style={{ width: `${pct}%` }}
                className="h-full rounded-full bg-ct-accent transition-[width] duration-150"
              />
            </div>
          </div>
        )}

        {isPortable && (
          <p className="text-[11px] text-ct-fg-muted leading-relaxed">
            {t("updater.portable_hint")}
          </p>
        )}

        {!isPortable && isMsi && (
          <p className="text-[11px] text-ct-fg-muted leading-relaxed">
            {t("updater.msi_hint")}
          </p>
        )}
      </div>
    </ActionModal>
  );
};
