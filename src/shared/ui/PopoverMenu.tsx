import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useIsomorphicLayoutEffect } from "./useIsomorphicLayoutEffect";

export type PopoverSurface = "elevated" | "glass" | "none";

export interface PopoverAnchorPoint {
  x: number;
  y: number;
}

export interface PopoverAnchorRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PopoverMenuProps {
  isOpen: boolean;
  onClose: () => void;
  anchorRef?: React.RefObject<HTMLElement | null>;
  anchorPoint?: PopoverAnchorPoint;
  anchorRect?: PopoverAnchorRect;
  portal?: boolean;
  surface?: PopoverSurface;
  matchAnchorWidth?: boolean;
  maxHeightPx?: number;
  pointOffsetY?: number;
  swallowOutsideClick?: boolean;
  closeOnBlur?: boolean;
  style?: React.CSSProperties;
  className?: string;
  onContextMenu?: React.MouseEventHandler<HTMLDivElement>;
  children: React.ReactNode;
}

const SURFACE_CLASSES: Record<PopoverSurface, string> = {
  elevated: "rounded-ct-md border border-ct-border bg-ct-elevated shadow-ct-popover",
  glass:
    "rounded-ct-xl border border-ct-border bg-ct-elevated/95 backdrop-blur-md shadow-ct-popover",
  none: "",
};

function clampPointPosition(
  rawX: number,
  rawY: number,
  width: number,
  height: number,
  offsetY: number
): { left: number; top: number } {
  const pad = 8;
  const fitsBelow = rawY + offsetY + height + pad <= window.innerHeight;
  const preferredTop = fitsBelow ? rawY + offsetY : rawY - height - offsetY;
  return {
    left: Math.max(pad, Math.min(rawX, window.innerWidth - width - pad)),
    top: Math.max(pad, Math.min(preferredTop, window.innerHeight - height - pad)),
  };
}

export const PopoverMenu: React.FC<PopoverMenuProps> = ({
  isOpen,
  onClose,
  anchorRef,
  anchorPoint,
  anchorRect,
  portal = false,
  surface = "none",
  matchAnchorWidth = false,
  maxHeightPx,
  pointOffsetY = 8,
  swallowOutsideClick = false,
  closeOnBlur = false,
  style,
  className = "",
  onContextMenu,
  children,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [computedStyle, setComputedStyle] = useState<React.CSSProperties>(() =>
    anchorPoint
      ? { position: "fixed", left: anchorPoint.x, top: anchorPoint.y + pointOffsetY }
      : {}
  );

  useIsomorphicLayoutEffect(() => {
    if (!isOpen) return;

    if (anchorPoint) {
      const updatePoint = () => {
        const el = menuRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const clamped = clampPointPosition(
          anchorPoint.x,
          anchorPoint.y,
          rect.width,
          rect.height,
          pointOffsetY
        );
        setComputedStyle({ position: "fixed", left: clamped.left, top: clamped.top });
      };
      updatePoint();
      window.addEventListener("resize", updatePoint);
      return () => window.removeEventListener("resize", updatePoint);
    }

    if (!portal && !anchorRect) return;
    if (!anchorRef && !anchorRect) return;

    const updatePosition = () => {
      const rect = anchorRect
        ? {
            left: anchorRect.left,
            top: anchorRect.top,
            right: anchorRect.left + anchorRect.width,
            bottom: anchorRect.top + anchorRect.height,
            width: anchorRect.width,
            height: anchorRect.height,
          }
        : anchorRef?.current?.getBoundingClientRect();
      if (!rect) return;
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        onClose();
        return;
      }
      const gap = 4;
      const pad = 8;
      const desiredMaxH = maxHeightPx ?? 224;
      const rawMenuH = menuRef.current?.scrollHeight ?? desiredMaxH;
      const estH = Math.min(rawMenuH || desiredMaxH, desiredMaxH);
      const spaceBelow = window.innerHeight - rect.bottom - gap - pad;
      const spaceAbove = rect.top - gap - pad;
      const openUp = spaceBelow < estH && spaceAbove > spaceBelow;

      const left = Math.max(
        pad,
        Math.min(rect.left, window.innerWidth - rect.width - pad)
      );

      setComputedStyle({
        position: "fixed",
        left,
        width: matchAnchorWidth ? rect.width : undefined,
        minWidth: rect.width,
        ...(openUp
          ? {
              bottom: window.innerHeight - rect.top + gap,
              maxHeight: Math.max(96, Math.min(desiredMaxH, spaceAbove)),
            }
          : {
              top: rect.bottom + gap,
              maxHeight: Math.max(96, Math.min(desiredMaxH, spaceBelow)),
            }),
      });
    };

    updatePosition();

    const onScroll = (e: Event) => {
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) {
        return;
      }
      updatePosition();
    };

    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [
    isOpen,
    portal,
    anchorRef,
    anchorPoint?.x,
    anchorPoint?.y,
    anchorRect?.left,
    anchorRect?.top,
    anchorRect?.width,
    anchorRect?.height,
    pointOffsetY,
    matchAnchorWidth,
    maxHeightPx,
    onClose,
  ]);

  useEffect(() => {
    if (!isOpen) return;

    const armClickSwallow = () => {
      const swallowClick = (ev: MouseEvent) => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      const disarm = () => {
        window.setTimeout(() => {
          window.removeEventListener("click", swallowClick, true);
        }, 50);
      };
      window.addEventListener("click", swallowClick, true);
      window.addEventListener("pointerup", disarm, { capture: true, once: true });
      window.addEventListener("pointercancel", disarm, { capture: true, once: true });
      window.addEventListener("blur", disarm, { once: true });
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (e.button !== 2 && anchorRef?.current?.contains(target)) return;
      if (swallowOutsideClick && e.button === 0) {
        e.preventDefault();
        e.stopPropagation();
        armClickSwallow();
      }
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const onBlur = () => {
      if (closeOnBlur) onClose();
    };

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    if (closeOnBlur) window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      if (closeOnBlur) window.removeEventListener("blur", onBlur);
    };
  }, [isOpen, onClose, anchorRef, swallowOutsideClick, closeOnBlur]);

  if (!isOpen) return null;

  const useComputed = Boolean(anchorPoint || anchorRect || portal);
  const content = (
    <div
      ref={menuRef}
      data-popover-menu="true"
      style={useComputed ? { ...computedStyle, ...style } : style}
      onContextMenu={onContextMenu}
      className={`animate-menu-in ${SURFACE_CLASSES[surface]} ${className}`.trim()}
    >
      {children}
    </div>
  );

  if (portal && typeof document !== "undefined") {
    return createPortal(content, document.body);
  }

  return content;
};

PopoverMenu.displayName = "PopoverMenu";
