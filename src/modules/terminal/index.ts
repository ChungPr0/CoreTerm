export { sessionApi } from "./api/sessionApi";
export {
  hasTerminalSelection,
  readTerminalRenderedOutput,
} from "./utils/terminalBufferRegistry";
export { calcWinSize } from "./utils/terminalHelpers";
export {
  useShellsStore,
  resolveDefaultShell,
  mergeShells,
  parseShellArgs,
  formatShellArgs,
  shellNameFromPath,
  makeCustomShell,
} from "./hooks/useShellsStore";
export {
  useSessionController,
  type NewLocalTabOpts,
} from "./hooks/useSessionController";
export { usePtyAuthPrompts } from "./hooks/usePtyAuthPrompts";
export {
  useWorkspaceSessions,
  type UseWorkspaceSessionsOpts,
} from "./hooks/useWorkspaceSessions";
export {
  useTerminalSession,
  type LaunchWinSize,
  type TerminalContextActions,
} from "./hooks/useTerminalSession";
export { useTerminalMenus } from "./menus/terminalMenus";
export { TerminalViewport } from "./components/TerminalViewport";
export { AuthPromptModal } from "./components/AuthPromptModal";
export { HostKeyPromptModal } from "./components/HostKeyPromptModal";
export { SecretPromptModal } from "./components/SecretPromptModal";
export type {
  ConflictStrategy,
  PortForwardStatusDto,
  SessionAuthPromptEventDto,
  SessionConnectAckDto,
  SessionHostKeyPromptEventDto,
  SessionStatusEventDto,
} from "./types";
