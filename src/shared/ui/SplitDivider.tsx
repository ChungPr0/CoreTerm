import React, { useState } from "react";
import { useWindowMouseDrag } from "@/shared/hooks/useWindowMouseDrag";

export interface SplitDividerProps {
  /** `"horizontal"` divides top/bottom panes; `"vertical"` divides left/right panes. */
  orientation: "horizontal" | "vertical";
  /** Return a mousemove handler to initiate a window-level resize drag. */
  onDragStart?: (
    e: React.MouseEvent<HTMLDivElement>
  ) => ((ev: MouseEvent) => void) | void;
  /** Invoked on double-click to restore the default split size/ratio. */
  onReset?: () => void;
  /** Invoked on right-click after preventing default and stopping propagation. */
  onContextMenu?: (e: React.MouseEvent<HTMLDivElement>) => void;
  className?: string;
}

export const SplitDivider: React.FC<SplitDividerProps> = ({
  orientation,
  onDragStart,
  onReset,
  onContextMenu,
  className,
}) => {
  const startMouseDrag = useWindowMouseDrag();
  const [isDragging, setIsDragging] = useState(false);
  const isHorizontal = orientation === "horizontal";

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !onDragStart) return;
    e.preventDefault();
    const onMove = onDragStart(e);
    if (typeof onMove !== "function") return;
    setIsDragging(true);
    startMouseDrag({
      cursor: isHorizontal ? "row-resize" : "col-resize",
      lockUserSelect: true,
      onMove,
      onEnd: () => setIsDragging(false),
    });
  };

  return (
    <div
      role="separator"
      aria-orientation={orientation}
      onMouseDown={handleMouseDown}
      onDoubleClick={
        onReset
          ? (e) => {
              e.stopPropagation();
              onReset();
            }
          : undefined
      }
      onContextMenu={
        onContextMenu
          ? (e) => {
              e.preventDefault();
              e.stopPropagation();
              onContextMenu(e);
            }
          : undefined
      }
      className={`group relative z-10 shrink-0 select-none bg-ct-border ${
        isHorizontal
          ? "h-px w-full cursor-row-resize"
          : "w-px self-stretch cursor-col-resize"
      }${className ? ` ${className}` : ""}`}
    >
      <div
        aria-hidden="true"
        className={
          isHorizontal
            ? "absolute -inset-y-1 inset-x-0"
            : "absolute -inset-x-1 inset-y-0"
        }
      />
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute bg-ct-accent transition-opacity duration-100 ${
          isHorizontal
            ? "inset-x-0 top-1/2 h-0.5 -translate-y-1/2"
            : "inset-y-0 left-1/2 w-0.5 -translate-x-1/2"
        } ${isDragging ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
      />
    </div>
  );
};

SplitDivider.displayName = "SplitDivider";
