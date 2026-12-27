import { useCallback, useMemo, useRef } from "react";
import { getEditableInput } from "@/shared/utils/editableTarget";
import type { FileItem } from "../types";
import { findTypeaheadIndex } from "../utils/fileListUtils";

const TYPEAHEAD_RESET_MS = 750;

interface UseFileSelectionOptions {
  visibleItems: FileItem[];
  selected: string[];
  onSelect: (paths: string[]) => void;
  onNavigate: (path: string) => void;
  onOpenFile?: (item: FileItem) => void;
  onBack?: () => void;
  onForward?: () => void;
  onUp: () => void;
  onRenameItem: (item: FileItem) => void;
  onDeletePaths: (paths: string[]) => void;
}

export function useFileSelection({
  visibleItems,
  selected,
  onSelect,
  onNavigate,
  onOpenFile,
  onBack,
  onForward,
  onUp,
  onRenameItem,
  onDeletePaths,
}: UseFileSelectionOptions) {
  const lastAnchorRef = useRef<string | null>(null);
  const typeaheadRef = useRef<{ query: string; at: number }>({ query: "", at: 0 });
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const handleRowClick = useCallback(
    (item: FileItem, idx: number, e: React.MouseEvent) => {
      if (e.shiftKey && lastAnchorRef.current) {
        const anchorIdx = visibleItems.findIndex((i) => i.path === lastAnchorRef.current);
        if (anchorIdx >= 0) {
          const [from, to] = anchorIdx < idx ? [anchorIdx, idx] : [idx, anchorIdx];
          onSelect(visibleItems.slice(from, to + 1).map((i) => i.path));
          return;
        }
      }
      if (e.ctrlKey || e.metaKey) {
        const next = new Set(selected);
        if (next.has(item.path)) next.delete(item.path);
        else next.add(item.path);
        onSelect(Array.from(next));
        lastAnchorRef.current = item.path;
        return;
      }
      onSelect([item.path]);
      lastAnchorRef.current = item.path;
    },
    [visibleItems, selected, onSelect]
  );

  const handleContainerKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (
        getEditableInput(e.target) ||
        (e.target instanceof HTMLElement &&
          (e.target.isContentEditable || e.target.tagName === "SELECT"))
      ) {
        return;
      }
      if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        onBack?.();
        return;
      }
      if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        onForward?.();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        onSelect(visibleItems.map((i) => i.path));
        return;
      }
      if (e.key === "Backspace") {
        e.preventDefault();
        onUp();
        return;
      }
      if (e.key === "Delete" && selected.length > 0) {
        e.preventDefault();
        onDeletePaths(selected);
        return;
      }
      if (
        (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        visibleItems.length > 0
      ) {
        e.preventDefault();
        const lastSelected = selected[selected.length - 1];
        const curIdx = lastSelected
          ? visibleItems.findIndex((i) => i.path === lastSelected)
          : -1;
        const nextIdx =
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? visibleItems.length - 1
              : e.key === "ArrowDown"
                ? curIdx < 0
                  ? 0
                  : Math.min(visibleItems.length - 1, curIdx + 1)
                : curIdx < 0
                  ? visibleItems.length - 1
                  : Math.max(0, curIdx - 1);
        if (e.shiftKey && lastAnchorRef.current) {
          const anchorIdx = visibleItems.findIndex((i) => i.path === lastAnchorRef.current);
          if (anchorIdx >= 0) {
            const [from, to] = anchorIdx < nextIdx ? [anchorIdx, nextIdx] : [nextIdx, anchorIdx];
            onSelect(visibleItems.slice(from, to + 1).map((i) => i.path));
            return;
          }
        }
        const target = visibleItems[nextIdx];
        onSelect([target.path]);
        lastAnchorRef.current = target.path;
        return;
      }
      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        e.key.length === 1 &&
        visibleItems.length > 0
      ) {
        const now = performance.now();
        const prev = now - typeaheadRef.current.at <= TYPEAHEAD_RESET_MS ? typeaheadRef.current.query : "";
        if (!prev && e.key === " ") return;
        const ch = e.key.toLowerCase();
        const curIdx = selected.length > 0
          ? visibleItems.findIndex((i) => i.path === selected[0])
          : -1;
        const allSameChar = prev.length > 0 && prev.split("").every((c) => c === ch);
        let matchedIdx = -1;
        let nextQuery = prev + ch;

        if (allSameChar) {
          // Pressing the same letter repeatedly (e.g. "s", "s") cycles through items starting with "s", unless an item literally starts with "ss...".
          matchedIdx = findTypeaheadIndex(visibleItems, nextQuery, Math.max(0, curIdx));
          if (matchedIdx < 0) {
            nextQuery = ch;
            matchedIdx = findTypeaheadIndex(visibleItems, ch, curIdx + 1);
          }
        } else {
          const startIdx = prev ? Math.max(0, curIdx) : curIdx + 1;
          matchedIdx = findTypeaheadIndex(visibleItems, nextQuery, startIdx);
          if (matchedIdx < 0 && prev) {
            nextQuery = ch;
            matchedIdx = findTypeaheadIndex(visibleItems, ch, curIdx + 1);
          }
        }

        typeaheadRef.current = { query: nextQuery, at: now };
        if (matchedIdx >= 0) {
          e.preventDefault();
          const target = visibleItems[matchedIdx];
          onSelect([target.path]);
          lastAnchorRef.current = target.path;
        }
        return;
      }
      if (selected.length !== 1) return;
      const item = visibleItems.find((i) => i.path === selected[0]);
      if (!item) return;
      if (e.key === "Enter") {
        e.preventDefault();
        if (item.isDir) onNavigate(item.path);
        else onOpenFile?.(item);
      } else if (e.key === "F2") {
        e.preventDefault();
        onRenameItem(item);
      }
    },
    [
      visibleItems,
      selected,
      onBack,
      onForward,
      onSelect,
      onUp,
      onDeletePaths,
      onNavigate,
      onOpenFile,
      onRenameItem,
    ]
  );

  return {
    selectedSet,
    handleRowClick,
    handleContainerKeyDown,
  };
}
