import React from "react";
import { AlertCircle, RotateCw } from "lucide-react";
import { UI_Z_INDEX } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import { Button } from "./Button";

export interface ReconnectBannerProps {
  isDisconnected: boolean;
  isConnecting: boolean;
  isAutoReconnect?: boolean;
  onReconnect: () => void | Promise<void>;
  onContextMenu?: (e: React.MouseEvent) => void;
  className?: string;
}

export const ReconnectBanner: React.FC<ReconnectBannerProps> = ({
  isDisconnected,
  isConnecting,
  isAutoReconnect = false,
  onReconnect,
  onContextMenu,
  className = "",
}) => {
  const { t } = useI18n();

  if (!isDisconnected && !isConnecting) return null;

  return (
    <div
      onContextMenu={onContextMenu}
      className={`absolute bottom-3 right-4 ${UI_Z_INDEX.overlay} h-8 rounded-ct-md bg-ct-elevated/95 backdrop-blur-md shadow-ct-popover flex items-center overflow-hidden text-xs select-none transition-all duration-300 ease-in-out border ${
        isConnecting ? "border-ct-accent-border" : "border-ct-danger-border"
      } ${className}`}
    >
      {isConnecting ? (
        <div className="h-full px-3 font-medium flex items-center gap-1.5 bg-ct-accent-soft text-ct-accent-fg whitespace-nowrap">
          <RotateCw className="w-3.5 h-3.5 shrink-0 animate-spin" />
          <span>{`${t("status.connecting")}...`}</span>
        </div>
      ) : (
        <>
          <div className="h-full flex items-center gap-1.5 text-ct-danger-fg px-3 whitespace-nowrap">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="font-medium">{t("status.disconnected")}</span>
          </div>

          {!isAutoReconnect && (
            <Button
              variant="ghost"
              size="md"
              tabIndex={-1}
              onClick={onReconnect}
              leftIcon={<RotateCw className="w-3.5 h-3.5" />}
              className="rounded-none border-0 border-l border-ct-danger-border bg-ct-danger-soft hover:bg-ct-danger-soft-hover active:bg-ct-danger-soft-hover text-ct-danger-fg hover:text-ct-danger-fg"
            >
              {t("session.reconnect")}
            </Button>
          )}
        </>
      )}
    </div>
  );
};
