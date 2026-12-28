# CoreTerm

[![Release](https://img.shields.io/github/v/release/ChungPr0/CoreTerm?label=release)](https://github.com/ChungPr0/CoreTerm/releases)
[![Build](https://img.shields.io/github/actions/workflow/status/ChungPr0/CoreTerm/release.yml?branch=main)](https://github.com/ChungPr0/CoreTerm/actions/workflows/release.yml)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078D4)](https://github.com/ChungPr0/CoreTerm/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-emerald)](LICENSE)

**English** | [Tiếng Việt](README.vi.md)

CoreTerm is a lightweight, all-in-one desktop workspace for Windows that brings together a multi-tab terminal, SSH manager, dual-pane SFTP client, file editor, SSH key vault, and MCP server in a single fast application.

## What CoreTerm Can Do

### Multi-Tab Terminal
- Run PowerShell, PowerShell 7, Command Prompt, Git Bash, WSL, and custom shells side by side in tabs.
- Open elevated Administrator tabs directly inside a standard window without restarting the app.
- Search terminal output, duplicate tabs, and automatically restore previous sessions on startup.

### SSH Management and Port Forwarding
- Organize servers with groups and tags, and jump to any host quickly through the command palette.
- Verify host-key fingerprints automatically with clear alerts when a server key changes.
- Reconnect dropped SSH sessions automatically without losing your workflow.
- Create and manage Local, Remote, and Dynamic SOCKS5 port-forwarding tunnels with built-in port conflict checks.

### Dual-Pane SFTP and File Explorer
- Browse local folders and remote servers in a full tab or a split pane synced with your active SSH terminal.
- Transfer files and folders via drag and drop with pause, resume, and cancel controls.
- Choose how file conflicts are handled: ask, overwrite, resume, rename, or skip.
- Edit remote file permissions with POSIX chmod and switch to Sudo mode when elevated remote file access is needed.

### Built-in Code and Text Editor
- Open and edit local or remote SFTP files directly in tabs without external tools.
- Work comfortably with syntax highlighting, regular-expression find and replace, go-to-line navigation, LF and CRLF line-ending conversion, and read-only lock.

### SSH Key Vault and Security
- Generate Ed25519 and RSA-4096 SSH keys or import existing keys into one centralized vault.
- Store passwords and passphrases securely in Windows Credential Manager and clear sensitive secrets from memory after use.
- Verify in-app updates with SHA-256 checksums before installation.

### Built-in MCP Server for AI Agents
- Connect AI assistants and MCP clients to CoreTerm over stdio or HTTP.
- Let AI tools run SSH commands, inspect open terminal tabs, manage SFTP files, and control port-forwarding tunnels.
- Stay in full control with interactive approval prompts, automatic secret redaction, and a real-time activity console.

### Windows Integration and Personalization
- Open any folder directly from Windows Explorer using the optional **Open in CoreTerm** context menu.
- Start automatically with Windows and customize themes, fonts, and keyboard shortcuts to match your workflow.
- Switch seamlessly between English and Vietnamese across the entire interface.

## Download

Download the latest Windows 64-bit release from [GitHub Releases](https://github.com/ChungPr0/CoreTerm/releases):

- **NSIS Installer** — Standard setup with automatic in-app updates.
- **MSI Installer** — Windows Installer package for system-wide deployment.
- **Portable** — Single standalone executable requiring no installation.

Requires Windows 10 or Windows 11 64-bit with Microsoft Edge WebView2 Runtime and Windows OpenSSH Client enabled.

## License

[MIT](LICENSE) © ChungPr0
