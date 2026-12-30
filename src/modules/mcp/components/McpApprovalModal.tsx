import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AlertTriangle, Clock, Copy, EyeOff, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { Button, IconButton, ModalShell, useAlert } from "@/shared/ui";
import { copyText } from "@/shared/utils/clipboard";
import { mcpApi, type McpApprovalDecision, type McpApprovalRequestDto } from "../api/mcpApi";
import { useMcpEvents, useMcpStore } from "../hooks/useMcpStore";

const APPROVAL_TIMEOUT_MS = 120_000;
const QUEUE_SWITCH_GUARD_MS = 250;

interface McpApprovalModalProps {
  request: McpApprovalRequestDto | null;
  queueCount: number;
  onResolve: (requestId: string, decision: McpApprovalDecision) => Promise<void>;
}

interface McpApprovalCardProps {
  request: McpApprovalRequestDto;
  queueCount: number;
  onResolve: (requestId: string, decision: McpApprovalDecision) => Promise<void>;
  standalonePopup?: boolean;
}

const McpApprovalCard = React.forwardRef<HTMLDivElement, McpApprovalCardProps>(
  ({ request, queueCount, onResolve, standalonePopup = false }, ref) => {
    const { t } = useI18n();
    const alert = useAlert();
    const [submitting, setSubmitting] = useState(false);
    const [guardLocked, setGuardLocked] = useState(false);
    const [nowMs, setNowMs] = useState(() => Date.now());
    const prevRequestIdRef = useRef<string | null>(null);

    const requestId = request.request_id;

    useEffect(() => {
      const wasAnotherRequest =
        prevRequestIdRef.current !== null && prevRequestIdRef.current !== requestId;
      prevRequestIdRef.current = requestId;
      setSubmitting(false);
      setNowMs(Date.now());

      // Brief click guard when advancing to the next queued approval to prevent accidental double-approvals.
      let guardTimer: number | undefined;
      if (wasAnotherRequest) {
        setGuardLocked(true);
        guardTimer = window.setTimeout(() => setGuardLocked(false), QUEUE_SWITCH_GUARD_MS);
      } else {
        setGuardLocked(false);
      }

      const intervalId = window.setInterval(() => setNowMs(Date.now()), 1000);
      return () => {
        window.clearInterval(intervalId);
        if (guardTimer !== undefined) window.clearTimeout(guardTimer);
      };
    }, [requestId]);

    const actionsDisabled = submitting || guardLocked;
    const remainingSecs = Math.max(
      0,
      Math.ceil((request.created_at_ms + APPROVAL_TIMEOUT_MS - nowMs) / 1000)
    );
    const isUrgent = remainingSecs <= 20;

    const handleDecision = async (decision: McpApprovalDecision) => {
      if (actionsDisabled) return;
      setSubmitting(true);
      try {
        await onResolve(request.request_id, decision);
      } finally {
        setSubmitting(false);
      }
    };

    useEffect(() => {
      if (!standalonePopup) return;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape" && !actionsDisabled) {
          e.preventDefault();
          void handleDecision("deny");
        }
      };
      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    });

    const isDestructive = request.risk_level === "destructive";
    const isSensitive = request.risk_level === "sensitive_read";

    const title = isDestructive
      ? t("mcp.approval_title_destructive")
      : isSensitive
        ? t("mcp.approval_title_sensitive")
        : t("mcp.approval_title_default");

    const badgeTone = isDestructive
      ? "bg-ct-danger-soft border-ct-danger-border text-ct-danger-fg"
      : isSensitive
        ? "bg-ct-warning-soft border-ct-warning-border text-ct-warning-fg"
        : "bg-ct-accent-soft border-ct-accent-border text-ct-accent-fg";

    const icon = isDestructive ? (
      <AlertTriangle className="w-4 h-4" />
    ) : isSensitive ? (
      <EyeOff className="w-4 h-4" />
    ) : (
      <ShieldAlert className="w-4 h-4" />
    );

    const reasonText = request.reason?.trim() || "";

    const handleHeaderMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!standalonePopup || e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("button")) return;
      void getCurrentWindow().startDragging().catch(() => {});
    };

    return (
      <div
        ref={ref}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="mcp-approval-title"
        className={standalonePopup ? "w-full bg-ct-panel select-none" : undefined}
      >
        <div
          onMouseDown={handleHeaderMouseDown}
          className={`px-4 py-3 border-b border-ct-border flex items-center justify-between gap-3 ${
            standalonePopup ? "cursor-move" : ""
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-7 h-7 rounded-ct-md border flex items-center justify-center shrink-0 ${badgeTone}`}
            >
              {icon}
            </div>
            <div className="min-w-0">
              <h2 id="mcp-approval-title" className="text-xs font-semibold text-ct-fg truncate">
                {title}
              </h2>
              <p className="text-[11px] text-ct-fg-muted truncate">
                {t("mcp.approval_subtitle", {
                  client: request.client_name || "MCP Client",
                  tool: request.tool_name,
                })}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-ct-sm border text-[10px] font-mono tabular-nums ${
                isUrgent
                  ? "bg-ct-danger-soft border-ct-danger-border text-ct-danger-fg"
                  : "bg-ct-elevated border-ct-border text-ct-fg-muted"
              }`}
            >
              <Clock className="w-2.5 h-2.5" />
              {t("mcp.approval_timeout", { seconds: remainingSecs })}
            </span>
            {queueCount > 1 && (
              <span className="px-2 py-0.5 rounded-ct-sm bg-ct-warning-soft border border-ct-warning-border text-[10px] font-semibold text-ct-warning-fg">
                {t("mcp.approval_queue", { count: queueCount - 1 })}
              </span>
            )}
            <IconButton
              size="sm"
              disabled={actionsDisabled}
              onClick={() => {
                void handleDecision("deny");
              }}
              title={t("mcp.approval_deny")}
              icon={<X className="w-3.5 h-3.5" />}
            />
          </div>
        </div>

        <div className="p-4 space-y-3">
          {reasonText && (
            <div className="px-3 py-2 rounded-ct-md bg-ct-accent-soft border border-ct-accent-border space-y-0.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-ct-accent-fg">
                {t("mcp.approval_reason")}
              </div>
              <div className="text-xs text-ct-fg leading-relaxed break-words select-text">
                {reasonText}
              </div>
            </div>
          )}

          {request.host_label && (
            <div className="flex items-center justify-between text-xs px-3 py-1.5 rounded-ct-md bg-ct-elevated border border-ct-border">
              <span className="text-ct-fg-muted">
                {request.host_id?.startsWith("tab:")
                  ? t("mcp.approval_tab")
                  : t("mcp.approval_host")}
              </span>
              <span className="font-semibold text-ct-fg">{request.host_label}</span>
            </div>
          )}

          {request.summary.trim() &&
            request.summary.trim() !== request.detail.trim() && (
              <div className="text-xs font-medium text-ct-fg break-words">{request.summary}</div>
            )}

          <div className="rounded-ct-md border border-ct-border bg-ct-app overflow-hidden">
            <div className="h-7 px-2.5 border-b border-ct-border bg-ct-panel/60 flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-wider text-ct-fg-muted">
                {request.tool_name.replace(/^coreterm_/, "")}
              </span>
              <IconButton
                size="xs"
                instant
                onClick={async () => {
                  await copyText(request.detail);
                  alert.success(t("mcp.console_copied_payload"));
                }}
                title={t("common.copy")}
                icon={<Copy className="w-3 h-3" />}
              />
            </div>
            <pre
              className={`p-3 text-[11px] font-mono text-ct-fg-secondary overflow-auto whitespace-pre-wrap break-all select-text ${
                standalonePopup ? "max-h-44" : "max-h-56"
              }`}
            >
              {request.detail}
            </pre>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-ct-border bg-ct-elevated/40 flex flex-wrap items-center justify-end gap-2">
          <Button
            key={`${request.request_id}:deny`}
            variant="secondary"
            size="sm"
            disabled={actionsDisabled}
            className="!text-ct-danger-fg hover:!text-ct-danger-fg hover:!bg-ct-danger-soft hover:!border-ct-danger-border"
            onClick={() => void handleDecision("deny")}
          >
            {t("mcp.approval_deny")}
          </Button>

          {request.can_redact ? (
            <>
              <Button
                key={`${request.request_id}:raw`}
                variant="outline"
                size="sm"
                disabled={actionsDisabled}
                onClick={() => void handleDecision("allow_once")}
              >
                {t("mcp.approval_allow_raw")}
              </Button>
              <Button
                key={`${request.request_id}:redacted`}
                variant="primary"
                size="sm"
                disabled={actionsDisabled}
                leftIcon={<EyeOff className="w-3.5 h-3.5" />}
                onClick={() => void handleDecision("allow_redacted")}
              >
                {t("mcp.approval_allow_redacted")}
              </Button>
            </>
          ) : (
            <>
              {request.can_trust_session && (
                <Button
                  key={`${request.request_id}:session`}
                  variant="outline"
                  size="sm"
                  disabled={actionsDisabled}
                  leftIcon={<ShieldCheck className="w-3.5 h-3.5" />}
                  onClick={() => void handleDecision("allow_session_for_host")}
                >
                  {request.host_id?.startsWith("tab:")
                    ? t("mcp.approval_allow_tab_session")
                    : t("mcp.approval_allow_session")}
                </Button>
              )}
              <Button
                key={`${request.request_id}:once`}
                variant={isDestructive ? "danger" : "primary"}
                size="sm"
                disabled={actionsDisabled}
                onClick={() => void handleDecision("allow_once")}
              >
                {t("mcp.approval_allow_once")}
              </Button>
            </>
          )}
        </div>
      </div>
    );
  }
);
McpApprovalCard.displayName = "McpApprovalCard";

export const McpApprovalModal: React.FC<McpApprovalModalProps> = ({
  request,
  queueCount,
  onResolve,
}) => {
  if (!request) return null;

  return (
    <ModalShell
      isOpen={true}
      onClose={() => {
        void onResolve(request.request_id, "deny");
      }}
      closeOnBackdrop={false}
      zIndexClass="z-[95]"
      panelClassName="w-full max-w-lg bg-ct-panel border border-ct-border rounded-ct-xl shadow-ct-modal overflow-hidden"
    >
      <McpApprovalCard request={request} queueCount={queueCount} onResolve={onResolve} />
    </ModalShell>
  );
};

/** Standalone frameless popup rendered inside the compact `mcp-approval` window when CoreTerm is hidden in Tray. */
export const McpApprovalPopupApp: React.FC = () => {
  useMcpEvents();
  const pendingApprovals = useMcpStore((s) => s.pendingApprovals);
  const resolveApproval = useMcpStore((s) => s.resolveApproval);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const request = pendingApprovals[0] ?? null;

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!request || !el) return;

    const syncSizeAndShow = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h > 0) {
        void mcpApi.presentApprovalPopup(h).catch(() => {});
      }
    };

    syncSizeAndShow();
    const ro = new ResizeObserver(syncSizeAndShow);
    ro.observe(el);
    return () => ro.disconnect();
  }, [request]);

  if (!request) {
    return <div className="w-full h-full bg-ct-panel" />;
  }

  return (
    <div className="w-full bg-ct-panel overflow-hidden">
      <McpApprovalCard
        ref={cardRef}
        request={request}
        queueCount={pendingApprovals.length}
        onResolve={resolveApproval}
        standalonePopup={true}
      />
    </div>
  );
};
