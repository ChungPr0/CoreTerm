import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { Button, PopoverMenu } from "@/shared/ui";
import type { EditorCursorPos, EditorLineEnding } from "../types";
import { getEditorLanguageById } from "../utils/editorLanguage";

const EOL_OPTIONS: Array<{ value: EditorLineEnding; labelKey: "editor.eol_lf" | "editor.eol_crlf" }> = [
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
      className="flex h-7 shrink-0 items-center justify-between gap-2 border-t border-[#21262d] bg-[#161b22] px-3 text-[11px] text-[#8b949e] select-none overflow-hidden"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="w-[126px] shrink-0 px-1 text-left tabular-nums truncate">
          {t("editor.cursor_pos", { line: cursorPos.line, col: cursorPos.col })}
        </span>

        <div className="h-3 w-px shrink-0 bg-[#21262d]" />

        <span className="w-[152px] shrink-0 px-1 text-left tabular-nums truncate">
          {cursorPos.selLen > 0
            ? t("editor.chars_selected_of", {
                selected: cursorPos.selLen,
                total: totalChars,
              })
            : t("editor.chars_count", { count: totalChars })}
        </span>

        <div className="h-3 w-px shrink-0 bg-[#21262d]" />

        <span
          data-tooltip={activeLang.label}
          data-tooltip-placement="top"
          className="w-[132px] shrink-0 px-1 text-left truncate cursor-default text-[#8b949e]"
        >
          {activeLang.label}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <span className="w-[48px] shrink-0 text-center tabular-nums">{zoomPercent}%</span>

        <div className="h-3 w-px shrink-0 bg-[#21262d]" />

        {effectiveReadonly ? (
          <span
            data-tooltip={t("editor.lock_readonly_file")}
            data-tooltip-placement="top"
            className="w-[116px] shrink-0 px-1 text-center truncate cursor-default text-slate-400"
          >
            {eol === "CRLF" ? t("editor.eol_crlf") : t("editor.eol_lf")}
          </span>
        ) : (
          <div className="relative flex items-center">
            <Button
              ref={eolBtnRef}
              variant="ghost"
              size="xs"
              tabIndex={-1}
              disabled={!editorReady}
              aria-haspopup="menu"
              aria-expanded={eolMenuOpen}
              onClick={() => setEolMenuOpen((prev) => !prev)}
              title={t("editor.toggle_eol")}
              className="h-5 w-[116px] shrink-0 justify-center px-1.5 font-normal text-slate-400 hover:text-slate-100"
            >
              {eol === "CRLF" ? t("editor.eol_crlf") : t("editor.eol_lf")}
            </Button>
            <PopoverMenu
              portal
              isOpen={eolMenuOpen}
              onClose={() => setEolMenuOpen(false)}
              anchorRef={eolBtnRef}
              className="z-50 min-w-[144px] rounded-lg border border-[#30363d] bg-[#161b22] py-1 shadow-xl"
            >
              {EOL_OPTIONS.map((opt) => {
                const selected = opt.value === eol;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    tabIndex={-1}
                    onClick={() => {
                      setEolMenuOpen(false);
                      onSelectEol(opt.value);
                    }}
                    className={`flex w-full items-center justify-between gap-2 px-2.5 py-1 text-left text-[11px] ${
                      selected
                        ? "bg-[#1f6feb]/20 text-[#58a6ff]"
                        : "text-[#c9d1d9] hover:bg-[#21262d]"
                    }`}
                  >
                    <span>{t(opt.labelKey)}</span>
                    {selected && <Check className="h-3 w-3 shrink-0" />}
                  </button>
                );
              })}
            </PopoverMenu>
          </div>
        )}

        <div className="h-3 w-px shrink-0 bg-slate-800" />

        <span className="w-[48px] shrink-0 text-center">UTF-8</span>
      </div>
    </div>
  );
};
