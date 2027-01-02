import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BUTTON_MIN_SPIN_MS } from "@/shared/defaults";
import {
  ActionModal,
  AddButton,
  Badge,
  BaseButton,
  BreadcrumbItem,
  Button,
  CancelButton,
  Checkbox,
  CloseButton,
  CopyButton,
  DeleteButton,
  EditButton,
  IconButton,
  Input,
  Kbd,
  MenuItemButton,
  ModalHeader,
  normalizeKeycapTokens,
  PathDisplay,
  PopoverMenu,
  ReconnectButton,
  RefreshButton,
  ResetButton,
  resolveButtonLockMode,
  RevealButton,
  SaveButton,
  SegmentedControl,
  Select,
  SettingsCard,
  SettingsRow,
  SettingsSectionHeader,
  ShortcutKeycaps,
  SplitDivider,
  Switch,
  type ActionButtonSize,
} from "../index";
import { shouldActionModalEnterSubmit } from "../ActionModal";
import { shouldDismissOnBackdropClick } from "../ModalShell";
import {
  createAsyncClickController,
  isPromiseLike,
  syncLockedButtonDimensions,
  type DimensionLockState,
  type MeasurableButtonElement,
} from "../useLockedAsyncButton";

describe("Shared UI Form Components", () => {
  it("exports ActionModal, Button, IconButton, MenuItemButton, SegmentedControl, Input, Select, Checkbox, Switch properly", () => {
    expect(ActionModal).toBeDefined();
    expect(Button).toBeDefined();
    expect(IconButton).toBeDefined();
    expect(MenuItemButton).toBeDefined();
    expect(SegmentedControl).toBeDefined();
    expect(Input).toBeDefined();
    expect(Select).toBeDefined();
    expect(Checkbox).toBeDefined();
    expect(Switch).toBeDefined();
  });

  describe("SegmentedControl Component", () => {
    it("has correct displayName and function signature", () => {
      expect(SegmentedControl.displayName).toBe("SegmentedControl");
      expect(typeof SegmentedControl).toBe("function");
    });

    it("uses roving tabindex so only the selected radio option is tabbable", () => {
      const html = renderToStaticMarkup(
        React.createElement(SegmentedControl, {
          value: "SSH_KEY",
          onChange: () => {},
          options: [
            { value: "PASSWORD", label: "Password" },
            { value: "SSH_KEY", label: "SSH Key" },
          ],
        })
      );
      expect(html).toContain('tabindex="-1" aria-checked="false"');
      expect(html).toContain('tabindex="0" aria-checked="true"');
    });
  });

  describe("Button & IconButton Size-Lock and Centered Spinner", () => {
    it("has forwardRef displayName and omits active:scale distortion", () => {
      expect(Button.displayName).toBe("Button");
      const html = renderToStaticMarkup(
        React.createElement(Button, { variant: "primary" }, "Save")
      );
      expect(html).not.toContain("active:scale");
      expect(html).not.toContain("data-button-spinner");
    });

    it("replaces visible label/icon with centered spinner and disables button while loading", () => {
      const btnHtml = renderToStaticMarkup(
        React.createElement(
          Button,
          { loading: true, leftIcon: React.createElement("span", null, "L") },
          "Connect"
        )
      );
      expect(btnHtml).toContain("disabled");
      expect(btnHtml).toContain('aria-busy="true"');
      expect(btnHtml).toContain('data-button-spinner="true"');
      expect(btnHtml).toContain("invisible");

      const iconBtnHtml = renderToStaticMarkup(
        React.createElement(IconButton, {
          title: "Refresh",
          loading: true,
          icon: React.createElement("span", null, "R"),
        })
      );
      expect(iconBtnHtml).toContain("disabled");
      expect(iconBtnHtml).toContain('aria-busy="true"');
      expect(iconBtnHtml).toContain('data-button-spinner="true"');
      expect(iconBtnHtml).toContain("invisible");
    });

    it("locks initial non-zero dimensions once and only re-measures when locale changes", () => {
      let currentRect = { width: 0, height: 0 };
      const mockEl: MeasurableButtonElement = {
        style: {
          width: "",
          minWidth: "",
          maxWidth: "",
          height: "",
          minHeight: "",
          maxHeight: "",
        },
        getBoundingClientRect: () => currentRect,
      };
      const state: DimensionLockState = { dims: null, locale: "vi" };

      // Hidden tab (0x0) does not lock prematurely
      expect(syncLockedButtonDimensions(mockEl, state, "vi")).toBe(false);
      expect(state.dims).toBeNull();
      expect(mockEl.style.width).toBe("");

      // First visible render locks initial dimensions
      currentRect = { width: 108.5, height: 32 };
      expect(syncLockedButtonDimensions(mockEl, state, "vi")).toBe(true);
      expect(state.dims).toEqual({ width: 108.5, height: 32 });
      expect(mockEl.style.width).toBe("108.5px");

      // Ancestor CSS scale transform must not lock button smaller than layout box
      const scaledEl: MeasurableButtonElement = {
        style: {
          width: "",
          minWidth: "",
          maxWidth: "",
          height: "",
          minHeight: "",
          maxHeight: "",
        },
        offsetWidth: 100,
        offsetHeight: 32,
        getBoundingClientRect: () => ({ width: 97, height: 31.04 }),
      };
      const scaledState: DimensionLockState = { dims: null, locale: "vi" };
      expect(syncLockedButtonDimensions(scaledEl, scaledState, "vi")).toBe(true);
      expect(scaledState.dims).toEqual({ width: 100, height: 32 });
      expect(mockEl.style.minWidth).toBe("108.5px");
      expect(mockEl.style.maxWidth).toBe("108.5px");
      expect(mockEl.style.height).toBe("32px");

      // Subsequent renders with different content keep original locked size
      currentRect = { width: 180, height: 40 };
      expect(syncLockedButtonDimensions(mockEl, state, "vi")).toBe(true);
      expect(state.dims).toEqual({ width: 108.5, height: 32 });
      expect(mockEl.style.width).toBe("108.5px");

      // Locale or size signature switch unlocks once and locks to new size
      currentRect = { width: 76, height: 32 };
      expect(syncLockedButtonDimensions(mockEl, state, "en")).toBe(true);
      expect(state.dims).toEqual({ width: 76, height: 32 });
      expect(mockEl.style.width).toBe("76px");

      // Stretch mode locks height strictly while keeping width responsive to container
      const stretchEl: MeasurableButtonElement = {
        style: {
          width: "200px",
          minWidth: "200px",
          maxWidth: "200px",
          height: "",
          minHeight: "",
          maxHeight: "",
        },
        getBoundingClientRect: () => ({ width: 240, height: 32 }),
      };
      const stretchState: DimensionLockState = { dims: null, locale: "vi::stretch" };
      expect(syncLockedButtonDimensions(stretchEl, stretchState, "vi::stretch", false)).toBe(
        true
      );
      expect(stretchEl.style.height).toBe("32px");
      expect(stretchEl.style.minHeight).toBe("32px");
      expect(stretchEl.style.maxHeight).toBe("32px");
      expect(stretchEl.style.width).toBe("");
      expect(stretchEl.style.minWidth).toBe("");
      expect(stretchEl.style.maxWidth).toBe("");

      expect(resolveButtonLockMode("auto", "px-2")).toBe("fixed");
      expect(resolveButtonLockMode("auto", "w-full justify-between")).toBe("stretch");
      expect(resolveButtonLockMode("auto", "flex-1 min-w-0")).toBe("stretch");
      expect(resolveButtonLockMode("fixed", "w-full")).toBe("fixed");
    });

    it("renders unified BaseButton centered spinner and reserveLabels across all button types", () => {
      expect(BaseButton.displayName).toBe("BaseButton");
      expect(BreadcrumbItem.displayName).toBe("BreadcrumbItem");

      const reserveHtml = renderToStaticMarkup(
        React.createElement(
          Button,
          { reserveLabels: ["Tạo lại", "Xác nhận?"], instant: true },
          "Tạo lại"
        )
      );
      expect(reserveHtml).toContain("Xác nhận?");
      expect(reserveHtml).toContain("[grid-area:1/1]");
      expect(reserveHtml).not.toContain("data-button-spinner");

      const menuBusyHtml = renderToStaticMarkup(
        React.createElement(MenuItemButton, { loading: true }, "Rescan")
      );
      expect(menuBusyHtml).toContain("disabled");
      expect(menuBusyHtml).toContain('aria-busy="true"');
      expect(menuBusyHtml).toContain('data-button-spinner="true"');
      expect(menuBusyHtml).toContain("h-8");

      const crumbHtml = renderToStaticMarkup(
        React.createElement(BreadcrumbItem, { active: false }, "Workspace")
      );
      expect(crumbHtml).toContain("h-5");
      expect(crumbHtml).toContain("font-semibold");
    });

    it("detects promise-like return values accurately for async onClick handlers", () => {
      expect(isPromiseLike(undefined)).toBe(false);
      expect(isPromiseLike(null)).toBe(false);
      expect(isPromiseLike(false)).toBe(false);
      expect(isPromiseLike({})).toBe(false);
      expect(isPromiseLike(Promise.resolve())).toBe(true);
      expect(isPromiseLike({ then: () => {} })).toBe(true);
    });

    it("suppresses duplicate async clicks, enforces minimum spin duration, and cleans up on dispose", async () => {
      vi.useFakeTimers();
      try {
        const states: boolean[] = [];
        const controller = createAsyncClickController((p) => states.push(p), BUTTON_MIN_SPIN_MS);
        let calls = 0;
        let resolveFirst: (() => void) | null = null;

        // Synchronous handler does not enter spinner state
        expect(controller.run(() => { calls += 1; })).toBe(false);
        expect(calls).toBe(1);
        expect(states).toEqual([]);

        // First async click locks immediately; second click while pending is ignored
        expect(
          controller.run(() => {
            calls += 1;
            return new Promise<void>((resolve) => {
              resolveFirst = resolve;
            });
          })
        ).toBe(true);
        expect(controller.run(() => { calls += 1; return Promise.resolve(); })).toBe(false);
        expect(calls).toBe(2);
        expect(states).toEqual([true]);

        // Resolve quickly (< BUTTON_MIN_SPIN_MS): stays busy until minimum spin window elapses
        resolveFirst!();
        await Promise.resolve();
        await Promise.resolve();
        expect(states).toEqual([true]);

        vi.advanceTimersByTime(BUTTON_MIN_SPIN_MS - 1);
        expect(states).toEqual([true]);

        vi.advanceTimersByTime(1);
        expect(states).toEqual([true, false]);

        // Dispose cancels pending cooldown timer without firing late state updates
        controller.run(() => Promise.resolve());
        await Promise.resolve();
        await Promise.resolve();
        controller.dispose();
        vi.advanceTimersByTime(BUTTON_MIN_SPIN_MS * 2);
        expect(states).toEqual([true, false, true]);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("IconButton Component", () => {
    it("has forwardRef displayName", () => {
      expect(IconButton.displayName).toBe("IconButton");
    });

    it("defaults tabIndex to -1 and allows explicit tabIndex={0}", () => {
      const defaultHtml = renderToStaticMarkup(
        React.createElement(IconButton, { title: "Close" })
      );
      expect(defaultHtml).toContain('tabindex="-1"');

      const tabbableHtml = renderToStaticMarkup(
        React.createElement(IconButton, { title: "Edit", tabIndex: 0 })
      );
      expect(tabbableHtml).toContain('tabindex="0"');
    });
  });

  describe("Switch, Checkbox, Input, Select, MenuItemButton Components", () => {
    it("exposes expected displayNames and function signatures", () => {
      expect(typeof Switch).toBe("function");
      expect(Checkbox.displayName).toBe("Checkbox");
      expect(Input.displayName).toBe("Input");
      expect(Select.displayName).toBe("Select");
      expect(MenuItemButton.displayName).toBe("MenuItemButton");
    });
  });

  describe("ModalShell Backdrop Dismiss", () => {
    it("only dismisses when both mousedown and click originate on the backdrop itself", () => {
      // Dragging text from inside modal out to backdrop: mousedown inside (false), click on backdrop (true)
      expect(shouldDismissOnBackdropClick(false, true, true, false)).toBe(false);
      // Mousedown on backdrop, released inside panel
      expect(shouldDismissOnBackdropClick(true, false, true, false)).toBe(false);
      // Intentional click on backdrop when allowed
      expect(shouldDismissOnBackdropClick(true, true, true, false)).toBe(true);
      // Blocked when closeOnBackdrop is false or closeDisabled is true
      expect(shouldDismissOnBackdropClick(true, true, false, false)).toBe(false);
      expect(shouldDismissOnBackdropClick(true, true, true, true)).toBe(false);
    });
  });

  describe("PathDisplay Component", () => {
    it("renders inline mode with tooltip by default and respects showTooltip={false} and copyable={false}", () => {
      expect(PathDisplay.displayName).toBe("PathDisplay");

      const defaultHtml = renderToStaticMarkup(
        React.createElement(PathDisplay, {
          path: "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
          suffix: "-NoLogo",
        })
      );
      expect(defaultHtml).toContain("C:\\Program Files\\PowerShell\\7\\pwsh.exe -NoLogo");
      expect(defaultHtml).toContain(
        'data-tooltip="C:\\Program Files\\PowerShell\\7\\pwsh.exe -NoLogo"'
      );
      expect(defaultHtml).toContain("select-none");
      expect(defaultHtml).toContain('style="width:46ch"');

      const plainHtml = renderToStaticMarkup(
        React.createElement(PathDisplay, {
          path: "/etc/nginx/nginx.conf",
          copyable: false,
          showTooltip: false,
        })
      );
      expect(plainHtml).toContain("/etc/nginx/nginx.conf");
      expect(plainHtml).not.toContain("data-tooltip=");
      expect(plainHtml).not.toContain("select-none");
    });

    it("renders crumbs variant in both readonly and interactive modes without AlertProvider", () => {
      const readonlyHtml = renderToStaticMarkup(
        React.createElement(PathDisplay, {
          variant: "crumbs",
          kind: "remote",
          path: "/var/www/app.tsx",
          tooltipPlacement: "bottom",
        })
      );
      expect(readonlyHtml).toContain('data-tooltip="/var/www/app.tsx"');
      expect(readonlyHtml).toContain('data-tooltip-placement="bottom"');
      expect(readonlyHtml).toContain("font-semibold text-ct-fg");
      expect(readonlyHtml).toContain("app.tsx");
      expect(readonlyHtml).not.toContain("<button");

      const interactiveHtml = renderToStaticMarkup(
        React.createElement(PathDisplay, {
          variant: "crumbs",
          interactive: true,
          kind: "local",
          path: "D:\\Workspace\\core_term",
          onNavigate: () => {},
          onEditPath: () => {},
        })
      );
      expect(interactiveHtml).toContain("D:\\");
      expect(interactiveHtml).toContain("Workspace");
      expect(interactiveHtml).toContain("core_term");
      expect(interactiveHtml).toContain("<button");
      expect(interactiveHtml).toContain("min-w-[28px]");
    });
  });

  describe("SplitDivider Component", () => {
    it("renders 1px horizontal and vertical separators with accessible ARIA attributes and 9px hit zones", () => {
      expect(SplitDivider.displayName).toBe("SplitDivider");

      const horizHtml = renderToStaticMarkup(
        React.createElement(SplitDivider, { orientation: "horizontal" })
      );
      expect(horizHtml).toContain('role="separator"');
      expect(horizHtml).toContain('aria-orientation="horizontal"');
      expect(horizHtml).toContain("h-px w-full cursor-row-resize");
      expect(horizHtml).toContain("-inset-y-1 inset-x-0");
      expect(horizHtml).toContain("bg-ct-accent");

      const vertHtml = renderToStaticMarkup(
        React.createElement(SplitDivider, { orientation: "vertical", className: "custom-cls" })
      );
      expect(vertHtml).toContain('role="separator"');
      expect(vertHtml).toContain('aria-orientation="vertical"');
      expect(vertHtml).toContain("w-px self-stretch cursor-col-resize");
      expect(vertHtml).toContain("-inset-x-1 inset-y-0");
      expect(vertHtml).toContain("custom-cls");
    });
  });

  describe("Semantic ActionButtons Suite", () => {
    it("exports all 11 semantic action buttons with proper forwardRef displayNames", () => {
      const components = [
        [CopyButton, "CopyButton"],
        [AddButton, "AddButton"],
        [EditButton, "EditButton"],
        [DeleteButton, "DeleteButton"],
        [SaveButton, "SaveButton"],
        [CancelButton, "CancelButton"],
        [CloseButton, "CloseButton"],
        [RefreshButton, "RefreshButton"],
        [ReconnectButton, "ReconnectButton"],
        [ResetButton, "ResetButton"],
        [RevealButton, "RevealButton"],
      ] as const;

      for (const [Comp, name] of components) {
        expect(Comp).toBeDefined();
        expect(Comp.displayName).toBe(name);
      }
    });

    it("guarantees identical height classes between labeled and iconOnly across all ActionButtonSize steps", () => {
      const expectedHeight: Record<ActionButtonSize, string> = {
        "2xs": "h-5",
        xs: "h-6",
        sm: "h-7",
        md: "h-8",
        lg: "h-9",
      };

      for (const [size, heightCls] of Object.entries(expectedHeight) as Array<
        [ActionButtonSize, string]
      >) {
        const labeledHtml = renderToStaticMarkup(
          React.createElement(AddButton, { size })
        );
        const iconOnlyHtml = renderToStaticMarkup(
          React.createElement(AddButton, { size, iconOnly: true })
        );
        expect(labeledHtml).toContain(heightCls);
        expect(iconOnlyHtml).toContain(`${heightCls} w-${heightCls.slice(2)}`);
        expect(iconOnlyHtml).toContain("border-transparent");
      }
    });

    it("renders CopyButton with reserveLabels width-lock and controlled copied feedback", () => {
      const idleHtml = renderToStaticMarkup(
        React.createElement(CopyButton, { text: "hello", label: "Copy Token" })
      );
      expect(idleHtml).toContain("Copy Token");
      expect(idleHtml).toContain("[grid-area:1/1]");
      expect(idleHtml).toContain("h-7");

      const copiedHtml = renderToStaticMarkup(
        React.createElement(CopyButton, {
          copied: true,
          label: "Copy Token",
          copiedLabel: "Done!",
        })
      );
      expect(copiedHtml).toContain("Done!");
      expect(copiedHtml).toContain("text-ct-success-fg");

      const iconCopiedHtml = renderToStaticMarkup(
        React.createElement(CopyButton, { iconOnly: true, copied: true })
      );
      expect(iconCopiedHtml).toContain("h-6 w-6");
      expect(iconCopiedHtml).toContain("hover:text-ct-success-fg");
      expect(iconCopiedHtml).toContain("text-ct-success-fg");
    });

    it("renders AddButton, EditButton, SaveButton, CancelButton, RefreshButton, ResetButton variants", () => {
      const addOutline = renderToStaticMarkup(React.createElement(AddButton, null));
      expect(addOutline).toContain("text-ct-accent-fg");
      expect(addOutline).toContain("bg-ct-surface");
      const addSolid = renderToStaticMarkup(React.createElement(AddButton, { solid: true }));
      expect(addSolid).toContain("bg-ct-accent");

      const editIcon = renderToStaticMarkup(
        React.createElement(EditButton, { iconOnly: true })
      );
      expect(editIcon).toContain("hover:text-ct-accent-fg");
      expect(editIcon).toContain("hover:bg-ct-accent-soft");

      const saveDirtyIcon = renderToStaticMarkup(
        React.createElement(SaveButton, { iconOnly: true, dirty: true })
      );
      expect(saveDirtyIcon).toContain("bg-ct-accent-soft");
      expect(saveDirtyIcon).toContain("text-ct-accent-fg");
      const saveLabeled = renderToStaticMarkup(React.createElement(SaveButton, null));
      expect(saveLabeled).toContain("bg-ct-accent");

      const cancelLabeled = renderToStaticMarkup(React.createElement(CancelButton, null));
      expect(cancelLabeled).toContain("bg-ct-subtle");
      expect(cancelLabeled).not.toContain("<svg");

      const refreshSolid = renderToStaticMarkup(
        React.createElement(RefreshButton, { solid: true })
      );
      expect(refreshSolid).toContain("bg-ct-accent");

      const reconnectSolid = renderToStaticMarkup(
        React.createElement(ReconnectButton, { solid: true })
      );
      expect(reconnectSolid).toContain("bg-ct-accent");
      expect(reconnectSolid).toContain("lucide-rotate-cw");

      const reconnectDangerIcon = renderToStaticMarkup(
        React.createElement(ReconnectButton, { iconOnly: true, size: "2xs", tone: "danger" })
      );
      expect(reconnectDangerIcon).toContain("h-5 w-5");
      expect(reconnectDangerIcon).toContain("hover:text-ct-danger-fg");
      expect(reconnectDangerIcon).toContain("lucide-rotate-cw");

      const resetDanger = renderToStaticMarkup(
        React.createElement(ResetButton, { danger: true })
      );
      expect(resetDanger).toContain("bg-ct-danger");
    });

    it("renders DeleteButton in solid danger, hover-danger outline, ghost, and iconOnly modes", () => {
      const outlineHtml = renderToStaticMarkup(React.createElement(DeleteButton, null));
      expect(outlineHtml).toContain("hover:bg-ct-danger-soft");
      expect(outlineHtml).toContain("hover:text-ct-danger-fg");
      expect(outlineHtml).toContain("hover:border-ct-danger-border");

      const ghostHtml = renderToStaticMarkup(
        React.createElement(DeleteButton, { variant: "ghost", size: "xs" })
      );
      expect(ghostHtml).toContain("h-6");
      expect(ghostHtml).toContain("hover:bg-ct-danger-soft");

      const solidHtml = renderToStaticMarkup(
        React.createElement(DeleteButton, { solid: true })
      );
      expect(solidHtml).toContain("bg-ct-danger");

      const iconHtml = renderToStaticMarkup(
        React.createElement(DeleteButton, { iconOnly: true })
      );
      expect(iconHtml).toContain("hover:text-ct-danger-fg");
      expect(iconHtml).toContain("hover:bg-ct-danger-soft");
    });

    it("defaults CloseButton to iconOnly and supports labeled mode and danger tone", () => {
      const defaultIcon = renderToStaticMarkup(React.createElement(CloseButton, null));
      expect(defaultIcon).toContain("h-6 w-6");
      expect(defaultIcon).toContain("<svg");

      const dangerTabClose = renderToStaticMarkup(
        React.createElement(CloseButton, { size: "2xs", tone: "danger" })
      );
      expect(dangerTabClose).toContain("h-5 w-5");
      expect(dangerTabClose).toContain("hover:text-ct-danger-fg");

      const labeledClose = renderToStaticMarkup(
        React.createElement(CloseButton, { iconOnly: false })
      );
      expect(labeledClose).toContain("h-7");
      expect(labeledClose).toContain("bg-ct-subtle");
      expect(labeledClose).not.toContain("<svg");

      const dangerLabeledClose = renderToStaticMarkup(
        React.createElement(CloseButton, { iconOnly: false, tone: "danger" }, "Close All")
      );
      expect(dangerLabeledClose).toContain("bg-ct-danger");
      expect(dangerLabeledClose).toContain("lucide-x");
      expect(dangerLabeledClose).toContain("Close All");
    });

    it("defaults RevealButton to iconOnly 2xs and toggles show/hide state", () => {
      const hiddenHtml = renderToStaticMarkup(
        React.createElement(RevealButton, {
          revealed: false,
          onToggle: () => {},
          showLabel: "Show Secret",
          hideLabel: "Hide Secret",
        })
      );
      expect(hiddenHtml).toContain("h-5 w-5");
      expect(hiddenHtml).toContain('data-tooltip="Show Secret"');
      expect(hiddenHtml).toContain('aria-label="Show Secret"');

      const revealedHtml = renderToStaticMarkup(
        React.createElement(RevealButton, {
          revealed: true,
          onToggle: () => {},
          showLabel: "Show Secret",
          hideLabel: "Hide Secret",
        })
      );
      expect(revealedHtml).toContain('data-tooltip="Hide Secret"');
      expect(revealedHtml).toContain('aria-label="Hide Secret"');

      const labeledHtml = renderToStaticMarkup(
        React.createElement(RevealButton, {
          iconOnly: false,
          revealed: true,
          onToggle: () => {},
          hideLabel: "Hide Token",
        })
      );
      expect(labeledHtml).toContain("h-6");
      expect(labeledHtml).toContain("Hide Token");

      const stateModeVisible = renderToStaticMarkup(
        React.createElement(RevealButton, {
          revealed: true,
          iconMode: "state",
          onToggle: () => {},
        })
      );
      expect(stateModeVisible).toContain("lucide-eye ");
    });

    it("renders SaveButton, AddButton, DeleteButton, ResetButton, and CloseButton automatically inside ActionModal", () => {
      const autoSaveModalHtml = renderToStaticMarkup(
        React.createElement(ActionModal, {
          isOpen: true,
          onClose: () => {},
          title: "Edit Shortcut",
          confirmLabel: "Save",
          onConfirm: () => {},
          children: "Body",
        })
      );
      expect(autoSaveModalHtml).toContain("lucide-save");
      expect(autoSaveModalHtml).not.toContain("lucide-check");

      const explicitSaveModalHtml = renderToStaticMarkup(
        React.createElement(ActionModal, {
          isOpen: true,
          onClose: () => {},
          title: "Edit Rule",
          confirmAction: "save",
          confirmLabel: "Update Rule",
          onConfirm: () => {},
          children: "Body",
        })
      );
      expect(explicitSaveModalHtml).toContain("lucide-save");

      const closeDangerModalHtml = renderToStaticMarkup(
        React.createElement(ActionModal, {
          isOpen: true,
          onClose: () => {},
          title: "Close Tabs",
          confirmAction: "close",
          confirmVariant: "danger",
          confirmLabel: "Close All",
          onConfirm: () => {},
          children: "Body",
        })
      );
      expect(closeDangerModalHtml).toContain("bg-ct-danger");
      expect(closeDangerModalHtml).toContain("lucide-x");
      expect(closeDangerModalHtml).not.toContain("lucide-trash");
    });

    it("submits ActionModal on plain Enter from non-interactive dialog elements while skipping buttons, inputs, and blocked states", () => {
      const makeTarget = (matchesInteractive: boolean) =>
        ({
          closest: () => (matchesInteractive ? {} : null),
        }) as unknown as EventTarget;

      const baseEvent = {
        key: "Enter",
        shiftKey: false,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
        defaultPrevented: false,
        nativeEvent: { isComposing: false },
        target: makeTarget(false),
      };

      // Plain Enter on modal panel / <pre> preview confirms immediately
      expect(shouldActionModalEnterSubmit(baseEvent, false)).toBe(true);

      // Interactive targets (buttons like Cancel/Confirm, inputs, textareas, links) defer to native handling
      expect(
        shouldActionModalEnterSubmit({ ...baseEvent, target: makeTarget(true) }, false)
      ).toBe(false);

      // Blocked when busy or confirmDisabled
      expect(shouldActionModalEnterSubmit(baseEvent, true)).toBe(false);

      // Ignores non-Enter keys, modifier combos, IME composition, and already-handled events
      expect(shouldActionModalEnterSubmit({ ...baseEvent, key: "Escape" }, false)).toBe(false);
      expect(shouldActionModalEnterSubmit({ ...baseEvent, shiftKey: true }, false)).toBe(false);
      expect(shouldActionModalEnterSubmit({ ...baseEvent, ctrlKey: true }, false)).toBe(false);
      expect(shouldActionModalEnterSubmit({ ...baseEvent, altKey: true }, false)).toBe(false);
      expect(shouldActionModalEnterSubmit({ ...baseEvent, metaKey: true }, false)).toBe(false);
      expect(
        shouldActionModalEnterSubmit(
          { ...baseEvent, nativeEvent: { isComposing: true } },
          false
        )
      ).toBe(false);
      expect(
        shouldActionModalEnterSubmit({ ...baseEvent, isComposing: true }, false)
      ).toBe(false);
      expect(
        shouldActionModalEnterSubmit({ ...baseEvent, defaultPrevented: true }, false)
      ).toBe(false);

      // confirmAutoFocus / cancelAutoFocus mark the preferred button with data-autofocus="true" for ModalShell
      const confirmFocusHtml = renderToStaticMarkup(
        React.createElement(ActionModal, {
          isOpen: true,
          onClose: () => {},
          title: "Confirm Paste",
          confirmLabel: "Paste Anyway",
          confirmAutoFocus: true,
          onConfirm: () => {},
          children: "Preview",
        })
      );
      expect(confirmFocusHtml).toMatch(/type="submit"[^>]*data-autofocus="true"|data-autofocus="true"[^>]*type="submit"/);
      expect(confirmFocusHtml).not.toMatch(/type="button"[^>]*data-autofocus="true"/);

      const cancelFocusHtml = renderToStaticMarkup(
        React.createElement(ActionModal, {
          isOpen: true,
          onClose: () => {},
          title: "Confirm Delete",
          confirmVariant: "danger",
          cancelAutoFocus: true,
          onConfirm: () => {},
          children: "Are you sure?",
        })
      );
      expect(cancelFocusHtml).toMatch(/type="button"[^>]*data-autofocus="true"|data-autofocus="true"[^>]*type="button"/);
      expect(cancelFocusHtml).not.toMatch(/type="submit"[^>]*data-autofocus="true"/);
    });
  });

  describe("Kbd, ShortcutKeycaps, Badge, ModalHeader & PopoverMenu", () => {
    it("normalizes shortcut keycaps with literal Shift (never ⇧) and Ctrl before Shift", () => {
      expect(normalizeKeycapTokens("⇧+Ctrl+Click")).toEqual(["Ctrl", "Shift", "Click"]);
      expect(normalizeKeycapTokens(["Shift", "Ctrl", "Click"])).toEqual([
        "Ctrl",
        "Shift",
        "Click",
      ]);
      expect(normalizeKeycapTokens("Ctrl+Alt+Shift+K")).toEqual([
        "Ctrl",
        "Alt",
        "Shift",
        "K",
      ]);

      const capsHtml = renderToStaticMarkup(
        React.createElement(ShortcutKeycaps, { shortcut: ["⇧", "Ctrl", "Click"] })
      );
      expect(capsHtml).toContain(">Ctrl</kbd>");
      expect(capsHtml).toContain(">Shift</kbd>");
      expect(capsHtml).toContain(">Click</kbd>");
      expect(capsHtml).not.toContain("⇧");
      expect(capsHtml.indexOf(">Ctrl</kbd>")).toBeLessThan(
        capsHtml.indexOf(">Shift</kbd>")
      );

      const singleHtml = renderToStaticMarkup(
        React.createElement(Kbd, { size: "sm", tone: "accent" }, "Ctrl+Shift+T")
      );
      expect(singleHtml).toContain(">Ctrl+Shift+T</kbd>");
      expect(singleHtml).toContain("bg-ct-accent-soft");
    });

    it("renders Badge tones, uppercase, mono, and dot indicators", () => {
      const badgeHtml = renderToStaticMarkup(
        React.createElement(
          Badge,
          { tone: "success", size: "xs", uppercase: true, mono: true, dot: true },
          "LOCAL"
        )
      );
      expect(badgeHtml).toContain("bg-ct-success-soft");
      expect(badgeHtml).toContain("border-ct-success-border");
      expect(badgeHtml).toContain("font-mono");
      expect(badgeHtml).toContain("uppercase");
      expect(badgeHtml).toContain("rounded-full");
      expect(badgeHtml).toContain("LOCAL");
    });

    it("renders ModalHeader with drag region, icon tone, and CloseButton", () => {
      const headerHtml = renderToStaticMarkup(
        React.createElement(ModalHeader, {
          title: "Key Vault",
          subtitle: "Manage keys",
          iconTone: "success",
          icon: React.createElement("span", null, "K"),
          onClose: () => {},
        })
      );
      expect(headerHtml).toContain('data-tauri-drag-region="deep"');
      expect(headerHtml).toContain("Key Vault");
      expect(headerHtml).toContain("Manage keys");
      expect(headerHtml).toContain("bg-ct-success-soft");
    });

    it("renders PopoverMenu with anchorPoint and surface variants and exports SettingsPrimitives", () => {
      const popHtml = renderToStaticMarkup(
        React.createElement(PopoverMenu, {
          isOpen: true,
          onClose: () => {},
          anchorPoint: { x: 40, y: 80 },
          surface: "glass",
          children: "Menu",
        })
      );
      expect(popHtml).toContain('data-popover-menu="true"');
      expect(popHtml).toContain("backdrop-blur-md");
      expect(popHtml).toContain("left:40px");
      expect(SettingsCard).toBeDefined();
      expect(SettingsRow).toBeDefined();
      expect(SettingsSectionHeader).toBeDefined();
    });
  });
});
