import React, { Suspense, lazy, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import type { ShellProfile } from "@/shared/types/ipc";
import type { DeletePromptState, HostFullConfigDto, useHostProfiles } from "@/modules/hosts";
import type { useWorkspaceSessions } from "@/modules/terminal";
import { useI18n } from "@/shared/i18n";
import { ActionModal, useAlert } from "@/shared/ui";
import { formatLocalizedError } from "@/shared/utils/formatError";

export type CloseTabsPromptState =
  | { mode: "window"; count: number }
  | { mode: "others"; keepTabId: string; count: number };

const loadHostModal = () => import("@/modules/hosts/components/HostModal");
const loadKeyVaultModal = () => import("@/modules/keys/components/KeyVaultModal");
const loadAuthPromptModal = () => import("@/modules/terminal/components/AuthPromptModal");
const loadPortConflictModal = () => import("@/modules/hosts/components/PortConflictModal");
const loadCommandPalette = () => import("@/modules/workspace/components/CommandPalette");
const loadConfirmDeleteModal = () => import("@/shared/ui/ConfirmDeleteModal");
const loadGroupModal = () => import("@/modules/hosts/components/GroupModal");
const loadSftpPane = () => import("@/modules/sftp/components/SftpPane");
const loadLocalExplorerPane = () => import("@/modules/explorer/components/LocalExplorerPane");

export const APP_PRELOADERS = [
  loadHostModal,
  loadKeyVaultModal,
  loadAuthPromptModal,
  loadPortConflictModal,
  loadCommandPalette,
  loadConfirmDeleteModal,
  loadGroupModal,
  loadSftpPane,
  loadLocalExplorerPane,
];

const HostModal = lazy(() => loadHostModal().then((m) => ({ default: m.HostModal })));
const KeyVaultModal = lazy(() => loadKeyVaultModal().then((m) => ({ default: m.KeyVaultModal })));
const AuthPromptModal = lazy(() =>
  loadAuthPromptModal().then((m) => ({ default: m.AuthPromptModal }))
);
const PortConflictModal = lazy(() =>
  loadPortConflictModal().then((m) => ({ default: m.PortConflictModal }))
);
const CommandPalette = lazy(() =>
  loadCommandPalette().then((m) => ({ default: m.CommandPalette }))
);
const ConfirmDeleteModal = lazy(() =>
  loadConfirmDeleteModal().then((m) => ({ default: m.ConfirmDeleteModal }))
);
const GroupModal = lazy(() => loadGroupModal().then((m) => ({ default: m.GroupModal })));

interface AppModalsProps {
  hosts: ReturnType<typeof useHostProfiles>;
  sessions: ReturnType<typeof useWorkspaceSessions>;
  onHostSaved: (saved: HostFullConfigDto) => Promise<void>;
  onKeysChanged: () => void;
  isVaultOpen: boolean;
  keysVersion: number;
  onOpenVault: () => void;
  onCloseVault: () => void;
  isAppElevated: boolean;
  shellProfiles: ShellProfile[];
  isPaletteOpen: boolean;
  onClosePalette: () => void;
  onOpenMcp?: () => void;
  onOpenSettings: () => void;
  deletePrompt: DeletePromptState | null;
  onClearDeletePrompt: () => void;
  closeTabsPrompt: CloseTabsPromptState | null;
  onCancelCloseTabsPrompt: () => void;
  onConfirmCloseTabsPrompt: () => void;
}

export const AppModals: React.FC<AppModalsProps> = ({
  hosts,
  sessions,
  onHostSaved,
  onKeysChanged,
  isVaultOpen,
  keysVersion,
  onOpenVault,
  onCloseVault,
  isAppElevated,
  shellProfiles,
  isPaletteOpen,
  onClosePalette,
  onOpenMcp,
  onOpenSettings,
  deletePrompt,
  onClearDeletePrompt,
  closeTabsPrompt,
  onCancelCloseTabsPrompt,
  onConfirmCloseTabsPrompt,
}) => {
  const { t } = useI18n();
  const alert = useAlert();
  const [isDeleting, setIsDeleting] = useState(false);

  return (
    <Suspense fallback={null}>
      {hosts.isHostModalOpen && (
        <HostModal
          isOpen={hosts.isHostModalOpen}
          editingHost={hosts.editingHost}
          initialGroupName={hosts.hostInitialGroup}
          existingGroups={hosts.existingGroups}
          keysVersion={keysVersion}
          onOpenKeyVault={onOpenVault}
          onClose={() => hosts.setIsHostModalOpen(false)}
          onSaved={onHostSaved}
        />
      )}

      {isVaultOpen && (
        <KeyVaultModal
          isOpen={isVaultOpen}
          onClose={onCloseVault}
          onKeysChanged={onKeysChanged}
        />
      )}

      {(sessions.authPrompt || sessions.hostKeyPrompt) && (
        <AuthPromptModal
          authPrompt={sessions.authPrompt}
          authPromptSource={sessions.authPromptSource}
          hostKeyPrompt={sessions.hostKeyPrompt}
          hostKeyPromptSource={sessions.hostKeySource}
          onCloseAuth={sessions.dismissAuthPrompt}
          onCloseHostKey={sessions.dismissHostKeyPrompt}
          onAbortTab={sessions.abortAuthTab}
          onReconnectTab={sessions.reconnectTab}
          onCancelAutoReconnect={(tabId) => sessions.toggleAutoReconnect(tabId, false)}
        />
      )}

      {sessions.portConflicts.length > 0 && (
        <PortConflictModal
          conflicts={sessions.portConflicts}
          onSkipAndConnect={sessions.skipPortConflictsAndConnect}
          onAbort={sessions.abortPortConflicts}
        />
      )}

      {isPaletteOpen && (
        <CommandPalette
          isOpen={isPaletteOpen}
          isAppElevated={isAppElevated}
          profiles={hosts.allProfiles}
          shellProfiles={shellProfiles}
          onClose={onClosePalette}
          onSelectHost={sessions.connectHost}
          onSelectShell={(profile, asAdmin) =>
            sessions.newLocalTab({
              profile,
              asAdmin: typeof asAdmin === "boolean" ? asAdmin : isAppElevated,
            })
          }
          onOpenSftp={sessions.openSftpTab}
          onOpenExplorer={() => sessions.openExplorerTab()}
          onOpenMcp={onOpenMcp}
          onOpenSettings={onOpenSettings}
        />
      )}

      {deletePrompt && (
        <ConfirmDeleteModal
          isOpen={!!deletePrompt}
          title={deletePrompt.title}
          itemName={deletePrompt.itemName}
          itemDetail={deletePrompt.itemDetail}
          note={deletePrompt.note}
          noteTone={deletePrompt.noteTone}
          confirmLabel={deletePrompt.confirmLabel}
          isDeleting={isDeleting}
          onCancel={() => {
            if (!isDeleting) onClearDeletePrompt();
          }}
          onConfirm={async () => {
            if (isDeleting) return;
            setIsDeleting(true);
            try {
              await deletePrompt.onConfirm();
              onClearDeletePrompt();
            } catch (err) {
              alert.error(formatLocalizedError(err, t));
            } finally {
              setIsDeleting(false);
            }
          }}
        />
      )}

      {hosts.isGroupModalOpen && (
        <GroupModal
          isOpen={hosts.isGroupModalOpen}
          existingGroups={hosts.dbGroups}
          isSubmitting={hosts.isCreatingGroup}
          onClose={() => hosts.setIsGroupModalOpen(false)}
          onCreateGroup={hosts.createGroup}
        />
      )}

      <ActionModal
        isOpen={closeTabsPrompt !== null}
        onClose={onCancelCloseTabsPrompt}
        title={
          closeTabsPrompt?.mode === "window"
            ? t("window.close_multi_tabs_title")
            : t("window.close_other_tabs_title")
        }
        icon={<AlertTriangle className="h-4 w-4" />}
        iconTone="warning"
        size="sm"
        confirmLabel={t("window.close_all_btn")}
        confirmVariant="danger"
        confirmIcon={<X className="h-3.5 w-3.5" />}
        confirmAutoFocus
        onConfirm={onConfirmCloseTabsPrompt}
      >
        <p className="text-xs text-ct-fg-secondary leading-relaxed">
          {closeTabsPrompt?.mode === "window"
            ? t("window.close_multi_tabs_desc", { count: closeTabsPrompt.count })
            : t("window.close_other_tabs_desc", {
                count: closeTabsPrompt?.count ?? 0,
              })}
        </p>
      </ActionModal>
    </Suspense>
  );
};
