import React, { useMemo, useState } from "react";
import { Copy } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import {
  IconButton,
  SegmentedControl,
  Select,
  useAlert,
  type ContextMenuEntry,
} from "@/shared/ui";
import { copyText } from "@/shared/utils/clipboard";
import type { McpActivityEntryDto } from "../api/mcpApi";

interface McpPayloadInspectorProps {
  entry: McpActivityEntryDto | null;
  splitSideBySide: boolean;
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

function formatRequestPayload(raw: string, mode: ViewMode): string {
  if (mode === "json" || !raw) return raw;
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export const McpPayloadInspector: React.FC<McpPayloadInspectorProps> = ({
  entry,
  splitSideBySide,
  onShowMenu,
}) => {
  const { t } = useI18n();
  const alert = useAlert();
  const [viewMode, setViewMode] = useState<ViewMode>("json");
  const [activePane, setActivePane] = useState<SinglePaneTab>("request");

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

  return (
    <div className="h-full flex flex-col min-h-0">
      {splitSideBySide ? (
        <div className="h-8 pb-1 grid grid-cols-2 items-center shrink-0 text-xs font-medium text-ct-fg-secondary">
          <div className="pr-2 flex items-center justify-between gap-2 min-w-0">
            <span className="truncate">{t("mcp.console_request")}</span>
            <IconButton
              size="xs"
              disabled={!requestText}
              onClick={() => void copyPayload(requestText)}
              title={t("mcp.ctx_copy_request")}
              icon={<Copy className="w-3.5 h-3.5" />}
            />
          </div>
          <div className="pl-2.5 flex items-center justify-between gap-2 min-w-0">
            <span className="truncate">{t("mcp.console_response")}</span>
            <div className="flex items-center gap-1.5 shrink-0">
              {viewSelect}
              <IconButton
                size="xs"
                disabled={!formattedResponse}
                onClick={() => void copyPayload(formattedResponse)}
                title={t("mcp.ctx_copy_response")}
                icon={<Copy className="w-3.5 h-3.5" />}
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="h-8 pb-1 flex items-center justify-between gap-2 shrink-0">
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
          <div className="flex items-center gap-1.5 shrink-0">
            {viewSelect}
            <IconButton
              size="xs"
              disabled={!(activePane === "request" ? requestText : formattedResponse)}
              onClick={() =>
                void copyPayload(activePane === "response" ? formattedResponse : requestText)
              }
              title={activePane === "response" ? t("mcp.ctx_copy_response") : t("mcp.ctx_copy_request")}
              icon={<Copy className="w-3.5 h-3.5" />}
            />
          </div>
        </div>
      )}

      {!entry ? (
        <div className="flex-1 min-h-0 flex items-center justify-center rounded-ct-sm border border-ct-border bg-ct-panel px-3 text-xs text-ct-fg-muted">
          {t("mcp.console_select_row_hint")}
        </div>
      ) : splitSideBySide ? (
        <div className="flex-1 min-h-0 grid grid-cols-2 divide-x divide-ct-border overflow-hidden rounded-ct-sm border border-ct-border bg-ct-panel">
          <pre
            onContextMenu={(e) => openPayloadMenu(e, requestText)}
            className="h-full min-h-0 overflow-auto p-2.5 text-[11px] font-mono text-ct-fg whitespace-pre-wrap break-words select-text"
          >
            {requestText}
          </pre>
          <pre
            onContextMenu={(e) => openPayloadMenu(e, formattedResponse)}
            className="h-full min-h-0 overflow-auto p-2.5 text-[11px] font-mono text-ct-fg whitespace-pre-wrap break-words select-text"
          >
            {formattedResponse}
          </pre>
        </div>
      ) : (
        <pre
          onContextMenu={(e) =>
            openPayloadMenu(e, activePane === "request" ? requestText : formattedResponse)
          }
          className="flex-1 min-h-0 overflow-auto p-2.5 text-[11px] font-mono text-ct-fg whitespace-pre-wrap break-words select-text rounded-ct-sm border border-ct-border bg-ct-panel"
        >
          {activePane === "request" ? requestText : formattedResponse}
        </pre>
      )}
    </div>
  );
};
