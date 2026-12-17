import React from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Pause,
  Play,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { Button, IconButton } from "@/shared/ui";
import type { SftpTransferJobDto, SftpTransferStatus } from "../types";
import {
  formatLocalizedError,
  isSftpPermissionDeniedError,
} from "@/shared/utils/formatError";
import { fmtSize, fmtSpeed } from "@/shared/utils/formatters";

interface TransferQueueProps {
  jobs: SftpTransferJobDto[];
  expanded: boolean;
  onToggleExpand: () => void;
  onPause: (jobId: string) => void;
  onResume: (jobId: string) => void;
  onRetrySudo?: (jobId: string) => void;
  onCancel: (jobId: string) => void;
  onClearFinished: () => void;
  onContextMenuQueue?: (
    job: SftpTransferJobDto | null,
    hasFinished: boolean,
    e: React.MouseEvent
  ) => void;
}

const STATUS_META: Record<SftpTransferStatus, { key: string; cls: string }> = {
  QUEUED: { key: "sftp.status_queued", cls: "text-ct-fg-muted bg-ct-subtle" },
  RUNNING: { key: "sftp.status_running", cls: "text-ct-accent-fg bg-ct-accent-soft" },
  PAUSED: { key: "sftp.status_paused", cls: "text-ct-warning-fg bg-ct-warning-soft" },
  COMPLETED: {
    key: "sftp.status_completed",
    cls: "text-ct-success-fg bg-ct-success-soft",
  },
  FAILED: { key: "sftp.status_failed", cls: "text-ct-danger-fg bg-ct-danger-soft" },
  CANCELLED: { key: "sftp.status_cancelled", cls: "text-ct-fg-muted bg-ct-subtle" },
  SKIPPED: { key: "sftp.status_skipped", cls: "text-ct-fg-muted bg-ct-subtle" },
};

const ACTIVE_STATUSES = new Set<SftpTransferStatus>(["QUEUED", "RUNNING", "PAUSED"]);

export const TransferQueue: React.FC<TransferQueueProps> = ({
  jobs,
  expanded,
  onToggleExpand,
  onPause,
  onResume,
  onRetrySudo,
  onCancel,
  onClearFinished,
  onContextMenuQueue,
}) => {
  const { t } = useI18n();
  const activeCount = jobs.filter((j) => ACTIVE_STATUSES.has(j.status)).length;
  const hasFinished = jobs.some((j) => !ACTIVE_STATUSES.has(j.status));

  return (
    <div
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onContextMenuQueue?.(null, hasFinished, e);
      }}
      className="shrink-0 select-none border-t border-ct-border bg-ct-panel"
    >
      <div
        onClick={onToggleExpand}
        className="flex h-7 cursor-pointer select-none items-center justify-between px-3 text-xs text-ct-fg-secondary hover:bg-ct-hover"
      >
        <div className="flex items-center gap-2">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          <span className="font-medium text-ct-fg">{t("sftp.queue_title")}</span>
          <span className="rounded-ct-xs bg-ct-subtle border border-ct-border-subtle px-1.5 py-0.5 text-[10px] text-ct-fg-muted">
            {activeCount > 0 ? `${activeCount} / ${jobs.length}` : jobs.length}
          </span>
        </div>

        {hasFinished && (
          <Button
            variant="ghost"
            size="xs"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              onClearFinished();
            }}
            leftIcon={<Trash2 className="h-3 w-3" />}
          >
            {t("sftp.queue_clear")}
          </Button>
        )}
      </div>

      {expanded && (
        <div className="max-h-40 overflow-y-auto border-t border-ct-border-subtle pl-3 pr-[7px] py-1.5 bg-ct-surface">
          {jobs.length === 0 ? (
            <div className="py-2 text-center text-[11px] text-ct-fg-muted">
              {t("sftp.queue_empty")}
            </div>
          ) : (
            <div className="space-y-1.5">
              {jobs.map((job) => {
                const pct =
                  job.total_bytes > 0
                    ? Math.min(
                        100,
                        Math.round((job.transferred_bytes / job.total_bytes) * 100)
                      )
                    : job.status === "COMPLETED"
                      ? 100
                      : 0;
                const meta = STATUS_META[job.status];
                const speed = job.status === "RUNNING" ? fmtSpeed(job.speed_bps) : "";
                const errHint = job.error_message
                  ? formatLocalizedError(job.error_message, t)
                  : undefined;
                const canPause = job.status === "RUNNING" || job.status === "QUEUED";
                const canResume = job.status === "PAUSED";
                const canRetrySudo =
                  Boolean(onRetrySudo) &&
                  job.status === "FAILED" &&
                  isSftpPermissionDeniedError(job.error_message);
                const canCancel = ACTIVE_STATUSES.has(job.status);

                return (
                  <div
                    key={job.job_id}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onContextMenuQueue?.(job, hasFinished, e);
                    }}
                    className="flex items-center gap-2.5 rounded-ct-sm border border-ct-border bg-ct-panel px-2.5 py-1.5 text-xs"
                  >
                    <span
                      className={`shrink-0 rounded-ct-xs p-1 ${
                        job.direction === "UPLOAD"
                          ? "bg-ct-accent-soft text-ct-accent-fg"
                          : "bg-ct-success-soft text-ct-success-fg"
                      }`}
                    >
                      {job.direction === "UPLOAD" ? (
                        <ArrowUp className="h-3 w-3" />
                      ) : (
                        <ArrowDown className="h-3 w-3" />
                      )}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="truncate font-medium text-ct-fg"
                          data-tooltip={`${job.source_path} -> ${job.dest_path}`}
                        >
                          {job.file_name}
                        </span>
                        <div className="flex shrink-0 items-center gap-2 text-[11px] text-ct-fg-muted whitespace-nowrap">
                          <span>
                            {fmtSize(job.transferred_bytes)} / {fmtSize(job.total_bytes)}
                          </span>
                          {speed && <span className="text-ct-accent-fg">{speed}</span>}
                        </div>
                      </div>
                      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-ct-border">
                        <div
                          className={`h-full transition-all ${
                            job.status === "FAILED"
                              ? "bg-ct-danger"
                              : job.status === "COMPLETED"
                                ? "bg-ct-success"
                                : "bg-ct-accent"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>

                    <span
                      className={`shrink-0 whitespace-nowrap rounded-ct-xs px-1.5 py-0.5 text-[10px] font-medium ${meta.cls}`}
                      data-tooltip={errHint || undefined}
                    >
                      {t(meta.key)}
                    </span>

                    <div className="flex shrink-0 items-center gap-1">
                      {canPause && (
                        <IconButton
                          size="xs"
                          onClick={() => onPause(job.job_id)}
                          title={t("sftp.queue_pause")}
                          icon={<Pause className="h-3 w-3" />}
                        />
                      )}
                      {canResume && (
                        <IconButton
                          size="xs"
                          tone="success"
                          onClick={() => onResume(job.job_id)}
                          title={t("sftp.queue_resume")}
                          icon={<Play className="h-3 w-3" />}
                        />
                      )}
                      {canRetrySudo && onRetrySudo && (
                        <IconButton
                          size="xs"
                          tone="warning"
                          onClick={() => onRetrySudo(job.job_id)}
                          title={t("sftp.retry_as_sudo")}
                          icon={<ShieldAlert className="h-3 w-3 text-ct-warning-fg" />}
                        />
                      )}
                      {canCancel && (
                        <IconButton
                          size="xs"
                          tone="danger"
                          onClick={() => onCancel(job.job_id)}
                          title={t("sftp.queue_cancel")}
                          icon={<X className="h-3 w-3" />}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
