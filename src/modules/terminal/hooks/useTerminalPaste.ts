import React, { useCallback, useRef, useState } from "react";
import type { Terminal } from "@xterm/xterm";
import { readText } from "@/shared/utils/clipboard";
import { useSettingsStore } from "@/modules/settings";
import {
  evaluateTerminalPaste,
  type TerminalPastePlan,
} from "../utils/terminalInteraction";

interface UseTerminalPasteOpts {
  terminalRef: React.MutableRefObject<Terminal | null>;
  suppressAutoFocusRef: React.MutableRefObject<boolean>;
}

export function useTerminalPaste({
  terminalRef,
  suppressAutoFocusRef,
}: UseTerminalPasteOpts) {
  const terminalTrimPasteWhitespace = useSettingsStore(
    (s) => s.settings.terminalTrimPasteWhitespace
  );
  const warnPasteLarge = useSettingsStore((s) => s.settings.warnPasteLarge);
  const warnPasteMultiline = useSettingsStore((s) => s.settings.warnPasteMultiline);

  const [pendingPaste, setPendingPaste] = useState<TerminalPastePlan | null>(null);

  const pasteOptsRef = useRef({
    trimWhitespace: terminalTrimPasteWhitespace,
    warnLarge: warnPasteLarge,
    warnMultiline: warnPasteMultiline,
  });
  pasteOptsRef.current = {
    trimWhitespace: terminalTrimPasteWhitespace,
    warnLarge: warnPasteLarge,
    warnMultiline: warnPasteMultiline,
  };

  const lastShortcutPasteAtRef = useRef(-Infinity);

  const requestPasteText = useCallback(
    (rawText: string) => {
      const term = terminalRef.current;
      if (!term || !rawText) return;
      const plan = evaluateTerminalPaste(rawText, {
        ...pasteOptsRef.current,
        bracketedPasteActive: Boolean(term.modes?.bracketedPasteMode),
      });
      if (!plan.text) return;
      if (plan.needsConfirmation) {
        setPendingPaste(plan);
        return;
      }
      term.paste(plan.text);
      term.focus();
    },
    [terminalRef]
  );

  const requestPasteTextRef = useRef(requestPasteText);
  requestPasteTextRef.current = requestPasteText;

  const triggerShortcutPaste = useCallback((isCancelled: () => boolean) => {
    lastShortcutPasteAtRef.current = performance.now();
    void readText().then((txt) => {
      if (!isCancelled() && txt) requestPasteTextRef.current(txt);
    });
  }, []);

  const handleNativePaste = useCallback(
    (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData("text/plain");
      if (text === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      if (performance.now() - lastShortcutPasteAtRef.current < 150) return;
      if (!suppressAutoFocusRef.current && text) {
        requestPasteTextRef.current(text);
      }
    },
    [suppressAutoFocusRef]
  );

  const confirmPendingPaste = useCallback(() => {
    setPendingPaste((current) => {
      const term = terminalRef.current;
      if (current && term) {
        term.paste(current.text);
        window.requestAnimationFrame(() => term.focus());
      }
      return null;
    });
  }, [terminalRef]);

  const cancelPendingPaste = useCallback(() => {
    setPendingPaste(null);
    window.requestAnimationFrame(() => {
      terminalRef.current?.focus();
    });
  }, [terminalRef]);

  const resetPendingPaste = useCallback(() => {
    setPendingPaste(null);
  }, []);

  return {
    pendingPaste,
    requestPasteText,
    triggerShortcutPaste,
    handleNativePaste,
    confirmPendingPaste,
    cancelPendingPaste,
    resetPendingPaste,
  };
}
