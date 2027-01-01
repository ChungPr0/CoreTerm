import type { ThemeMode } from "@/shared/theme";
import type {
  SettingsCategoryId,
  SftpConflictPolicy,
  ShellProfile,
  StrictHostKeyChecking,
} from "@/shared/types/ipc";
import type { KeybindingOverrides } from "@/shared/utils/shortcuts";

export type { KeybindingOverrides, SettingsCategoryId, ThemeMode };

export type CloseLastTabBehavior = "exit" | "new_local";
export type UpdateMode = "auto" | "notify" | "off";
export type DefaultImeMode = "default" | "alphanumeric";
export type StartupBehavior = "default_profile" | "restore_session";
export type NewInstanceBehavior = "attach" | "new_window";
export type LaunchMode = "default" | "maximized" | "fullscreen";
export type NewTabPosition = "end" | "after_current";
export type TabWidthMode = "equal" | "title_length" | "compact";
export type TerminalCursorStyle = "block" | "bar" | "underline";
export type TerminalLinkClickMode = "menu" | "open" | "ctrl_only";
export type TerminalLinkMiddleClickMode = "menu" | "open" | "default";
export type WarnPasteMultilineMode = "bracketed_disabled" | "always" | "never";
export type SftpDoubleClickAction = "edit" | "transfer";
export type EditorTabSize = 2 | 4 | 8;

export interface AppSettingsValues {
  closeLastTabBehavior: CloseLastTabBehavior;
  updateMode: UpdateMode;
  launchCols: number;
  launchRows: number;
  defaultImeMode: DefaultImeMode;
  startupBehavior: StartupBehavior;
  newInstanceBehavior: NewInstanceBehavior;
  launchMode: LaunchMode;
  centerOnLaunch: boolean;
  themeMode: ThemeMode;
  alwaysOnTop: boolean;
  useActiveTabTitle: boolean;
  showAdminShield: boolean;
  newTabPosition: NewTabPosition;
  tabWidthMode: TabWidthMode;
  showTabsInFullscreen: boolean;
  terminalCopyOnSelect: boolean;
  terminalRightClickPaste: boolean;
  terminalTrimPasteWhitespace: boolean;
  terminalCtrlScrollZoom: boolean;
  terminalDetectUrls: boolean;
  terminalLinkClickMode: TerminalLinkClickMode;
  terminalLinkMiddleClickMode: TerminalLinkMiddleClickMode;
  warnCloseMultiTabs: boolean;
  warnPasteLarge: boolean;
  warnPasteMultiline: WarnPasteMultilineMode;
  keybindings: KeybindingOverrides;
  terminalFontSize: number;
  terminalFontFamily: string;
  terminalLineHeight: number;
  terminalCursorStyle: TerminalCursorStyle;
  terminalCursorBlink: boolean;
  terminalScrollback: number;
  terminalWebglRenderer: boolean;
  defaultShellId: string;
  defaultShellProfile?: ShellProfile;
  customShells: ShellProfile[];
  sshDefaultUsername: string;
  sshDefaultPort: number;
  sshDefaultKeepAlive: number;
  sshDefaultStrictHostKey: StrictHostKeyChecking;
  sshDefaultCompression: boolean;
  sshDefaultForwardAgent: boolean;
  sshDefaultAutoReconnect: boolean;
  sshDefaultReconnectIntervalSec: number;
  sftpConflictPolicy: SftpConflictPolicy;
  sftpShowHiddenFiles: boolean;
  sftpShowLocalInSplit: boolean;
  sftpConfirmBeforeTransfer: boolean;
  sftpDoubleClickFileAction: SftpDoubleClickAction;
  editorFontSize: number;
  editorWordWrap: boolean;
  editorLineNumbers: boolean;
  editorHighlightActiveLine: boolean;
  editorTabSize: EditorTabSize;
}
