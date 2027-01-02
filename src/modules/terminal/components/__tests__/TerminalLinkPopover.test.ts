import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  buildTerminalLinkPopoverActions,
  TerminalLinkPopover,
} from "../TerminalLinkPopover";

const t = (key: string) => key;

describe("buildTerminalLinkPopoverActions", () => {
  it("builds 3 Orca-style rows for local files with Ctrl+Click and Ctrl+Shift+Click keycaps", () => {
    const onOpenCoreTermEditor = vi.fn();
    const onOpenDefaultApp = vi.fn();
    const onRevealInExplorer = vi.fn();

    const actions = buildTerminalLinkPopoverActions({
      kind: "local_file",
      t,
      onOpenCoreTermEditor,
      onOpenDefaultApp,
      onRevealInExplorer,
    });

    expect(actions.map((a) => ({ id: a.id, label: a.label, keycaps: a.keycaps }))).toEqual([
      { id: "open-file", label: "terminal.link_open_file", keycaps: ["Ctrl", "Click"] },
      {
        id: "open-default-app",
        label: "terminal.link_open_default_app",
        keycaps: ["Ctrl", "Shift", "Click"],
      },
      { id: "reveal-explorer", label: "terminal.link_reveal_explorer", keycaps: undefined },
    ]);

    actions[0].onSelect();
    actions[1].onSelect();
    actions[2].onSelect();
    expect(onOpenCoreTermEditor).toHaveBeenCalledTimes(1);
    expect(onOpenDefaultApp).toHaveBeenCalledTimes(1);
    expect(onRevealInExplorer).toHaveBeenCalledTimes(1);
  });

  it("builds local directory, remote file/dir, and Web URL actions cleanly", () => {
    const localDir = buildTerminalLinkPopoverActions({
      kind: "local_dir",
      t,
      onOpenCoreTermExplorer: vi.fn(),
      onRevealInExplorer: vi.fn(),
    });
    expect(localDir.map((a) => ({ id: a.id, keycaps: a.keycaps }))).toEqual([
      { id: "open-folder", keycaps: ["Ctrl", "Click"] },
      { id: "reveal-explorer", keycaps: ["Ctrl", "Shift", "Click"] },
    ]);

    const remoteFile = buildTerminalLinkPopoverActions({
      kind: "remote_file",
      t,
      onOpenRemoteEditor: vi.fn(),
      onOpenSftpPanel: vi.fn(),
    });
    expect(remoteFile.map((a) => ({ id: a.id, keycaps: a.keycaps }))).toEqual([
      { id: "open-file", keycaps: ["Ctrl", "Click"] },
      { id: "reveal-sftp", keycaps: ["Ctrl", "Shift", "Click"] },
    ]);

    const remoteDir = buildTerminalLinkPopoverActions({
      kind: "remote_dir",
      t,
      onOpenSftpPanel: vi.fn(),
    });
    expect(remoteDir.map((a) => ({ id: a.id, keycaps: a.keycaps }))).toEqual([
      { id: "open-folder-sftp", keycaps: ["Ctrl", "Click"] },
    ]);

    const url = buildTerminalLinkPopoverActions({
      kind: "url",
      t,
      onOpenBrowser: vi.fn(),
    });
    expect(url.map((a) => ({ id: a.id, keycaps: a.keycaps }))).toEqual([
      { id: "open-url", keycaps: ["Ctrl", "Click"] },
    ]);
  });

  it("renders PathDisplay for local/remote paths and plain text for Web URLs", () => {
    const localHtml = renderToStaticMarkup(
      React.createElement(TerminalLinkPopover, {
        popover: {
          x: 100,
          y: 120,
          target: "D:\\Workspace\\core_term\\src\\App.tsx",
          pathKind: "local",
          locationSuffix: ":42:10",
          copyText: "D:\\Workspace\\core_term\\src\\App.tsx",
          actions: buildTerminalLinkPopoverActions({
            kind: "local_file",
            t,
            onOpenCoreTermEditor: vi.fn(),
            onOpenDefaultApp: vi.fn(),
            onRevealInExplorer: vi.fn(),
          }),
        },
        onClose: vi.fn(),
        onOpenSettings: vi.fn(),
      })
    );
    expect(localHtml).toContain(
      'data-tooltip="D:\\Workspace\\core_term\\src\\App.tsx :42:10"'
    );
    expect(localHtml).toContain('data-tooltip-placement="top"');

    const remoteHtml = renderToStaticMarkup(
      React.createElement(TerminalLinkPopover, {
        popover: {
          x: 100,
          y: 120,
          target: "/etc/nginx/nginx.conf",
          pathKind: "remote",
          locationSuffix: ":15",
          copyText: "/etc/nginx/nginx.conf",
          actions: buildTerminalLinkPopoverActions({
            kind: "remote_file",
            t,
            onOpenRemoteEditor: vi.fn(),
            onOpenSftpPanel: vi.fn(),
          }),
        },
        onClose: vi.fn(),
        onOpenSettings: vi.fn(),
      })
    );
    expect(remoteHtml).toContain('data-tooltip="/etc/nginx/nginx.conf :15"');

    const urlHtml = renderToStaticMarkup(
      React.createElement(TerminalLinkPopover, {
        popover: {
          x: 100,
          y: 120,
          target: "https://example.com/docs",
          copyText: "https://example.com/docs",
          actions: buildTerminalLinkPopoverActions({
            kind: "url",
            t,
            onOpenBrowser: vi.fn(),
          }),
        },
        onClose: vi.fn(),
        onOpenSettings: vi.fn(),
      })
    );
    expect(urlHtml).toContain('data-tooltip="https://example.com/docs"');
    expect(urlHtml).not.toContain('title="https://example.com/docs"');
  });

  it("renders custom primaryKeycaps and externalKeycaps when provided", () => {
    const primaryKeycaps = ["Alt", "Click"];
    const externalKeycaps = ["Ctrl", "Alt", "Click"];

    const localFileActions = buildTerminalLinkPopoverActions({
      kind: "local_file",
      t,
      primaryKeycaps,
      externalKeycaps,
      onOpenCoreTermEditor: vi.fn(),
      onOpenDefaultApp: vi.fn(),
      onRevealInExplorer: vi.fn(),
    });
    expect(localFileActions.map((a) => ({ id: a.id, keycaps: a.keycaps }))).toEqual([
      { id: "open-file", keycaps: primaryKeycaps },
      { id: "open-default-app", keycaps: externalKeycaps },
      { id: "reveal-explorer", keycaps: undefined },
    ]);

    const localDirActions = buildTerminalLinkPopoverActions({
      kind: "local_dir",
      t,
      primaryKeycaps,
      externalKeycaps,
      onOpenCoreTermExplorer: vi.fn(),
      onRevealInExplorer: vi.fn(),
    });
    expect(localDirActions.map((a) => ({ id: a.id, keycaps: a.keycaps }))).toEqual([
      { id: "open-folder", keycaps: primaryKeycaps },
      { id: "reveal-explorer", keycaps: externalKeycaps },
    ]);

    const remoteFileActions = buildTerminalLinkPopoverActions({
      kind: "remote_file",
      t,
      primaryKeycaps,
      externalKeycaps,
      onOpenRemoteEditor: vi.fn(),
      onOpenSftpPanel: vi.fn(),
    });
    expect(remoteFileActions.map((a) => ({ id: a.id, keycaps: a.keycaps }))).toEqual([
      { id: "open-file", keycaps: primaryKeycaps },
      { id: "reveal-sftp", keycaps: externalKeycaps },
    ]);

    const urlActions = buildTerminalLinkPopoverActions({
      kind: "url",
      t,
      primaryKeycaps,
      externalKeycaps,
      onOpenBrowser: vi.fn(),
    });
    expect(urlActions.map((a) => ({ id: a.id, keycaps: a.keycaps }))).toEqual([
      { id: "open-url", keycaps: primaryKeycaps },
    ]);

    const html = renderToStaticMarkup(
      React.createElement(TerminalLinkPopover, {
        popover: {
          x: 50,
          y: 50,
          target: "D:\\app\\index.ts",
          pathKind: "local",
          copyText: "D:\\app\\index.ts",
          actions: localFileActions,
        },
        onClose: vi.fn(),
        onOpenSettings: vi.fn(),
      })
    );
    expect(html).toContain(">Alt</kbd>");
    expect(html).toContain(">Ctrl</kbd>");
    expect(html).toContain(">Click</kbd>");
    expect(html).not.toContain(">Shift</kbd>");
  });
});
