import React, { useCallback, useMemo, useState } from "react";
import {
  AlertTriangle,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { Button, IconButton, Switch } from "@/shared/ui";
import { hostsApi } from "../api/hostsApi";
import type { PortProbeResultDto } from "../types";
import { buildForwardConflictMap } from "../utils/portForwardValidation";
import type { DraftPortForward } from "./hostFormTypes";

interface HostPortForwardSectionProps {
  forwards: DraftPortForward[];
  onToggleRule: (idx: number) => void;
  onRequestDeleteRule: (idx: number) => void;
  onOpenAddRule: () => void;
  onOpenEditRule: (idx: number) => void;
}

export const HostPortForwardSection: React.FC<HostPortForwardSectionProps> = ({
  forwards,
  onToggleRule,
  onRequestDeleteRule,
  onOpenAddRule,
  onOpenEditRule,
}) => {
  const { t } = useI18n();

  const [probedStatuses, setProbedStatuses] = useState<Record<number, PortProbeResultDto>>({});
  const [isProbingAll, setIsProbingAll] = useState(false);

  const listConflictMap = useMemo(() => buildForwardConflictMap(forwards), [forwards]);

  const handleProbeAll = useCallback(async () => {
    setIsProbingAll(true);
    try {
      const probeMap: Record<number, PortProbeResultDto> = {};
      for (let i = 0; i < forwards.length; i++) {
        const r = forwards[i];
        if (r.forward_type === "REMOTE") continue;
        const res = await hostsApi
          .portCheckAvailable(r.bind_address, r.bind_port)
          .catch(() => null);
        if (res) probeMap[i] = res;
      }
      setProbedStatuses(probeMap);
    } finally {
      setIsProbingAll(false);
    }
  }, [forwards]);

  return (
    <div className="p-3.5 rounded-ct-lg bg-ct-panel border border-ct-border space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-ct-fg font-semibold text-sm whitespace-nowrap">
          <Network className="w-4 h-4 text-ct-success-fg shrink-0" />
          <span>{t("forward.title")}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {forwards.length > 0 && (
            <Button
              variant="ghost"
              size="xs"
              type="button"
              onClick={handleProbeAll}
              loading={isProbingAll}
              title={t("forward.check_all")}
              leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
              className="text-ct-accent-fg hover:text-ct-accent-fg"
            >
              {t("forward.check_all")}
            </Button>
          )}

          <Button
            variant="outline"
            size="sm"
            type="button"
            onClick={onOpenAddRule}
            leftIcon={<Plus className="w-3.5 h-3.5 text-ct-success-fg" />}
            className="text-ct-success-fg hover:text-ct-success-fg border-ct-border"
          >
            {t("forward.add")}
          </Button>
        </div>
      </div>

      {forwards.length === 0 ? (
        <div className="py-5 px-3 rounded-ct-lg border border-dashed border-ct-border flex flex-col items-center justify-center text-center text-ct-fg-subtle space-y-2 bg-ct-surface">
          <Network className="w-7 h-7 text-ct-fg-subtle stroke-[1.5]" />
          <p className="text-xs text-ct-fg-muted">{t("forward.empty")}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {forwards.map((pf, idx) => {
            const conflictWith = listConflictMap.get(idx);
            const probeInfo = probedStatuses[idx];

            return (
              <div
                key={pf.id ?? idx}
                className={`p-2.5 rounded-ct-lg border transition-all ${
                  conflictWith
                    ? "bg-ct-danger-soft border-ct-danger-border"
                    : "bg-ct-surface border-ct-border hover:border-ct-border-strong"
                } flex flex-col gap-1.5`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Switch
                      size="sm"
                      checked={pf.is_enabled}
                      onChange={() => onToggleRule(idx)}
                      aria-label={t("forward.enabled")}
                    />

                    <span
                      className={`px-1.5 py-0.5 rounded-ct-xs text-[10px] font-mono uppercase font-semibold border shrink-0 ${
                        pf.forward_type === "LOCAL"
                          ? "bg-ct-success-soft text-ct-success-fg border-ct-success-border"
                          : pf.forward_type === "REMOTE"
                          ? "bg-ct-purple-soft text-ct-purple-fg border-ct-purple-border"
                          : "bg-ct-warning-soft text-ct-warning-fg border-ct-warning-border"
                      }`}
                    >
                      {pf.forward_type}
                    </span>

                    <div className="flex items-center gap-2 truncate text-xs">
                      <span className="font-medium text-ct-fg truncate">{pf.label}</span>
                      <span className="text-ct-fg-muted font-mono text-[11px] truncate">
                        {pf.bind_address}:{pf.bind_port}
                        {pf.forward_type !== "DYNAMIC"
                          ? ` → ${pf.target_host}:${pf.target_port}`
                          : " (SOCKS5)"}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {probeInfo && pf.forward_type !== "REMOTE" && (
                      <span
                        className="flex items-center gap-1 text-[11px] mr-1.5"
                        data-tooltip={
                          probeInfo.status === "AVAILABLE"
                            ? t("forward.port_available", { port: pf.bind_port })
                            : probeInfo.status === "SHARED_WITH_ACTIVE_TAB"
                            ? t("forward.port_active_tab", { port: pf.bind_port })
                            : probeInfo.conflicting_process_name
                            ? t("forward.port_occupied", {
                                port: pf.bind_port,
                                process: probeInfo.conflicting_process_name,
                                pid: probeInfo.conflicting_pid ?? "",
                              })
                            : t("forward.port_occupied_unknown", { port: pf.bind_port })
                        }
                      >
                        <span
                          className={`w-2 h-2 rounded-full ${
                            probeInfo.status === "AVAILABLE"
                              ? "bg-ct-success animate-pulse"
                              : probeInfo.status === "SHARED_WITH_ACTIVE_TAB"
                              ? "bg-ct-accent"
                              : "bg-ct-danger"
                          }`}
                        />
                      </span>
                    )}

                    <IconButton
                      size="sm"
                      tabIndex={0}
                      title={t("forward.edit")}
                      onClick={() => onOpenEditRule(idx)}
                      icon={<Pencil className="w-3.5 h-3.5" />}
                    />

                    <IconButton
                      size="sm"
                      tabIndex={0}
                      tone="danger"
                      title={t("common.delete")}
                      onClick={() => onRequestDeleteRule(idx)}
                      icon={<Trash2 className="w-3.5 h-3.5" />}
                    />
                  </div>
                </div>

                {conflictWith && pf.is_enabled && (
                  <div className="flex items-center gap-1.5 text-[11px] text-ct-danger-fg pl-8">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {t("forward.duplicate_port_warning", {
                        port: pf.bind_port,
                        name: conflictWith,
                      })}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
