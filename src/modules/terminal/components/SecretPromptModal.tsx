import React, { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { ActionModal, Checkbox, IconButton, Input, Switch, useAlert } from "@/shared/ui";
import { formatLocalizedError } from "@/shared/utils/formatError";
import { useTabsStore } from "@/modules/workspace";
import { sftpApi, type SftpAuthPromptEventDto } from "@/modules/sftp";
import { sessionApi } from "../api/sessionApi";
import type { SessionAuthPromptEventDto } from "../types";

interface SecretPromptModalProps {
  prompt: SessionAuthPromptEventDto | SftpAuthPromptEventDto | null;
  source: "pty" | "sftp";
  onClose: () => void;
  onAbortTab?: (tabId: string, source: "pty" | "sftp") => void;
  onCancelAutoReconnect?: (tabId: string) => void;
}

export const SecretPromptModal: React.FC<SecretPromptModalProps> = ({
  prompt,
  source,
  onClose,
  onAbortTab,
  onCancelAutoReconnect,
}) => {
  const { t } = useI18n();
  const alert = useAlert();
  const [secret, setSecret] = useState("");
  const [saveVault, setSaveVault] = useState(false);
  const [autoReconnect, setAutoReconnect] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastAlertKeyRef = useRef<string | null>(null);
  const alertRef = useRef(alert);
  const tRef = useRef(t);
  alertRef.current = alert;
  tRef.current = t;

  useEffect(() => {
    if (!prompt) {
      lastAlertKeyRef.current = null;
      return;
    }
    setSubmitting(false);
    setSecret("");
    setSaveVault(false);
    const existingTab = useTabsStore
      .getState()
      .tabs.find(
        (tab) => tab.tabId === prompt.tab_id || (prompt.host_id && tab.hostId === prompt.host_id)
      );
    setAutoReconnect(Boolean(existingTab?.autoReconnect));
    setShowSecret(false);
    const raf = window.requestAnimationFrame(() => inputRef.current?.focus());

    if (prompt.attempt > 1) {
      const alertKey = `${prompt.tab_id}:${source}:${prompt.attempt}:${prompt.prompt_type}`;
      if (lastAlertKeyRef.current !== alertKey) {
        lastAlertKeyRef.current = alertKey;
        alertRef.current.error(
          tRef.current(
            prompt.prompt_type === "KEY_PASSPHRASE"
              ? "auth.invalid_passphrase_retry"
              : "auth.invalid_password_retry"
          )
        );
      }
    }

    return () => window.cancelAnimationFrame(raf);
  }, [prompt, source]);

  if (!prompt) return null;

  const isPasswordPrompt = prompt.prompt_type === "PASSWORD";
  const isSudoPrompt = prompt.prompt_type === "SUDO_PASSWORD";
  const allowEmptySecret = isPasswordPrompt || isSudoPrompt;
  const canSaveToVault = !isSudoPrompt && (!isPasswordPrompt || secret.length > 0);

  const handleSubmit = async () => {
    if (!secret && !allowEmptySecret) return void alert.error(t("auth.secret_required"));
    setSubmitting(true);
    try {
      const nextSaveVault = canSaveToVault ? saveVault : false;
      const nextAutoReconnect = isPasswordPrompt && nextSaveVault ? autoReconnect : undefined;
      if (source === "sftp") {
        await sftpApi.sftpSubmitSecret(prompt.tab_id, secret, nextSaveVault, nextAutoReconnect);
      } else {
        await sessionApi.sessionSubmitSecret(prompt.tab_id, secret, nextSaveVault, nextAutoReconnect);
      }
      setSecret("");
      setSaveVault(false);
      setAutoReconnect(false);
      onClose();
    } catch (err) {
      alert.error(formatLocalizedError(err, t));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDismiss = () => {
    if (isSudoPrompt && source === "sftp") {
      void sftpApi.sftpCancelSudoPrompt(prompt.tab_id).catch(() => {});
      onClose();
      return;
    }
    onCancelAutoReconnect?.(prompt.tab_id);
    if (onAbortTab) {
      onAbortTab(prompt.tab_id, source);
    } else if (source === "sftp") {
      void sftpApi.sftpDisconnect(prompt.tab_id).catch(() => {});
    } else {
      void sessionApi.sessionWriteStdin(prompt.tab_id, [3]).catch(() => {});
    }
    onClose();
  };

  return (
    <ActionModal
      isOpen
      onClose={handleDismiss}
      busy={submitting}
      title={
        isSudoPrompt
          ? t("auth.title_sudo")
          : prompt.prompt_type === "KEY_PASSPHRASE"
            ? t("auth.title_passphrase")
            : t("auth.title_password")
      }
      subtitle={prompt.prompt_text || undefined}
      icon={<KeyRound className="h-4 w-4" />}
      iconTone="primary"
      size="sm"
      confirmLabel={t("auth.submit")}
      confirmVariant="primary"
      confirmIcon={<KeyRound className="h-3.5 w-3.5" />}
      cancelLabel={t("common.cancel")}
      onConfirm={handleSubmit}
    >
      <div className="rounded-ct-md border border-ct-border bg-ct-subtle p-3.5 space-y-3">
        <Input
          ref={inputRef}
          type={showSecret ? "text" : "password"}
          autoFocus
          label={allowEmptySecret ? t("auth.secret") : `${t("auth.secret")} *`}
          value={secret}
          onChange={(e) => {
            const next = e.target.value;
            setSecret(next);
            if (!next && isPasswordPrompt) {
              setSaveVault(false);
              setAutoReconnect(false);
            }
          }}
          rightIcon={
            <IconButton
              size="xs"
              tabIndex={-1}
              onClick={() => setShowSecret((v) => !v)}
              icon={showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            />
          }
        />

        {!isSudoPrompt && (
          <div
            className={`flex items-center justify-between gap-3 min-h-6 pt-1 whitespace-nowrap transition-opacity duration-150 ${
              canSaveToVault ? "opacity-100" : "opacity-40 pointer-events-none"
            }`}
          >
            <Checkbox
              checked={saveVault && canSaveToVault}
              onCheckedChange={(checked) => {
                setSaveVault(checked);
                if (!checked) setAutoReconnect(false);
              }}
              label={t("auth.save_vault")}
            />

            {isPasswordPrompt && (
              <div
                className={`flex items-center shrink-0 transition-opacity duration-150 ${
                  saveVault && canSaveToVault ? "opacity-100" : "opacity-0 pointer-events-none"
                }`}
              >
                <Switch
                  disabled={!saveVault || !canSaveToVault}
                  checked={autoReconnect && saveVault && canSaveToVault}
                  onChange={(checked) => setAutoReconnect(checked)}
                  label={t("session.auto_reconnect")}
                />
              </div>
            )}
          </div>
        )}
        {isSudoPrompt && (
          <p className="text-[11px] text-ct-fg-muted leading-relaxed">
            {t("auth.sudo_ram_notice")}
          </p>
        )}
      </div>
    </ActionModal>
  );
};
