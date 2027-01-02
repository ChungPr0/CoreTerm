import React from "react";
import { ArrowRight, Folder, KeyRound, Lock } from "lucide-react";
import { UI_Z_INDEX } from "@/shared/defaults";
import type { HostDragPreview } from "../hooks/useHostDrag";
import type { GroupDragPreview } from "../hooks/useGroupDrag";

const DRAG_PREVIEW_PILL_CLASS = `fixed ${UI_Z_INDEX.dragOverlay} pointer-events-none flex items-center gap-2 px-2.5 py-1.5 rounded-ct-lg bg-ct-elevated border border-ct-accent-border shadow-ct-popover text-xs select-none`;

interface HostDragOverlaysProps {
  dragPreview: HostDragPreview | null;
  groupDragPreview: GroupDragPreview | null;
}

export const HostDragOverlays: React.FC<HostDragOverlaysProps> = ({
  dragPreview,
  groupDragPreview,
}) => (
  <>
    {dragPreview && (
      <div
        style={{
          left: Math.min(dragPreview.clientX + 12, window.innerWidth - 230),
          top: Math.max(8, Math.min(dragPreview.clientY + 12, window.innerHeight - 44)),
        }}
        className={`${DRAG_PREVIEW_PILL_CLASS} max-w-[220px]`}
      >
        {dragPreview.host.auth_method === "SSH_KEY" ? (
          <KeyRound className="w-3 h-3 text-ct-success-fg shrink-0" />
        ) : (
          <Lock className="w-3 h-3 text-ct-warning-fg shrink-0" />
        )}
        <span className="font-semibold text-ct-fg truncate">
          {dragPreview.host.alias}
        </span>
        {dragPreview.overGroup &&
          dragPreview.overGroup.toLowerCase() !== dragPreview.sourceGroup.toLowerCase() && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-ct-xs bg-ct-accent-soft text-ct-accent-fg text-[10px] font-medium shrink-0 max-w-[90px]">
              <ArrowRight className="w-2.5 h-2.5 shrink-0" />
              <span className="truncate">{dragPreview.overGroup}</span>
            </span>
          )}
      </div>
    )}

    {groupDragPreview && (
      <div
        style={{
          left: Math.min(groupDragPreview.clientX + 12, window.innerWidth - 220),
          top: Math.max(8, Math.min(groupDragPreview.clientY + 12, window.innerHeight - 40)),
        }}
        className={`${DRAG_PREVIEW_PILL_CLASS} max-w-[210px]`}
      >
        <Folder className="w-3.5 h-3.5 text-ct-accent-fg shrink-0" />
        <span className="font-semibold text-ct-fg truncate">
          {groupDragPreview.groupName}
        </span>
        <span className="px-1.5 py-0.5 rounded-full bg-ct-subtle text-[10px] text-ct-fg-muted font-mono shrink-0">
          {groupDragPreview.count}
        </span>
      </div>
    )}
  </>
);
