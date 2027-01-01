import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Folder } from "lucide-react";
import { TOAST_COPY_MS, UI_Z_INDEX } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import { copyText } from "@/shared/utils/clipboard";
import {
  computeVisibleCrumbs,
  formatMiddlePathText,
  middleTruncateSegment,
  splitLocalCrumbs,
  splitRemoteCrumbs,
  stringDisplayCols,
} from "@/shared/utils/path";
import { useOptionalAlert } from "./AlertProvider";
import { BreadcrumbItem } from "./BreadcrumbItem";
import { MenuItemButton } from "./MenuItemButton";
import { PopoverMenu } from "./PopoverMenu";
import { sanitizeTooltipText, type TooltipPlacement } from "./Tooltip";
import { useIsomorphicLayoutEffect } from "./useIsomorphicLayoutEffect";

export interface PathDisplayProps {
  path: string;
  variant?: "inline" | "crumbs";
  kind?: "local" | "remote";
  interactive?: boolean;
  suffix?: string;
  copyable?: boolean;
  showTooltip?: boolean;
  tooltipPlacement?: TooltipPlacement;
  onCopy?: (copiedText: string) => void;
  onNavigate?: (targetPath: string) => void;
  onEditPath?: () => void;
  className?: string;
}

interface CrumbMetrics {
  segmentWidths: number[];
  sepWidth: number;
  ellipsisWidth: number;
}

const EMPTY_METRICS: CrumbMetrics = {
  segmentWidths: [],
  sepWidth: 16,
  ellipsisWidth: 24,
};

const INTERACTIVE_SPACER_MIN_PX = 28;
const INTERACTIVE_SPACER_BUDGET_PX = INTERACTIVE_SPACER_MIN_PX + 2;
const CRUMB_GAP_PAIR_PX = 4;

function inferPathKind(rawPath: string): "local" | "remote" {
  const trimmed = rawPath.trim();
  return /^[a-zA-Z]:[\\/]/.test(trimmed) || trimmed.includes("\\")
    ? "local"
    : "remote";
}

function sameNumberArray(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function readContentWidth(el: HTMLElement): number {
  const style = window.getComputedStyle(el);
  const padX =
    (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  return Math.max(0, Math.floor(el.clientWidth - padX));
}

export const PathDisplay: React.FC<PathDisplayProps> = ({
  path,
  variant = "inline",
  kind,
  interactive = false,
  suffix,
  copyable = !interactive,
  showTooltip = true,
  tooltipPlacement = "auto",
  onCopy,
  onNavigate,
  onEditPath,
  className = "",
}) => {
  const { t } = useI18n();
  const alert = useOptionalAlert();

  const containerRef = useRef<HTMLDivElement>(null);
  const charProbeRef = useRef<HTMLSpanElement>(null);
  const measureRowRef = useRef<HTMLDivElement>(null);
  const ellipsisRef = useRef<HTMLButtonElement>(null);

  const [containerWidth, setContainerWidth] = useState(0);
  const [charWidth, setCharWidth] = useState(0);
  const [metrics, setMetrics] = useState<CrumbMetrics>(EMPTY_METRICS);
  const [menuOpen, setMenuOpen] = useState(false);

  const resolvedKind = kind ?? inferPathKind(path);
  const trimmedSuffix = suffix?.trim() ?? "";
  const fullText = trimmedSuffix ? `${path} ${trimmedSuffix}` : path;

  const crumbs = useMemo(() => {
    if (variant !== "crumbs") return [];
    return resolvedKind === "local" ? splitLocalCrumbs(path) : splitRemoteCrumbs(path);
  }, [variant, resolvedKind, path]);

  useIsomorphicLayoutEffect(() => {
    const el = containerRef.current;
    if (!el || typeof window === "undefined") return;

    const initialWidth = readContentWidth(el);
    setContainerWidth((prev) => (prev === initialWidth ? prev : initialWidth));

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const next = Math.max(0, Math.floor(entry.contentRect.width));
      setContainerWidth((prev) => (prev === next ? prev : next));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [variant]);

  const hasWidth = containerWidth > 0;

  useIsomorphicLayoutEffect(() => {
    if (variant !== "inline") return;
    const probe = charProbeRef.current;
    if (!probe) return;
    const w = probe.getBoundingClientRect().width / 10;
    if (w > 0) {
      setCharWidth((prev) => (Math.abs(prev - w) < 0.05 ? prev : w));
    }
  }, [variant, hasWidth, className]);

  useIsomorphicLayoutEffect(() => {
    if (variant !== "crumbs") return;
    const row = measureRowRef.current;
    if (!row || crumbs.length === 0) {
      setMetrics((prev) => (prev === EMPTY_METRICS ? prev : EMPTY_METRICS));
      return;
    }
    const crumbEls = row.querySelectorAll<HTMLElement>("[data-measure-crumb]");
    const sepEl = row.querySelector<HTMLElement>("[data-measure-sep]");
    const ellipsisEl = row.querySelector<HTMLElement>("[data-measure-ellipsis]");
    if (crumbEls.length !== crumbs.length || !sepEl || !ellipsisEl) return;

    const segmentWidths = Array.from(crumbEls, (el) =>
      Math.ceil(el.getBoundingClientRect().width)
    );
    const rawSepWidth = Math.ceil(sepEl.getBoundingClientRect().width);
    const ellipsisWidth = Math.ceil(ellipsisEl.getBoundingClientRect().width);

    if (rawSepWidth <= 0 || segmentWidths.some((w) => w <= 0)) return;
    const sepWidth = rawSepWidth + CRUMB_GAP_PAIR_PX;

    setMetrics((prev) =>
      prev.sepWidth === sepWidth &&
      prev.ellipsisWidth === ellipsisWidth &&
      sameNumberArray(prev.segmentWidths, segmentWidths)
        ? prev
        : { segmentWidths, sepWidth, ellipsisWidth }
    );
  }, [variant, crumbs, interactive, hasWidth, className]);

  const crumbLayout = useMemo(() => {
    if (variant !== "crumbs") {
      return { root: null, hidden: [], tail: [], lastSegmentBudgetPx: null };
    }
    const effectiveWidth =
      containerWidth > 0
        ? Math.max(
            0,
            containerWidth - (interactive ? INTERACTIVE_SPACER_BUDGET_PX : 0)
          )
        : 0;
    return computeVisibleCrumbs(
      crumbs,
      metrics.segmentWidths,
      effectiveWidth,
      metrics.sepWidth,
      metrics.ellipsisWidth
    );
  }, [variant, crumbs, metrics, containerWidth, interactive]);

  useEffect(() => {
    if (menuOpen && crumbLayout.hidden.length === 0) {
      setMenuOpen(false);
    }
  }, [menuOpen, crumbLayout.hidden.length]);

  useEffect(() => {
    setMenuOpen(false);
  }, [path, resolvedKind]);

  const handleDoubleClickCopy = (e: React.MouseEvent) => {
    if (!copyable || !fullText) return;
    e.stopPropagation();
    if (onCopy) {
      onCopy(fullText);
      return;
    }
    void copyText(fullText);
    alert?.info(t("files.copied"), TOAST_COPY_MS);
  };

  const tooltipAttrs =
    showTooltip && !menuOpen && fullText
      ? {
          "data-tooltip": fullText,
          "data-tooltip-placement": tooltipPlacement,
        }
      : {};

  if (variant === "inline") {
    const cleanFull = sanitizeTooltipText(fullText);
    const fullCols = stringDisplayCols(cleanFull);
    const maxChars =
      containerWidth > 0 && charWidth > 0
        ? Math.max(4, Math.floor(Math.max(0, containerWidth - 2) / charWidth))
        : 0;
    const displayText = sanitizeTooltipText(
      formatMiddlePathText(path, maxChars, suffix)
    );

    return (
      <div
        ref={containerRef}
        {...tooltipAttrs}
        onDoubleClick={copyable ? handleDoubleClickCopy : undefined}
        className={`relative block min-w-0 max-w-full overflow-hidden whitespace-nowrap text-ellipsis font-mono ${
          copyable ? "select-none" : ""
        } ${className}`}
      >
        <span
          ref={charProbeRef}
          aria-hidden="true"
          className="pointer-events-none invisible absolute top-0 left-0 inline-block w-[10ch]"
        />
        {displayText}
        {fullCols > 0 && (
          <span
            aria-hidden="true"
            style={{ width: `${fullCols}ch` }}
            className="pointer-events-none block h-0"
          />
        )}
      </div>
    );
  }

  const formatCrumbLabel = (rawLabel: string, isLast: boolean): string => {
    const clean = sanitizeTooltipText(rawLabel);
    if (!isLast || crumbLayout.lastSegmentBudgetPx === null) return clean;
    const fullLastPx = metrics.segmentWidths[crumbs.length - 1] ?? 0;
    if (fullLastPx <= 0) return clean;
    const padPx = interactive ? 8 : 4;
    const availTextPx = Math.max(0, crumbLayout.lastSegmentBudgetPx - padPx);
    const fullTextPx = Math.max(1, fullLastPx - padPx);
    const avgCharPx = fullTextPx / Math.max(1, stringDisplayCols(clean));
    const maxChars = Math.max(4, Math.floor(availTextPx / avgCharPx));
    return middleTruncateSegment(clean, maxChars);
  };

  const rootIsLast = crumbLayout.tail.length === 0;
  const lastTruncated = crumbLayout.lastSegmentBudgetPx !== null;
  const rootLabel = crumbLayout.root
    ? formatCrumbLabel(crumbLayout.root.label, rootIsLast)
    : "";

  return (
    <div
      ref={containerRef}
      {...tooltipAttrs}
      onClick={
        interactive
          ? (e) => {
              if (e.target === e.currentTarget) onEditPath?.();
            }
          : undefined
      }
      onDoubleClick={!interactive && copyable ? handleDoubleClickCopy : undefined}
      className={`relative flex w-full min-w-0 items-center gap-0.5 overflow-hidden font-mono select-none ${className}`}
    >
      <div
        ref={measureRowRef}
        aria-hidden="true"
        className="pointer-events-none invisible absolute top-0 left-0 flex items-center gap-0.5 whitespace-nowrap select-none"
      >
        <span data-measure-sep="true" className="inline-flex shrink-0">
          <ChevronRight className="h-3 w-3 shrink-0" />
        </span>
        <span
          data-measure-ellipsis="true"
          className={
            interactive
              ? "inline-flex h-5 items-center px-1 font-semibold whitespace-nowrap"
              : "px-0.5 whitespace-nowrap"
          }
        >
          ...
        </span>
        {crumbs.map((c, idx) => (
          <span
            key={c.path}
            data-measure-crumb="true"
            className={
              interactive
                ? "inline-flex h-5 items-center px-1 font-semibold whitespace-nowrap"
                : idx === crumbs.length - 1
                  ? "px-0.5 font-semibold whitespace-nowrap"
                  : "px-0.5 whitespace-nowrap"
            }
          >
            {sanitizeTooltipText(c.label)}
          </span>
        ))}
      </div>

      {crumbLayout.root &&
        (interactive ? (
          <BreadcrumbItem
            key={crumbLayout.root.path}
            active={rootIsLast}
            lockMode={rootIsLast ? "stretch" : "fixed"}
            lockKey={rootLabel}
            className={rootIsLast && lastTruncated ? "min-w-0 shrink" : "shrink-0"}
            onClick={
              rootIsLast ? undefined : () => onNavigate?.(crumbLayout.root!.path)
            }
            onDoubleClick={(e) => {
              e.stopPropagation();
              if (rootIsLast) onEditPath?.();
            }}
          >
            {rootLabel}
          </BreadcrumbItem>
        ) : (
          <span
            className={
              rootIsLast
                ? lastTruncated
                  ? "min-w-0 truncate whitespace-nowrap px-0.5 font-semibold text-ct-fg"
                  : "shrink-0 whitespace-nowrap px-0.5 font-semibold text-ct-fg"
                : "shrink-0 whitespace-nowrap px-0.5 text-ct-fg-muted"
            }
          >
            {rootLabel}
          </span>
        ))}

      {crumbLayout.hidden.length > 0 && (
        <>
          <ChevronRight className="h-3 w-3 shrink-0 text-ct-fg-subtle" />
          {interactive ? (
            <>
              <BreadcrumbItem
                ref={ellipsisRef}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                className="shrink-0"
                onClick={() => setMenuOpen((v) => !v)}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                ...
              </BreadcrumbItem>
              <PopoverMenu
                portal
                isOpen={menuOpen}
                onClose={() => setMenuOpen(false)}
                anchorRef={ellipsisRef}
                className={`${UI_Z_INDEX.popover} min-w-[160px] max-w-[280px] overflow-y-auto rounded-ct-md border border-ct-border bg-ct-elevated p-1 shadow-ct-popover`}
              >
                {crumbLayout.hidden.map((h) => (
                  <MenuItemButton
                    key={h.path}
                    compact
                    data-tooltip={h.path}
                    onClick={() => {
                      setMenuOpen(false);
                      onNavigate?.(h.path);
                    }}
                    className="text-[11px]"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Folder className="h-3.5 w-3.5 shrink-0 text-ct-warning-fg" />
                      <span className="truncate font-mono">
                        {sanitizeTooltipText(h.label)}
                      </span>
                    </span>
                  </MenuItemButton>
                ))}
              </PopoverMenu>
            </>
          ) : (
            <span className="shrink-0 whitespace-nowrap px-0.5 text-ct-fg-subtle">
              ...
            </span>
          )}
        </>
      )}

      {crumbLayout.tail.map((c, idx) => {
        const isLast = idx === crumbLayout.tail.length - 1;
        const label = formatCrumbLabel(c.label, isLast);
        return (
          <React.Fragment key={c.path}>
            <ChevronRight className="h-3 w-3 shrink-0 text-ct-fg-subtle" />
            {interactive ? (
              <BreadcrumbItem
                active={isLast}
                lockMode={isLast ? "stretch" : "fixed"}
                lockKey={label}
                className={isLast && lastTruncated ? "min-w-0 shrink" : "shrink-0"}
                onClick={isLast ? undefined : () => onNavigate?.(c.path)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (isLast) onEditPath?.();
                }}
              >
                {label}
              </BreadcrumbItem>
            ) : (
              <span
                className={
                  isLast
                    ? lastTruncated
                      ? "min-w-0 truncate whitespace-nowrap px-0.5 font-semibold text-ct-fg"
                      : "shrink-0 whitespace-nowrap px-0.5 font-semibold text-ct-fg"
                    : "shrink-0 whitespace-nowrap px-0.5 text-ct-fg-muted"
                }
              >
                {label}
              </span>
            )}
          </React.Fragment>
        );
      })}

      {interactive && (
        <div
          className="min-w-[28px] flex-1 self-stretch cursor-text"
          onClick={() => onEditPath?.()}
        />
      )}
    </div>
  );
};

PathDisplay.displayName = "PathDisplay";
