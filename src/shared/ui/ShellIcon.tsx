import React from "react";
import {
  Box,
  GitBranch,
  Shield,
  SquareTerminal,
  Terminal as TerminalIcon,
} from "lucide-react";
import type { ShellProfile } from "@/shared/types/ipc";

export interface ShellIconProps {
  profile?: Pick<ShellProfile, "kind">;
  isAdmin?: boolean;
  className?: string;
}

export const ShellIcon: React.FC<ShellIconProps> = ({
  profile,
  isAdmin = false,
  className = "w-3.5 h-3.5 shrink-0",
}) => {
  if (isAdmin) {
    return <Shield className={`${className} text-ct-warning-fg`} />;
  }

  switch (profile?.kind) {
    case "pwsh":
      return <TerminalIcon className={`${className} text-ct-purple-fg`} />;
    case "cmd":
      return <SquareTerminal className={`${className} text-ct-fg-secondary`} />;
    case "git-bash":
      return <GitBranch className={`${className} text-ct-warning-fg`} />;
    case "wsl":
      return <Box className={`${className} text-ct-success-fg`} />;
    case "custom":
      return <SquareTerminal className={`${className} text-ct-purple-fg`} />;
    case "powershell":
      return <TerminalIcon className={`${className} text-ct-accent-fg`} />;
    default:
      return (
        <TerminalIcon
          className={`${className} ${
            profile ? "text-ct-accent-fg" : "text-ct-fg-muted"
          }`}
        />
      );
  }
};
