import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";
import { UI_Z_INDEX } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import { Button, MenuItemButton, PopoverMenu } from "@/shared/ui";
import type { EditorCursorPos, EditorLineEnding } from "../types";
import { getEditorLanguageById } from "../utils/editorLanguage";

const EOL_OPTIONS: Array<{
  value: EditorLineEnding;
  labelKey: "editor.eol_lf" | "editor.eol_crlf";
}> = [
  { value: "LF", labelKey: "editor.eol_lf" },
  { value: "CRLF", labelKey: "editor.eol_crlf" },
];

interface EditorStatusBarProps {
  cursorPos: EditorCursorPos;
  totalChars: number;
  langId: string;
  editorReady: boolean;
  effectiveReadonly: boolean;
  zoomPercent: number;
  eol: EditorLineEnding;
  onSelectEol: (eol: EditorLineEnding) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}

export const EditorStatusBar: React.FC<EditorStatusBarProps> = ({
  cursorPos,
  totalChars,
  langId,
  editorReady,
  effectiveReadonly,
  zoomPercent,
  eol,
  onSelectEol,
  onContextMenu,
}) => {
  const { t } = useI18n();
  const activeLang = useMemo(() => getEditorLanguageById(langId), [langId]);
  const [eolMenuOpen, setEolMenuOpen] = useState(false);
  const eolBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!editorReady || effectiveReadonly) {
      setEolMenuOpen(false);
    }
  }, [editorReady, effectiveReadonly]);

  return (
    <div
      onContextMenu={onContextMenu}
      className="flex h-7 shrink-0 items-center justify-between gap-2 border-t border-ct-border bg-ct-panel px-3 text-[11px] text-ct-fg-muted select-none overflow-hidden"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="w-[126px] shrink-0 px-1 text-left tabular-nums truncate">
          {t("editor.cursor_pos", { line: cursorPos.line, col: cursorPos.col })}
        </span>

        <div className="h-3 w-px shrink-0 bg-ct-border" />

        <span className="w-[152px] shrink-0 px-1 text-left tabular-nums truncate">
          {cursorPos.selLen > 0
            ? t("editor.chars_selected_of", {
                selected: cursorPos.selLen,
                total: totalChars,
              })
            : t("editor.chars_count", { count: totalChars })}
        </span>

        <div className="h-3 w-px shrink-0 bg-ct-border" />

        <span
          data-tooltip={activeLang.label}
          data-tooltip-placement="top"
          className="w-[132px] shrink-0 px-1 text-left truncate cursor-default text-ct-fg-muted"
        >
          {activeLang.label}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <span className="w-[48px] shrink-0 text-center tabular-nums">{zoomPercent}%</span>

        <div className="h-3 w-px shrink-0 bg-ct-border" />

        {effectiveReadonly ? (
          <span
            data-tooltip={t("editor.lock_readonly_file")}
            data-tooltip-placement="top"
            className="w-[116px] shrink-0 px-1 text-center truncate cursor-default text-ct-fg-muted"
          >
            {eol === "CRLF" ? t("editor.eol_crlf") : t("editor.eol_lf")}
          </span>
        ) : (
          <div className="relative flex items-center">
            <Button
              ref={eolBtnRef}
              variant="ghost"
              size="2xs"
              tabIndex={-1}
              disabled={!editorReady}
              aria-haspopup="menu"
              aria-expanded={eolMenuOpen}
              onClick={() => setEolMenuOpen((prev) => !prev)}
              title={t("editor.toggle_eol")}
              className="w-[116px] shrink-0 justify-center text-[11px] font-normal"
            >
              {eol === "CRLF" ? t("editor.eol_crlf") : t("editor.eol_lf")}
            </Button>
            <PopoverMenu
              portal
              isOpen={eolMenuOpen}
              onClose={() => setEolMenuOpen(false)}
              anchorRef={eolBtnRef}
              className={`${UI_Z_INDEX.popover} min-w-[144px] rounded-ct-md border border-ct-border bg-ct-elevated p-1 shadow-ct-popover`}
            >
              {EOL_OPTIONS.map((opt) => {
                const selected = opt.value === eol;
                return (
                  <MenuItemButton
                    key={opt.value}
                    compact
                    active={selected}
                    onClick={() => {
                      setEolMenuOpen(false);
                      onSelectEol(opt.value);
                    }}
                    className="text-[11px]"
                  >
                    <span>{t(opt.labelKey)}</span>
                    {selected && <Check className="h-3 w-3 shrink-0" />}
                  </MenuItemButton>
                );
              })}
            </PopoverMenu>
          </div>
        )}

        <div className="h-3 w-px shrink-0 bg-ct-border" />

        <span className="w-[48px] shrink-0 text-center">UTF-8</span>
      </div>
    </div>
  );
};
