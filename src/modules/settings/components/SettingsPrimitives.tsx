import React, { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { Button, Input } from "@/shared/ui";

function normalizeSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/đ/g, "d");
}

/** Checks whether all space-separated tokens in `query` match at least one candidate string. */
export function matchesSettingsQuery(
  query: string,
  ...candidates: Array<string | undefined>
): boolean {
  const trimmed = query.trim();
  if (!trimmed) return true;
  const haystack = normalizeSearchText(candidates.filter(Boolean).join(" "));
  const tokens = normalizeSearchText(trimmed).split(/\s+/).filter(Boolean);
  return tokens.every((tok) => haystack.includes(tok));
}

interface SettingsSectionHeaderProps {
  icon: React.ReactNode;
  title: string;
  description: string;
}

export const SettingsSectionHeader: React.FC<SettingsSectionHeaderProps> = ({
  icon,
  title,
  description,
}) => {
  return (
    <div className="pb-3 border-b border-ct-border-subtle">
      <div className="flex items-start gap-2.5 min-w-0">
        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-ct-lg border border-ct-border bg-ct-surface text-ct-accent-fg">
          {icon}
        </div>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-ct-fg">{title}</h3>
          <p className="text-[11px] text-ct-fg-muted leading-relaxed">{description}</p>
        </div>
      </div>
    </div>
  );
};

interface SettingsCardProps {
  title?: string;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}

export const SettingsCard: React.FC<SettingsCardProps> = ({
  title,
  headerAction,
  children,
}) => {
  const validChildren = React.Children.toArray(children).filter(Boolean);
  const hasVisibleChild = validChildren.some(
    (child) =>
      !(
        React.isValidElement(child) &&
        (child.props as { visible?: boolean }).visible === false
      )
  );
  if (!hasVisibleChild) return null;
  return (
    <div className="rounded-ct-xl border border-ct-border bg-ct-surface">
      {(title || headerAction) && (
        <div className="px-4 py-2 rounded-t-ct-xl border-b border-ct-border-subtle bg-ct-subtle flex items-center justify-between gap-2">
          {title && (
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ct-fg-muted">
              {title}
            </span>
          )}
          {headerAction && <div className="shrink-0">{headerAction}</div>}
        </div>
      )}
      <div className="divide-y divide-ct-border-subtle">{validChildren}</div>
    </div>
  );
};

interface SettingsRowProps {
  title: string;
  description?: string;
  visible?: boolean;
  stacked?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}

export const SettingsRow: React.FC<SettingsRowProps> = ({
  title,
  description,
  visible = true,
  stacked = false,
  disabled = false,
  children,
}) => {
  if (!visible) return null;

  return (
    <div
      className={`px-4 py-3 ${
        stacked
          ? "space-y-2.5"
          : "flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
      }`}
    >
      <div className={`min-w-0 flex-1 space-y-0.5 ${disabled ? "opacity-50" : ""}`}>
        <div className="text-xs font-medium text-ct-fg">{title}</div>
        {description && (
          <p className="text-[11px] text-ct-fg-muted leading-relaxed">{description}</p>
        )}
      </div>

      <div className={stacked ? "w-full" : "shrink-0 flex items-center gap-2"}>
        {children}
      </div>
    </div>
  );
};

interface SettingsSectionFooterProps {
  visible?: boolean;
  onResetSection?: () => void;
  onRequestResetAll?: () => void;
}

export const SettingsSectionFooter: React.FC<SettingsSectionFooterProps> = ({
  visible = true,
  onResetSection,
  onRequestResetAll,
}) => {
  const { t } = useI18n();
  if (!visible || (!onResetSection && !onRequestResetAll)) return null;

  return (
    <div className="pt-3 border-t border-ct-border-subtle flex flex-wrap items-center justify-end gap-2.5">
      {onResetSection && (
        <Button
          variant="outline"
          size="sm"
          onClick={onResetSection}
          leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
        >
          {t("settings.reset_section")}
        </Button>
      )}
      {onRequestResetAll && (
        <Button
          variant="danger"
          size="sm"
          onClick={onRequestResetAll}
          leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
        >
          {t("settings.reset_all_btn")}
        </Button>
      )}
    </div>
  );
};

interface SettingsNumberInputProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  clamp: (raw: unknown) => number;
  onCommit: (next: number) => void;
  label?: React.ReactNode;
  disabled?: boolean;
  className?: string;
  containerClassName?: string;
}

export function commitNumberDraft(
  draft: string,
  currentValue: number,
  clamp: (raw: unknown) => number
): { nextDraft: string; committed?: number } {
  const clamped = clamp(draft);
  return {
    nextDraft: String(clamped),
    ...(clamped !== currentValue ? { committed: clamped } : {}),
  };
}

/**
 * Commits immediately when the typed or stepped draft is a complete finite number
 * within `[min, max]`, while leaving empty or intermediate out-of-range digits
 * untouched until blur/Enter.
 */
export function liveCommitNumberDraft(
  draft: string,
  currentValue: number,
  min: number,
  max: number,
  clamp: (raw: unknown) => number
): number | undefined {
  const trimmed = draft.trim();
  if (!trimmed || trimmed.endsWith(".")) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    return undefined;
  }
  const clamped = clamp(trimmed);
  return clamped !== currentValue ? clamped : undefined;
}

/** Numeric input that commits valid in-range numbers immediately and clamps out-of-range drafts on blur/Enter. */
export const SettingsNumberInput: React.FC<SettingsNumberInputProps> = ({
  value,
  min,
  max,
  step = 1,
  clamp,
  onCommit,
  label,
  disabled = false,
  className = "",
  containerClassName = "w-28",
}) => {
  const [draft, setDraft] = useState(String(value));
  const focusedRef = useRef(false);
  const initialValueRef = useRef(value);
  const latestRef = useRef({ draft, value, clamp, onCommit });
  latestRef.current = { draft, value, clamp, onCommit };

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(String(value));
    }
  }, [value]);

  useEffect(() => {
    return () => {
      if (!focusedRef.current) return;
      const cur = latestRef.current;
      const res = commitNumberDraft(cur.draft, cur.value, cur.clamp);
      if (res.committed !== undefined) {
        cur.onCommit(res.committed);
      }
    };
  }, []);

  const commitDraft = () => {
    const res = commitNumberDraft(draft, value, clamp);
    setDraft(res.nextDraft);
    if (res.committed !== undefined) {
      onCommit(res.committed);
    }
  };

  return (
    <Input
      type="number"
      label={label}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      value={draft}
      onFocus={() => {
        focusedRef.current = true;
        initialValueRef.current = value;
      }}
      onBlur={() => {
        if (!focusedRef.current) return;
        focusedRef.current = false;
        commitDraft();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commitDraft();
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          focusedRef.current = false;
          const orig = initialValueRef.current;
          setDraft(String(orig));
          if (orig !== value) {
            onCommit(orig);
          }
          e.currentTarget.blur();
        }
      }}
      onChange={(e) => {
        const nextRaw = e.target.value;
        setDraft(nextRaw);
        const immediate = liveCommitNumberDraft(nextRaw, value, min, max, clamp);
        if (immediate !== undefined) {
          onCommit(immediate);
        }
      }}
      className={`font-mono ${className}`}
      containerClassName={containerClassName}
    />
  );
};
