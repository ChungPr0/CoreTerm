import React, { useMemo, useRef, useState } from "react";
import { Copy } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import {
  SegmentedControl,
  Select,
  SplitDivider,
  useAlert,
  type ContextMenuEntry,
} from "@/shared/ui";
import { copyText } from "@/shared/utils/clipboard";
import type { McpActivityEntryDto } from "../api/mcpApi";
import { buildMcpSplitDividerMenu } from "../menus/mcpMenus";

const MIN_PAYLOAD_SPLIT_RATIO = 0.2;
const DEFAULT_PAYLOAD_SPLIT_RATIO = 0.5;
const MAX_PAYLOAD_SPLIT_RATIO = 0.8;
const STORAGE_PAYLOAD_SPLIT_RATIO = "coreterm.mcp.payloadSplitRatio";

function readStoredPayloadSplitRatio(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_PAYLOAD_SPLIT_RATIO);
    if (!raw) return DEFAULT_PAYLOAD_SPLIT_RATIO;
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_PAYLOAD_SPLIT_RATIO;
    return Math.min(MAX_PAYLOAD_SPLIT_RATIO, Math.max(MIN_PAYLOAD_SPLIT_RATIO, parsed));
  } catch {
    return DEFAULT_PAYLOAD_SPLIT_RATIO;
  }
}

function writeStoredPayloadSplitRatio(value: number): void {
  try {
    window.localStorage.setItem(STORAGE_PAYLOAD_SPLIT_RATIO, String(Math.round(value * 1000) / 1000));
  } catch {}
}

interface McpPayloadInspectorProps {
  entry: McpActivityEntryDto | null;
  splitSideBySide: boolean;
  onToggleSplit?: () => void;
  onShowMenu?: (x: number, y: number, items: ContextMenuEntry[]) => void;
}

type ViewMode = "formatted" | "json";
type SinglePaneTab = "request" | "response";

function formatResponsePayload(entry: McpActivityEntryDto, mode: ViewMode): string {
  const raw = entry.response_json || "";
  if (mode === "json" || !raw) return raw;

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      typeof parsed.exit_code === "number" &&
      (typeof parsed.stdout === "string" || typeof parsed.stderr === "string")
    ) {
      const parts: string[] = [`exit_code: ${parsed.exit_code}`];
      if (typeof parsed.stdout === "string" && parsed.stdout.length > 0) {
        parts.push(parsed.stdout.trimEnd());
      }
      if (typeof parsed.stderr === "string" && parsed.stderr.length > 0) {
        parts.push(parsed.stderr.trimEnd());
      }
      return parts.join("\n\n");
    }
    if (typeof parsed.content === "string" && typeof parsed.path === "string") {
      return parsed.content;
    }
    if (Array.isArray(parsed.lines)) {
      const sel =
        typeof parsed.selected_text === "string" && parsed.selected_text
          ? `${parsed.selected_text}\n\n`
          : "";
      return `${sel}${parsed.lines.map(String).join("\n")}`;
    }
    return JSON.stringify(parsed, null, 2);
  } catch {
    return raw;
  }
}

const REQUEST_BODY_KEYS = new Set(["command", "content", "input"]);

export function formatRequestPayload(raw: string, mode: ViewMode): string {
  if (mode === "json" || !raw) return raw;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return JSON.stringify(parsed, null, 2);
    }
    const entries = Object.entries(parsed as Record<string, unknown>);
    if (entries.length === 0) return "{}";

    const headers: string[] = [];
    const blocks: string[] = [];
    for (const [key, value] of entries) {
      if (typeof value === "string" && (REQUEST_BODY_KEYS.has(key) || value.includes("\n"))) {
        blocks.push(`${key}:\n${value}`);
      } else if (typeof value === "string") {
        headers.push(`${key}: ${value}`);
      } else if (value === null || typeof value !== "object") {
        headers.push(`${key}: ${String(value)}`);
      } else {
        headers.push(`${key}: ${JSON.stringify(value)}`);
      }
    }

    const sections: string[] = [];
    if (headers.length > 0) sections.push(headers.join("\n"));
    if (blocks.length > 0) sections.push(blocks.join("\n\n"));
    return sections.join("\n\n");
  } catch {
    return raw;
  }
}

export const McpPayloadInspector: React.FC<McpPayloadInspectorProps> = ({
  entry,
  splitSideBySide,
  onToggleSplit,
  onShowMenu,
}) => {
  const { t } = useI18n();
  const alert = useAlert();
  const [viewMode, setViewMode] = useState<ViewMode>("json");
  const [activePane, setActivePane] = useState<SinglePaneTab>("request");
  const [payloadSplitRatio, setPayloadSplitRatio] = useState(readStoredPayloadSplitRatio);
  const splitBoxRef = useRef<HTMLDivElement | null>(null);

  const resetPayloadSplit = () => {
    setPayloadSplitRatio(DEFAULT_PAYLOAD_SPLIT_RATIO);
    writeStoredPayloadSplitRatio(DEFAULT_PAYLOAD_SPLIT_RATIO);
  };

  const formattedResponse = useMemo(
    () => (entry ? formatResponsePayload(entry, viewMode) : ""),
    [entry, viewMode]
  );
  const requestText = useMemo(
    () => (entry ? formatRequestPayload(entry.request_json || "", viewMode) : ""),
    [entry, viewMode]
  );

  const copyPayload = async (text: string) => {
    if (!text) return;
    await copyText(text);
    alert.success(t("mcp.console_copied_payload"));
  };

  const openPayloadMenu = (e: React.MouseEvent, targetText: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (!onShowMenu || !entry) return;
    const selected = window.getSelection()?.toString() || "";
    const items: ContextMenuEntry[] = [];
    if (selected) {
      items.push({
        id: "mcp-copy-selection",
        label: t("common.copy"),
        icon: <Copy className="w-3.5 h-3.5" />,
        onSelect: () => void copyPayload(selected),
      });
    }
    items.push(
      {
        id: "mcp-copy-request",
        label: t("mcp.ctx_copy_request"),
        icon: <Copy className="w-3.5 h-3.5" />,
        disabled: !requestText,
        onSelect: () => void copyPayload(requestText),
      },
      {
        id: "mcp-copy-response",
        label: t("mcp.ctx_copy_response"),
        icon: <Copy className="w-3.5 h-3.5" />,
        disabled: !formattedResponse,
        onSelect: () => void copyPayload(formattedResponse),
      }
    );
    if (!selected && targetText && targetText !== requestText && targetText !== formattedResponse) {
      items.unshift({
        id: "mcp-copy-target",
        label: t("common.copy"),
        icon: <Copy className="w-3.5 h-3.5" />,
        onSelect: () => void copyPayload(targetText),
      });
    }
    onShowMenu(e.clientX, e.clientY, items);
  };

  const viewSelect = (
    <Select
      selectSize="sm"
      value={viewMode}
      onChange={(e) => setViewMode(e.target.value as ViewMode)}
      options={[
        { value: "json", label: t("mcp.console_view_json") },
        { value: "formatted", label: t("mcp.console_view_formatted") },
      ]}
      containerClassName="w-28 shrink-0"
    />
  );

  const splitPct = Math.round(payloadSplitRatio * 1000) / 10;

  if (splitSideBySide) {
    return (
      <div ref={splitBoxRef} className="h-full flex min-h-0 bg-ct-panel">
        <div
          style={{ width: `${splitPct}%` }}
          className="flex min-h-0 min-w-0 shrink-0 flex-col overflow-hidden"
        >
          <div className="h-8 px-2.5 border-b border-ct-border bg-ct-panel/40 flex items-center shrink-0 text-xs font-medium text-ct-fg-secondary">
            <span className="truncate">{t("mcp.console_request")}</span>
          </div>
          {entry ? (
            <pre
              onContextMenu={(e) => openPayloadMenu(e, requestText)}
              className="flex-1 min-h-0 overflow-auto p-2.5 text-[11px] font-mono text-ct-fg whitespace-pre-wrap break-words select-text"
            >
              {requestText}
            </pre>
          ) : (
            <div className="flex-1 min-h-0 flex items-center justify-center px-3 text-xs text-ct-fg-muted">
              {t("mcp.console_select_row_hint")}
            </div>
          )}
        </div>

        <SplitDivider
          orientation="vertical"
          onDragStart={() => {
            const box = splitBoxRef.current;
            if (!box) return;
            return (ev) => {
              const rect = box.getBoundingClientRect();
              if (rect.width <= 0) return;
              const clamped = Math.min(
                MAX_PAYLOAD_SPLIT_RATIO,
                Math.max(MIN_PAYLOAD_SPLIT_RATIO, (ev.clientX - rect.left) / rect.width)
              );
              setPayloadSplitRatio(clamped);
              writeStoredPayloadSplitRatio(clamped);
            };
          }}
          onReset={resetPayloadSplit}
          onContextMenu={
            onShowMenu
              ? (e) =>
                  onShowMenu(
                    e.clientX,
                    e.clientY,
                    buildMcpSplitDividerMenu({
                      t,
                      onResetSplit: resetPayloadSplit,
                      splitSideBySide,
                      onToggleSplit,
                    })
                  )
              : undefined
          }
        />

        <div className="flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden">
          <div className="h-8 px-2.5 border-b border-ct-border bg-ct-panel/40 flex items-center justify-between gap-2 shrink-0 text-xs font-medium text-ct-fg-secondary">
            <span className="truncate">{t("mcp.console_response")}</span>
            <div className="flex items-center gap-1.5 shrink-0">{viewSelect}</div>
          </div>
          {entry ? (
            <pre
              onContextMenu={(e) => openPayloadMenu(e, formattedResponse)}
              className="flex-1 min-h-0 overflow-auto p-2.5 text-[11px] font-mono text-ct-fg whitespace-pre-wrap break-words select-text"
            >
              {formattedResponse}
            </pre>
          ) : (
            <div className="flex-1 min-h-0 flex items-center justify-center px-3 text-xs text-ct-fg-muted">
              {t("mcp.console_select_row_hint")}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col min-h-0 bg-ct-panel">
      <div className="h-8 px-2.5 border-b border-ct-border bg-ct-panel/40 flex items-center justify-between gap-2 shrink-0">
        <SegmentedControl
          size="sm"
          fullWidth={false}
          value={activePane}
          onChange={(v) => setActivePane(v as SinglePaneTab)}
          options={[
            { value: "request", label: t("mcp.console_request") },
            { value: "response", label: t("mcp.console_response") },
          ]}
        />
        <div className="flex items-center gap-1.5 shrink-0">{viewSelect}</div>
      </div>

      {!entry ? (
        <div className="flex-1 min-h-0 flex items-center justify-center px-3 text-xs text-ct-fg-muted">
          {t("mcp.console_select_row_hint")}
        </div>
      ) : (
        <pre
          onContextMenu={(e) =>
            openPayloadMenu(e, activePane === "request" ? requestText : formattedResponse)
          }
          className="flex-1 min-h-0 overflow-auto p-2.5 text-[11px] font-mono text-ct-fg whitespace-pre-wrap break-words select-text"
        >
          {activePane === "request" ? requestText : formattedResponse}
        </pre>
      )}
    </div>
  );
};
