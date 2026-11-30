import { useEffect, useRef } from "react";
import { getEditableInput } from "@/shared/utils/editableTarget";

interface UsePaneMouseNavOpts {
  isVisible: boolean;
  modalOpenRef: React.MutableRefObject<boolean>;
  showLocalRef: React.MutableRefObject<boolean>;
  activePaneRef: React.MutableRefObject<"local" | "remote">;
  onNavigate: (kind: "local" | "remote", delta: -1 | 1) => void;
}

/** Intercepts mouse side buttons (XButton1/XButton2) and Alt+Left/Right to step folder history in the active file pane. */
export function usePaneMouseNav({
  isVisible,
  modalOpenRef,
  showLocalRef,
  activePaneRef,
  onNavigate,
}: UsePaneMouseNavOpts): void {
  const onNavigateRef = useRef(onNavigate);
  onNavigateRef.current = onNavigate;

  useEffect(() => {
    if (!isVisible) return;
    const resolvePaneKind = (target: EventTarget | null): "local" | "remote" => {
      const paneEl = (target as HTMLElement | null)?.closest?.(
        "[data-sftp-pane]"
      ) as HTMLElement | null;
      if (paneEl?.dataset.sftpPane === "local") return "local";
      if (paneEl?.dataset.sftpPane === "remote") return "remote";
      return showLocalRef.current ? activePaneRef.current : "remote";
    };

    const onMouseNav = (e: MouseEvent) => {
      if ((e.button !== 3 && e.button !== 4) || modalOpenRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type !== "mousedown") return;
      onNavigateRef.current(resolvePaneKind(e.target), e.button === 3 ? -1 : 1);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (modalOpenRef.current || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (getEditableInput(e.target)) return;
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable ||
          e.target.tagName === "SELECT" ||
          e.target.closest(".xterm, .cm-editor"))
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      onNavigateRef.current(resolvePaneKind(e.target), e.key === "ArrowLeft" ? -1 : 1);
    };

    window.addEventListener("mousedown", onMouseNav, true);
    window.addEventListener("mouseup", onMouseNav, true);
    window.addEventListener("auxclick", onMouseNav, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onMouseNav, true);
      window.removeEventListener("mouseup", onMouseNav, true);
      window.removeEventListener("auxclick", onMouseNav, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [isVisible, modalOpenRef, showLocalRef, activePaneRef]);
}
