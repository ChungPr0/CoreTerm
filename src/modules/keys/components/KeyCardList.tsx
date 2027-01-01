import React from "react";
import { Check, Copy, Star, Trash2 } from "lucide-react";
import type { SshKeyDto } from "../types";
import { useI18n } from "@/shared/i18n";
import { Button, IconButton, PathDisplay } from "@/shared/ui";

interface KeyCardListProps {
  keys: SshKeyDto[];
  copiedId: string | null;
  onToggleDefault: (key: SshKeyDto) => void;
  onCopyPub: (key: SshKeyDto) => void;
  onRequestDelete: (key: SshKeyDto) => void;
}

export const KeyCardList: React.FC<KeyCardListProps> = ({
  keys,
  copiedId,
  onToggleDefault,
  onCopyPub,
  onRequestDelete,
}) => {
  const { t } = useI18n();

  return (
    <>
      <div className="flex items-center justify-between">
        <span className="font-semibold text-ct-fg-secondary">{t("vault.title")}</span>
        {keys.length > 0 && (
          <span className="px-2 py-0.5 rounded-full bg-ct-subtle text-[10px] font-mono text-ct-fg-secondary">
            {keys.length}
          </span>
        )}
      </div>

      <div className="space-y-2.5">
        {keys.length === 0 ? (
          <div className="py-6 text-center text-ct-fg-subtle">{t("vault.empty")}</div>
        ) : (
          keys.map((k) => (
            <div
              key={k.id}
              className="p-3 rounded-ct-lg bg-ct-panel border border-ct-border space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-ct-fg truncate">{k.name}</span>
                    <span className="px-1.5 py-0.5 rounded-ct-xs bg-ct-subtle text-[10px] font-mono text-ct-accent-fg">
                      {k.key_type}
                    </span>
                    {k.is_default && (
                      <span className="px-1.5 py-0.5 rounded-ct-xs bg-ct-success-soft text-ct-success-fg text-[10px] font-semibold">
                        {t("vault.default")}
                      </span>
                    )}
                    {!k.file_exists && (
                      <span className="px-1.5 py-0.5 rounded-ct-xs bg-ct-warning-soft text-ct-warning-fg text-[10px]">
                        {t("vault.file_missing")}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-ct-fg-muted font-mono truncate mt-0.5">
                    {k.fingerprint}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <IconButton
                    size="md"
                    tabIndex={0}
                    bordered
                    tone="success"
                    active={k.is_default}
                    title={t("vault.set_default")}
                    onClick={() => onToggleDefault(k)}
                    icon={<Star className="w-3.5 h-3.5 fill-current" />}
                  />

                  {k.public_key_content && (
                    <Button
                      variant="secondary"
                      size="sm"
                      instant
                      reserveLabels={[t("vault.copy_pub"), t("common.copied")]}
                      onClick={() => onCopyPub(k)}
                      leftIcon={
                        copiedId === k.id ? (
                          <Check className="w-3.5 h-3.5 text-ct-success-fg" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )
                      }
                    >
                      {copiedId === k.id ? t("common.copied") : t("vault.copy_pub")}
                    </Button>
                  )}
                </div>
              </div>

              <div className="pt-2 border-t border-ct-border-subtle flex items-center justify-between gap-2">
                <PathDisplay
                  path={k.private_key_path}
                  className="text-[10px] text-ct-fg-subtle flex-1"
                />

                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => onRequestDelete(k)}
                  title={t("common.delete")}
                  leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                  className="hover:border-ct-danger-border hover:bg-ct-danger-soft hover:text-ct-danger-fg text-ct-fg-muted"
                >
                  {t("common.delete")}
                </Button>
              </div>
            </div>
          ))
        )}
      </div>
    </>
  );
};
