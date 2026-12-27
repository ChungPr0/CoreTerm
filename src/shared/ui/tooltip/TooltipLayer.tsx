import React, { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { TOOLTIP_OFFSCREEN_COORD, UI_Z_INDEX } from "@/shared/defaults";
import { useIsomorphicLayoutEffect } from "../useIsomorphicLayoutEffect";
import {
  computeTooltipPosition,
  type ComputedTooltipPosition,
  type TooltipPlacement,
  type TooltipVariant,
} from "./tooltipPosition";
import { isTooltipAnchorAllowed, type TooltipRegistry } from "./tooltipRegistry";
import { useTooltipDomEvents } from "./useTooltipDomEvents";

/**
 * Isolated leaf overlay that owns all hover/position state so tooltip activity
 * never re-renders `TooltipProvider` or the application component tree.
 */
export const TooltipLayer: React.FC<{ registry: TooltipRegistry }> = ({ registry }) => {
  const tipRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<ComputedTooltipPosition | null>(null);
  const clearPosition = useCallback(() => setPos(null), []);
  const { active, hideTooltip } = useTooltipDomEvents(registry, clearPosition);

  const slotEntry = active?.slotId ? registry.getSlot(active.slotId) : undefined;
  const renderedContent = active
    ? active.slotId
      ? slotEntry?.content ?? null
      : active.text
    : null;
  const effectiveVariant: TooltipVariant = active
    ? active.slotId && slotEntry
      ? slotEntry.variant
      : active.variant
    : "default";
  const effectivePlacement: TooltipPlacement = active
    ? active.slotId && slotEntry
      ? slotEntry.placement
      : active.placement
    : "auto";

  useIsomorphicLayoutEffect(() => {
    if (!active || renderedContent == null || renderedContent === "") {
      setPos((prev) => (prev === null ? prev : null));
      return;
    }
    const anchor = active.anchorEl;
    const tipEl = tipRef.current;
    if (!isTooltipAnchorAllowed(anchor) || !tipEl) {
      setPos((prev) => (prev === null ? prev : null));
      return;
    }

    const update = () => {
      if (!isTooltipAnchorAllowed(anchor) || !tipRef.current) {
        hideTooltip(false);
        return;
      }
      const anchorRect = anchor.getBoundingClientRect();
      if (anchorRect.width === 0 && anchorRect.height === 0) {
        hideTooltip(false);
        return;
      }
      const tipRect = tipRef.current.getBoundingClientRect();
      const nextPos = computeTooltipPosition(
        anchorRect,
        { width: tipRect.width, height: tipRect.height },
        { width: window.innerWidth, height: window.innerHeight },
        effectivePlacement
      );
      setPos((prev) =>
        prev &&
        prev.left === nextPos.left &&
        prev.top === nextPos.top &&
        prev.side === nextPos.side
          ? prev
          : nextPos
      );
    };

    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [active, renderedContent, effectivePlacement, hideTooltip]);

  if (
    !active ||
    renderedContent == null ||
    renderedContent === "" ||
    typeof document === "undefined"
  ) {
    return null;
  }

  const variantClasses =
    effectiveVariant === "unstyled"
      ? ""
      : effectiveVariant === "card"
        ? "rounded-ct-xl border border-ct-border bg-ct-elevated/95 p-2.5 text-xs text-ct-fg shadow-ct-popover backdrop-blur-md"
        : "w-max max-w-[340px] max-h-[200px] overflow-hidden break-words rounded-ct-md border border-ct-border bg-ct-elevated/95 px-2.5 py-1.5 text-[11px] font-medium leading-snug text-ct-fg shadow-ct-popover backdrop-blur-md";

  const animClass = pos
    ? active.warm
      ? "opacity-100"
      : pos.side === "bottom"
        ? "animate-tooltip-in-bottom"
        : pos.side === "top"
          ? "animate-tooltip-in-top"
          : "animate-tooltip-in-fade"
    : "opacity-0";

  return createPortal(
    <div
      ref={tipRef}
      role="tooltip"
      style={
        pos
          ? { left: pos.left, top: pos.top }
          : {
              left: TOOLTIP_OFFSCREEN_COORD,
              top: TOOLTIP_OFFSCREEN_COORD,
              visibility: "hidden",
            }
      }
      className={`pointer-events-none fixed ${UI_Z_INDEX.tooltip} select-none ${variantClasses} ${animClass}`}
    >
      {renderedContent}
    </div>,
    document.body
  );
};
