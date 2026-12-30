import React, { useEffect, useState } from "react";
import {
  FolderOpen,
  Pencil,
  Plus,
  Save,
  Terminal as TerminalIcon,
  Trash2,
} from "lucide-react";
import type { ShellProfile } from "@/shared/types/ipc";
import {
  ActionModal,
  Button,
  IconButton,
  Input,
  ShellIcon,
  useAlert,
} from "@/shared/ui";
import { useI18n } from "@/shared/i18n";
import { sessionApi } from "@/modules/terminal/api/sessionApi";
import {
  formatShellArgs,
  makeCustomShell,
  parseShellArgs,
  shellNameFromPath,
} from "@/modules/terminal/hooks/useShellsStore";
import { SettingsCard } from "./SettingsPrimitives";

interface CustomShellsSectionProps {
  customShells: ShellProfile[];
  effectiveDefaultShellId?: string;
  onSelectDefault?: (shell: ShellProfile) => void;
  onChange: (next: ShellProfile[]) => void;
  onFirstAdd?: (profile: ShellProfile) => void;
  onRequestDelete?: (shell: ShellProfile) => void;
  onEditorOpenChange?: (open: boolean) => void;
}

export const CustomShellsSection: React.FC<CustomShellsSectionProps> = ({
  customShells,
  effectiveDefaultShellId,
  onSelectDefault,
  onChange,
  onFirstAdd,
  onRequestDelete,
  onEditorOpenChange,
}) => {
  const { t } = useI18n();
  const alert = useAlert();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [name, setName] = useState("");
  const [executable, setExecutable] = useState("");
  const [argsText, setArgsText] = useState("");
  const [validating, setValidating] = useState(false);

  const isEditorOpen = isAdding || editingId !== null;

  useEffect(() => {
    onEditorOpenChange?.(isEditorOpen);
    return () => onEditorOpenChange?.(false);
  }, [isEditorOpen, onEditorOpenChange]);

  const resetEditor = () => {
    if (validating) return;
    setIsAdding(false);
    setEditingId(null);
    setName("");
    setExecutable("");
    setArgsText("");
  };

  useEffect(() => {
    if (editingId && !customShells.some((s) => s.id === editingId)) {
      setIsAdding(false);
      setEditingId(null);
      setName("");
      setExecutable("");
      setArgsText("");
    }
  }, [customShells, editingId]);

  const openAdd = () => {
    setEditingId(null);
    setName("");
    setExecutable("");
    setArgsText("");
    setIsAdding(true);
  };

  const openEdit = (shell: ShellProfile) => {
    setIsAdding(false);
    setEditingId(shell.id);
    setName(shell.name);
    setExecutable(shell.executable);
    setArgsText(formatShellArgs(shell.args));
  };

  const pickExe = async () => {
    try {
      const picked = await sessionApi.pickShellExe(executable.trim() || undefined, {
        executable: t("settings.file_filter_exe"),
        allFiles: t("settings.file_filter_all"),
      });
      if (!picked) return;
      setExecutable(picked);
      if (!name.trim()) {
        setName(shellNameFromPath(picked, t("settings.custom_shell_fallback")));
      }
    } catch {}
  };

  const saveShell = async () => {
    const trimmedExe = executable.trim().replace(/^"+|"+$/g, "");
    const trimmedName = name.trim();
    if (!trimmedName) {
      alert.error(t("settings.shell_name_req"));
      return;
    }
    if (!trimmedExe) {
      alert.error(t("settings.shell_path_req"));
      return;
    }

    setValidating(true);
    try {
      const resolved = await sessionApi.checkShellExe(trimmedExe);
      if (!resolved) {
        alert.error(t("settings.shell_path_invalid"));
        return;
      }

      const nextProfile = makeCustomShell({
        id: editingId ?? undefined,
        name: trimmedName,
        executable: resolved,
        args: parseShellArgs(argsText),
      });

      const nextList =
        editingId !== null
          ? customShells.map((s) => (s.id === editingId ? nextProfile : s))
          : [...customShells, nextProfile];
      onChange(nextList);
      if (editingId === null) {
        onFirstAdd?.(nextProfile);
      }
      setIsAdding(false);
      setEditingId(null);
      setName("");
      setExecutable("");
      setArgsText("");
    } catch {
      alert.error(t("settings.shell_path_invalid"));
    } finally {
      setValidating(false);
    }
  };

  return (
    <>
      <SettingsCard
        title={t("settings.custom_shells")}
        headerAction={
          <Button
            variant="outline"
            size="xs"
            instant
            onClick={openAdd}
            leftIcon={<Plus className="w-3 h-3" />}
          >
            {t("settings.shell_add")}
          </Button>
        }
      >
        {customShells.length === 0 ? (
          <div className="px-4 py-4 text-center text-[11px] text-ct-fg-subtle space-y-0.5">
            <div>{t("settings.custom_shells_empty")}</div>
            <div>{t("settings.custom_shells_hint")}</div>
          </div>
        ) : (
          customShells.map((shell) => {
            const isDefault = shell.id === effectiveDefaultShellId;
            const argsPreview = formatShellArgs(shell.args);
            const detail = argsPreview
              ? `${shell.executable} ${argsPreview}`
              : shell.executable;
            return (
              <div
                key={shell.id}
                className="flex h-[52px] items-center justify-between gap-3 px-4"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <ShellIcon profile={shell} />
                  <div className="min-w-0">
                    <div className="flex h-5 items-center gap-2">
                      <span className="text-xs font-medium text-ct-fg truncate">
                        {shell.name}
                      </span>
                      {isDefault && (
                        <span className="shrink-0 px-1.5 py-0.5 leading-none rounded-ct-xs bg-ct-success-soft text-ct-success-fg text-[10px] font-semibold">
                          {t("vault.default")}
                        </span>
                      )}
                    </div>
                    <div
                      data-tooltip={detail}
                      className="h-4 leading-4 text-[11px] font-mono text-ct-fg-subtle truncate"
                    >
                      {detail}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {!isDefault && onSelectDefault && (
                    <Button
                      variant="outline"
                      size="xs"
                      instant
                      onClick={() => onSelectDefault(shell)}
                    >
                      {t("settings.set_as_default")}
                    </Button>
                  )}
                  <IconButton
                    size="sm"
                    instant
                    tabIndex={0}
                    tone="accent"
                    title={t("common.edit")}
                    onClick={() => openEdit(shell)}
                    icon={<Pencil className="w-3 h-3" />}
                  />
                  <IconButton
                    size="sm"
                    instant
                    tabIndex={0}
                    tone="danger"
                    title={t("common.delete")}
                    onClick={() => {
                      if (onRequestDelete) {
                        onRequestDelete(shell);
                        return;
                      }
                      if (editingId === shell.id) resetEditor();
                      onChange(customShells.filter((c) => c.id !== shell.id));
                    }}
                    icon={<Trash2 className="w-3 h-3" />}
                  />
                </div>
              </div>
            );
          })
        )}
      </SettingsCard>

      <ActionModal
        isOpen={isEditorOpen}
        onClose={resetEditor}
        busy={validating}
        title={editingId ? t("settings.shell_edit") : t("settings.shell_add")}
        subtitle={t("settings.custom_shells_hint")}
        icon={<TerminalIcon className="h-4 w-4" />}
        iconTone="primary"
        size="md"
        confirmLabel={t("common.save")}
        confirmVariant="primary"
        confirmIcon={<Save className="h-3.5 w-3.5" />}
        onSubmit={(e) => {
          e.preventDefault();
          void saveShell();
        }}
      >
        <Input
          autoFocus
          type="text"
          label={`${t("settings.shell_name")} *`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t("settings.shell_name_hint")}
        />

        <div className="space-y-1">
          <div className="flex items-center justify-between text-ct-fg-secondary font-medium">
            <label className="block">{`${t("settings.shell_path")} *`}</label>
          </div>
          <div className="flex items-center gap-2">
            <Input
              type="text"
              value={executable}
              onChange={(e) => setExecutable(e.target.value)}
              placeholder={t("settings.shell_path_hint")}
              className="font-mono"
              containerClassName="flex-1 min-w-0"
            />
            <Button
              variant="secondary"
              size="md"
              onClick={pickExe}
              leftIcon={<FolderOpen className="w-3.5 h-3.5 text-ct-accent-fg" />}
            >
              {t("settings.shell_browse")}
            </Button>
          </div>
        </div>

        <Input
          type="text"
          label={t("settings.shell_args")}
          value={argsText}
          onChange={(e) => setArgsText(e.target.value)}
          placeholder={t("settings.shell_args_hint")}
          className="font-mono"
        />
      </ActionModal>
    </>
  );
};
