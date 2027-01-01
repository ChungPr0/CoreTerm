import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BUTTON_MIN_SPIN_MS } from "@/shared/defaults";
import {
  ActionModal,
  BaseButton,
  BreadcrumbItem,
  Button,
  Checkbox,
  IconButton,
  Input,
  MenuItemButton,
  PathDisplay,
  resolveButtonLockMode,
  SegmentedControl,
  Select,
  SplitDivider,
  Switch,
} from "../index";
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
});
