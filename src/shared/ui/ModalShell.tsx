import React, { useEffect, useRef, useState } from "react";
import { getTabbableElements, trapTabWithin } from "@/shared/utils/focusTrap";

const MODAL_EXIT_MS = 120;

interface ModalShellProps {
  isOpen: boolean;
  onClose?: () => void;
  closeDisabled?: boolean;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  positionClassName?: string;
  zIndexClass?: string;
  backdropClassName?: string;
  containerClassName?: string;
  panelClassName?: string;
  children: React.ReactNode;
}

function getVisibleModalPanels(doc: Document = document): HTMLElement[] {
  const nodes = doc.querySelectorAll<HTMLElement>('[data-modal-panel="true"]');
  const visible: HTMLElement[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    if (el.closest("[inert]")) continue;
    if (el.getClientRects().length === 0) continue;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") continue;
    visible.push(el);
  }
  return visible;
}

export function getTopmostVisibleModalPanel(doc: Document = document): HTMLElement | null {
  const panels = getVisibleModalPanels(doc);
  return panels.length > 0 ? panels[panels.length - 1] : null;
}

export function isTopmostModalPanel(panel: HTMLElement | null): boolean {
  return Boolean(panel) && getTopmostVisibleModalPanel(panel!.ownerDocument) === panel;
}

export function shouldDismissOnBackdropClick(
  startedOnBackdrop: boolean,
  endedOnBackdrop: boolean,
  closeOnBackdrop: boolean,
  closeDisabled: boolean
): boolean {
  return startedOnBackdrop && endedOnBackdrop && closeOnBackdrop && !closeDisabled;
}

export const ModalShell: React.FC<ModalShellProps> = ({
  isOpen,
  onClose,
  closeDisabled = false,
  closeOnBackdrop = false,
  closeOnEscape = true,
  positionClassName = "absolute inset-0",
  zIndexClass = "z-50",
  backdropClassName = "bg-ct-backdrop backdrop-blur-sm",
  containerClassName = "items-center justify-center p-3 sm:p-4",
  panelClassName = "bg-ct-surface border border-ct-border text-ct-fg rounded-ct-xl shadow-ct-modal w-full max-w-md overflow-hidden select-none",
  children,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const backdropMouseDownRef = useRef(false);
  const [rendered, setRendered] = useState(isOpen);

  useEffect(() => {
    if (isOpen) {
      setRendered(true);
      return;
    }
    if (!rendered) return;
    const timer = window.setTimeout(() => setRendered(false), MODAL_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [isOpen, rendered]);

  useEffect(() => {
    if (!isOpen) {
      backdropMouseDownRef.current = false;
      return;
    }
    const previouslyFocused = document.activeElement as HTMLElement | null;

    const raf = window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel || !isTopmostModalPanel(panel)) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && panel.contains(active) && active !== panel) return;
      const preferred = panel.querySelector<HTMLElement>(
        '[data-autofocus="true"]:not(:disabled)'
      );
      if (preferred) {
        preferred.focus();
        return;
      }
      const tabbables = getTabbableElements(panel);
      if (tabbables.length > 0) {
        tabbables[0].focus();
      } else {
        panel.focus({ preventScroll: true });
      }
    });

    return () => {
      window.cancelAnimationFrame(raf);
      window.requestAnimationFrame(() => {
        const remainingPanels = getVisibleModalPanels();
        if (remainingPanels.length > 0) {
          const topPanel = remainingPanels[remainingPanels.length - 1];
          if (previouslyFocused && topPanel.contains(previouslyFocused)) {
            previouslyFocused.focus();
            return;
          }
          if (!topPanel.contains(document.activeElement)) {
            const tabbables = getTabbableElements(topPanel);
            (tabbables[0] ?? topPanel).focus({ preventScroll: true });
          }
          return;
        }
        if (
          previouslyFocused &&
          previouslyFocused.isConnected &&
          !previouslyFocused.closest("[inert]") &&
          (document.activeElement === document.body || document.activeElement === null)
        ) {
          previouslyFocused.focus({ preventScroll: true });
        }
      });
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const panel = panelRef.current;
      if (!isTopmostModalPanel(panel)) return;

      if (e.key === "Tab") {
        trapTabWithin(panel, e);
        return;
      }

      if (e.key === "Escape" && onClose && closeOnEscape && !closeDisabled) {
        if (document.querySelector('[data-popover-menu="true"]')) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, onClose, closeDisabled, closeOnEscape]);

  if (!rendered && !isOpen) return null;

  const isClosing = !isOpen;

  return (
    <div
      data-modal-root="true"
      onMouseDown={(e) => {
        if (isClosing) return;
        backdropMouseDownRef.current = e.button === 0 && e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (isClosing) return;
        const startedOnBackdrop = backdropMouseDownRef.current;
        backdropMouseDownRef.current = false;
        if (
          shouldDismissOnBackdropClick(
            startedOnBackdrop,
            e.target === e.currentTarget,
            closeOnBackdrop,
            closeDisabled
          )
        ) {
          onClose?.();
        }
      }}
      className={`${positionClassName} ${zIndexClass} ${backdropClassName} flex ${containerClassName} ${
        isClosing ? "pointer-events-none animate-modal-backdrop-out" : "animate-modal-backdrop-in"
      }`}
    >
      <div
        ref={panelRef}
        data-modal-panel={isClosing ? undefined : "true"}
        tabIndex={-1}
        className={`outline-none ${panelClassName} ${
          isClosing ? "animate-modal-panel-out" : "animate-modal-panel-in"
        }`}
      >
        {children}
      </div>
    </div>
  );
};
