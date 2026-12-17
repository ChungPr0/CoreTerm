import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FolderOpen, KeyRound, Plus, Search, Server, Settings, Tag } from "lucide-react";
import type { HostProfileSummaryDto } from "../types";
import { useI18n } from "@/shared/i18n";
import { Button, IconButton, Input } from "@/shared/ui";
import { getShortcutChord } from "@/shared/utils/shortcuts";
import { useSettingsStore } from "@/modules/settings/useSettingsStore";
import { getEditableInput } from "@/shared/utils/editableTarget";
import { setElementInert, trapTabWithin } from "@/shared/utils/focusTrap";
import { useHostDrag } from "../hooks/useHostDrag";
import { useGroupDrag } from "../hooks/useGroupDrag";
import { groupAndSortProfiles } from "../utils/hostGrouping";
import { HostDragOverlays } from "./HostDragOverlays";
import { HostGroupList } from "./HostGroupList";

interface HostSidebarProps {
  isOpen: boolean;
  isModalOpen?: boolean;
  onClose: () => void;
  profiles: HostProfileSummaryDto[];
  groups: string[];
  isFiltering?: boolean;
  allTags: string[];
  selectedTag: string | null;
  onSelectTag: (tag: string | null) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onConnectHost: (host: HostProfileSummaryDto) => void;
  onOpenSftp?: (host: HostProfileSummaryDto) => void;
  onCreateNew: () => void;
  onOpenExplorer?: () => void;
  onOpenVault: () => void;
  onOpenSettings: () => void;
  onEditHost: (hostId: string) => void;
  onDuplicateHost: (host: HostProfileSummaryDto) => void;
  onDeleteHost: (host: HostProfileSummaryDto) => void;
  onMoveHostToGroup: (hostId: string, targetGroup: string) => void | Promise<void>;
  onReorderGroups: (orderedNames: string[]) => void | Promise<void>;
  onContextMenuHost?: (e: React.MouseEvent, host: HostProfileSummaryDto) => void;
  onContextMenuGroup?: (e: React.MouseEvent, groupName: string) => void;
  onContextMenuSidebar?: (e: React.MouseEvent) => void;
}

export const HostSidebar: React.FC<HostSidebarProps> = ({
  isOpen,
  isModalOpen = false,
  onClose,
  profiles,
  groups,
  isFiltering = false,
  allTags,
  selectedTag,
  onSelectTag,
  searchQuery,
  onSearchChange,
  onConnectHost,
  onOpenSftp,
  onCreateNew,
  onOpenExplorer,
  onOpenVault,
  onOpenSettings,
  onEditHost,
  onDuplicateHost,
  onDeleteHost,
  onMoveHostToGroup,
  onReorderGroups,
  onContextMenuHost,
  onContextMenuGroup,
  onContextMenuSidebar,
}) => {
  const { t } = useI18n();
  const keybindings = useSettingsStore((s) => s.settings.keybindings);
  const settingsShortcut = getShortcutChord("openSettings", keybindings);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const asideRef = useRef<HTMLElement>(null);
  const backdropMouseDownRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const groupElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevGroupCountsRef = useRef<Map<string, number>>(new Map());

  useLayoutEffect(() => {
    setElementInert(asideRef.current, !isOpen || isModalOpen);
  }, [isOpen, isModalOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const raf = window.requestAnimationFrame(() => {
      if (document.querySelector('[data-modal-panel="true"]')) return;
      searchInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || isModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      if (document.querySelector('[data-modal-panel="true"]')) return;
      trapTabWithin(asideRef.current, e);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, isModalOpen]);

  const groupedProfiles = useMemo(
    () => groupAndSortProfiles(profiles, groups, isFiltering),
    [profiles, groups, isFiltering]
  );

  const groupOrder = useMemo(
    () => groupedProfiles.map(([name]) => name),
    [groupedProfiles]
  );
  const canReorderGroups = !isFiltering && groupOrder.length > 1;

  const { dragPreview, suppressDblClickRef, handleHostPointerDown } = useHostDrag({
    isOpen,
    listScrollRef,
    groupElsRef,
    onDropGroup: (hostId, targetGroup) => {
      const targetKey = targetGroup.trim().toLowerCase();
      setCollapsedGroups((prev) =>
        prev[targetKey] === false ? prev : { ...prev, [targetKey]: false }
      );
      void onMoveHostToGroup(hostId, targetGroup);
    },
  });

  const { groupDragPreview, suppressGroupClickRef, handleGroupPointerDown } =
    useGroupDrag({
      enabled: isOpen && canReorderGroups && !dragPreview,
      groupOrder,
      listScrollRef,
      groupElsRef,
      onReorderGroups: (next) => {
        void onReorderGroups(next);
      },
    });

  useEffect(() => {
    const prevCounts = prevGroupCountsRef.current;
    const nextCounts = new Map<string, number>();
    const clearedEmptyKeys: string[] = [];

    for (const [groupName, items] of groupedProfiles) {
      const key = groupName.trim().toLowerCase();
      nextCounts.set(key, items.length);
      if ((prevCounts.get(key) ?? 0) > 0 && items.length === 0) {
        clearedEmptyKeys.push(key);
      }
    }

    prevGroupCountsRef.current = nextCounts;
    if (clearedEmptyKeys.length > 0) {
      setCollapsedGroups((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const key of clearedEmptyKeys) {
          if (key in next) {
            delete next[key];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, [groupedProfiles]);

  const toggleGroup = (group: string, currentCollapsed: boolean) => {
    const key = group.trim().toLowerCase();
    setCollapsedGroups((prev) => ({ ...prev, [key]: !currentCollapsed }));
  };

  const handleSelectHost = (host: HostProfileSummaryDto) => {
    onConnectHost(host);
    onClose();
  };

  const handleOpenSftp = onOpenSftp
    ? (host: HostProfileSummaryDto) => {
        onOpenSftp(host);
        onClose();
      }
    : undefined;

  return (
    <>
      {isOpen && (
        <div
          onMouseDown={(e) => {
            backdropMouseDownRef.current = e.button === 0 && e.target === e.currentTarget;
          }}
          onClick={(e) => {
            const startedOnBackdrop = backdropMouseDownRef.current;
            backdropMouseDownRef.current = false;
            if (startedOnBackdrop && e.target === e.currentTarget) {
              onClose();
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          className="absolute inset-0 z-30 bg-ct-backdrop backdrop-blur-[1px]"
        />
      )}

      <aside
        ref={asideRef}
        aria-hidden={!isOpen}
        onContextMenu={(e) => {
          if (getEditableInput(e.target) || !onContextMenuSidebar) return;
          e.preventDefault();
          e.stopPropagation();
          onContextMenuSidebar(e);
        }}
        className={`absolute inset-y-0 left-0 z-40 w-72 bg-ct-panel border-r border-ct-border flex flex-col select-none transition-transform duration-200 ease-out ${
          isOpen
            ? "translate-x-0 shadow-ct-modal"
            : "-translate-x-full pointer-events-none shadow-none"
        }`}
      >
        <div className="h-11 px-3 border-b border-ct-border flex items-center justify-between gap-2 shrink-0">
          <div
            data-tauri-drag-region="deep"
            className="flex items-center gap-2 flex-1 min-w-0 h-full"
          >
            <div className="w-6 h-6 rounded-ct-md bg-ct-accent-soft border border-ct-accent-border flex items-center justify-center text-ct-accent-fg shrink-0">
              <Server className="w-3.5 h-3.5" />
            </div>
            <h1 className="text-xs font-bold tracking-wide text-ct-fg uppercase truncate">
              {t("app.title")}
            </h1>
          </div>

          <div className="flex items-center gap-1.5">
            <IconButton
              tabIndex={0}
              onClick={onCreateNew}
              title={t("host.create")}
              tone="accent"
              size="sm"
              bordered
              icon={<Plus className="w-3.5 h-3.5 stroke-[2.5]" />}
            />
            {onOpenExplorer && (
              <IconButton
                tabIndex={0}
                onClick={() => {
                  onOpenExplorer();
                  onClose();
                }}
                title={t("explorer.nav_label")}
                tone="accent"
                size="sm"
                bordered
                icon={<FolderOpen className="w-3.5 h-3.5" />}
              />
            )}
            <IconButton
              tabIndex={0}
              onClick={onOpenVault}
              title={t("vault.title")}
              tone="success"
              size="sm"
              bordered
              icon={<KeyRound className="w-3.5 h-3.5" />}
            />
            <IconButton
              tabIndex={0}
              onClick={onOpenSettings}
              title={`${t("settings.title")} (${settingsShortcut})`}
              tone="default"
              size="sm"
              bordered
              icon={<Settings className="w-3.5 h-3.5" />}
            />
          </div>
        </div>

        <div className="p-2.5 border-b border-ct-border-subtle space-y-2">
          <Input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t("host.search")}
            leftIcon={<Search className="w-3.5 h-3.5 text-ct-fg-subtle" />}
            inputSize="sm"
          />

          {allTags.length > 0 && (
            <div
              role="toolbar"
              aria-label={t("host.tags")}
              onKeyDown={(e) => {
                if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
                const btns = Array.from(
                  e.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-tag-pill]")
                );
                const curIdx = btns.indexOf(e.target as HTMLButtonElement);
                if (curIdx < 0 || btns.length === 0) return;
                e.preventDefault();
                const nextIdx =
                  e.key === "ArrowRight"
                    ? (curIdx + 1) % btns.length
                    : (curIdx - 1 + btns.length) % btns.length;
                btns[nextIdx]?.focus();
                btns[nextIdx]?.click();
              }}
              className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5"
            >
              <Tag className="w-3 h-3 text-ct-fg-subtle shrink-0 mr-0.5" />
              <Button
                variant="outline"
                size="xs"
                active={selectedTag === null}
                data-tag-pill="all"
                tabIndex={selectedTag === null || !allTags.includes(selectedTag) ? 0 : -1}
                onClick={() => onSelectTag(null)}
                className="!h-5 !px-2 !text-[10px]"
              >
                {t("host.all_tags")}
              </Button>
              {allTags.map((tag) => (
                <Button
                  key={tag}
                  variant="outline"
                  size="xs"
                  active={selectedTag === tag}
                  data-tag-pill={tag}
                  tabIndex={selectedTag === tag ? 0 : -1}
                  onClick={() => onSelectTag(selectedTag === tag ? null : tag)}
                  className="!h-5 !px-2 !text-[10px]"
                >
                  #{tag}
                </Button>
              ))}
            </div>
          )}
        </div>

        <HostGroupList
          listScrollRef={listScrollRef}
          groupElsRef={groupElsRef}
          groupedProfiles={groupedProfiles}
          collapsedGroups={collapsedGroups}
          dragPreview={dragPreview}
          groupDragPreview={groupDragPreview}
          suppressDblClickRef={suppressDblClickRef}
          suppressGroupClickRef={suppressGroupClickRef}
          onToggleGroup={toggleGroup}
          onPointerDownGroup={handleGroupPointerDown}
          onPointerDownHost={handleHostPointerDown}
          onSelectHost={handleSelectHost}
          onOpenSftp={handleOpenSftp}
          onDuplicateHost={onDuplicateHost}
          onEditHost={onEditHost}
          onDeleteHost={onDeleteHost}
          onContextMenuHost={onContextMenuHost}
          onContextMenuGroup={onContextMenuGroup}
        />

        <div className="p-2.5 border-t border-ct-border text-[11px] text-ct-fg-subtle">
          {t("app.total_hosts")}: {profiles.length}
        </div>
      </aside>

      <HostDragOverlays dragPreview={dragPreview} groupDragPreview={groupDragPreview} />
    </>
  );
};
