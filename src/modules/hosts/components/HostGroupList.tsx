import React from "react";
import { ChevronDown, ChevronRight, Folder, Server } from "lucide-react";
import type { HostProfileSummaryDto } from "../types";
import type { HostDragPreview } from "../hooks/useHostDrag";
import type { GroupDragPreview } from "../hooks/useGroupDrag";
import { useI18n } from "@/shared/i18n";
import { MenuItemButton } from "@/shared/ui";
import { HostCard } from "./HostCard";

interface HostGroupListProps {
  listScrollRef: React.RefObject<HTMLDivElement>;
  groupElsRef: React.MutableRefObject<Map<string, HTMLDivElement>>;
  groupedProfiles: Array<[string, HostProfileSummaryDto[]]>;
  collapsedGroups: Record<string, boolean>;
  dragPreview: HostDragPreview | null;
  groupDragPreview: GroupDragPreview | null;
  suppressDblClickRef: React.MutableRefObject<boolean>;
  suppressGroupClickRef: React.MutableRefObject<boolean>;
  onToggleGroup: (group: string, currentCollapsed: boolean) => void;
  onPointerDownGroup: (
    e: React.PointerEvent<HTMLButtonElement>,
    groupName: string,
    count: number
  ) => void;
  onPointerDownHost: (
    e: React.PointerEvent<HTMLDivElement>,
    host: HostProfileSummaryDto,
    groupName: string
  ) => void;
  onSelectHost: (host: HostProfileSummaryDto) => void;
  onOpenSftp?: (host: HostProfileSummaryDto) => void;
  onDuplicateHost: (host: HostProfileSummaryDto) => void;
  onEditHost: (hostId: string) => void;
  onDeleteHost: (host: HostProfileSummaryDto) => void;
  onContextMenuHost?: (e: React.MouseEvent, host: HostProfileSummaryDto) => void;
  onContextMenuGroup?: (e: React.MouseEvent, groupName: string) => void;
}

const DropInsertLine: React.FC<{ pos: string }> = ({ pos }) => (
  <div className={`pointer-events-none absolute left-1 right-1 ${pos} z-20 flex items-center`}>
    <span className="h-1.5 w-1.5 -ml-0.5 rounded-full bg-ct-accent shrink-0" />
    <span className="h-[2px] flex-1 rounded-full bg-ct-accent shadow-ct-sm" />
  </div>
);

export const HostGroupList: React.FC<HostGroupListProps> = ({
  listScrollRef,
  groupElsRef,
  groupedProfiles,
  collapsedGroups,
  dragPreview,
  groupDragPreview,
  suppressDblClickRef,
  suppressGroupClickRef,
  onToggleGroup,
  onPointerDownGroup,
  onPointerDownHost,
  onSelectHost,
  onOpenSftp,
  onDuplicateHost,
  onEditHost,
  onDeleteHost,
  onContextMenuHost,
  onContextMenuGroup,
}) => {
  const { t } = useI18n();

  return (
    <div ref={listScrollRef} className="flex-1 overflow-y-auto py-1 pl-1.5 pr-[1px]">
      {groupedProfiles.length === 0 ? (
        <div className="text-center py-10 px-4">
          <Server className="w-8 h-8 text-ct-fg-subtle mx-auto mb-2" />
          <p className="text-xs text-ct-fg-muted font-medium">{t("host.empty")}</p>
        </div>
      ) : (
        groupedProfiles.map(([groupName, items], index) => {
          const groupKey = groupName.trim().toLowerCase();
          const isCollapsed = collapsedGroups[groupKey] ?? items.length === 0;
          const isDropTarget =
            !!dragPreview &&
            dragPreview.overGroup?.toLowerCase() === groupKey &&
            dragPreview.sourceGroup.toLowerCase() !== groupKey;
          const isGroupDragged =
            groupDragPreview?.groupName.toLowerCase() === groupKey;
          const showLineBefore = groupDragPreview?.insertIndex === index;
          const showLineAfter =
            index === groupedProfiles.length - 1 &&
            groupDragPreview?.insertIndex === groupedProfiles.length;

          return (
            <div
              key={groupName}
              ref={(el) => {
                if (el) groupElsRef.current.set(groupName, el);
                else groupElsRef.current.delete(groupName);
              }}
              onContextMenu={(e) => {
                if (!onContextMenuGroup) return;
                e.preventDefault();
                e.stopPropagation();
                onContextMenuGroup(e, groupName);
              }}
              // Keep fixed p-1 padding so drop-target highlight never expands group height.
              className={`relative space-y-1 p-1 rounded-ct-lg transition-colors ${
                isDropTarget ? "bg-ct-accent-soft ring-1 ring-inset ring-ct-ring" : ""
              } ${isGroupDragged ? "opacity-45" : ""}`}
            >
              {showLineBefore && <DropInsertLine pos="-top-px" />}
              {showLineAfter && <DropInsertLine pos="-bottom-px" />}

              <MenuItemButton
                compact
                tabIndex={0}
                active={isDropTarget}
                onPointerDown={(e) => onPointerDownGroup(e, groupName, items.length)}
                onClick={() => {
                  if (suppressGroupClickRef.current) return;
                  onToggleGroup(groupName, isCollapsed);
                }}
                className="text-[11px] font-semibold"
              >
                <div className="flex items-center gap-1.5 truncate">
                  {isCollapsed ? (
                    <ChevronRight className="w-3.5 h-3.5 text-ct-fg-subtle shrink-0" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-ct-fg-subtle shrink-0" />
                  )}
                  <Folder className="w-3.5 h-3.5 text-ct-accent-fg shrink-0" />
                  <span className="truncate">{groupName}</span>
                </div>
                <span className="px-1.5 py-0.5 rounded-full bg-ct-subtle text-[10px] text-ct-fg-muted font-mono">
                  {items.length}
                </span>
              </MenuItemButton>

              {!isCollapsed && (
                <div className="space-y-1 pl-2">
                  {items.length === 0 ? (
                    <div
                      className={`px-3 py-2.5 rounded-ct-md border border-dashed text-[11px] text-center transition-colors ${
                        isDropTarget
                          ? "border-ct-accent-border text-ct-accent-fg bg-ct-accent-soft"
                          : dragPreview
                          ? "border-ct-border-strong text-ct-fg-muted bg-ct-surface"
                          : "border-ct-border text-ct-fg-subtle bg-ct-surface"
                      }`}
                    >
                      {t("group.empty_drop_hint")}
                    </div>
                  ) : (
                    items.map((host) => (
                      <HostCard
                        key={host.id}
                        host={host}
                        groupName={groupName}
                        isDragging={dragPreview?.host.id === host.id}
                        onPointerDown={onPointerDownHost}
                        onConnect={onSelectHost}
                        onOpenSftp={onOpenSftp}
                        onDuplicate={onDuplicateHost}
                        onEdit={onEditHost}
                        onDelete={onDeleteHost}
                        onContextMenu={onContextMenuHost}
                        shouldSuppressDblClick={() => suppressDblClickRef.current}
                      />
                    ))
                  )}
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
};
