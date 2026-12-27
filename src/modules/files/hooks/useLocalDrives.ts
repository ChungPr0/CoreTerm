import { useCallback, useEffect, useRef, useState } from "react";
import { localFsApi } from "../api/localFsApi";
import type { LocalDriveDto } from "../types";
import type { DirectoryBrowser } from "./useDirectoryBrowser";

export function isCwdOnMountedDrive(cwd: string, drives: LocalDriveDto[]): boolean {
  const lower = cwd.toLowerCase();
  const rootWithSlash = `${lower.replace(/[\\/]+$/, "")}\\`;
  return drives.some((d) => {
    const driveLower = d.path.toLowerCase();
    return lower.startsWith(driveLower) || rootWithSlash === driveLower;
  });
}

export function useLocalDrives(localBrowser: DirectoryBrowser) {
  const [drives, setDrives] = useState<LocalDriveDto[]>([]);
  const mountedRef = useRef(true);
  const localRef = useRef(localBrowser);
  localRef.current = localBrowser;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadInitialLocalFs = useCallback(async (preferredInitialCwd?: string) => {
    const [loadedDrives, homeDir] = await Promise.all([
      localFsApi.localListDrives().catch(() => [] as LocalDriveDto[]),
      localFsApi.localHomeDir().catch(() => ""),
    ]);
    if (!mountedRef.current) return;

    setDrives(loadedDrives);
    if (homeDir && !localRef.current.homeRef.current) {
      localRef.current.setHomeDir(homeDir);
    }

    const fallback = homeDir || loadedDrives[0]?.path || "";
    const trimmedPreferred = preferredInitialCwd?.trim();
    const initial = localRef.current.cwdRef.current || trimmedPreferred || fallback;
    if (!initial || localRef.current.cwdRef.current) return;

    const target =
      trimmedPreferred && trimmedPreferred !== fallback
        ? await localFsApi
            .localListDir(trimmedPreferred)
            .then(() => trimmedPreferred)
            .catch(() => fallback)
        : initial;
    if (mountedRef.current && target) {
      await localRef.current.loadDir(target, () => !mountedRef.current);
    }
  }, []);

  const refreshDrives = useCallback(async () => {
    const next = await localFsApi.localListDrives().catch(() => [] as LocalDriveDto[]);
    if (mountedRef.current) setDrives(next);
    return next;
  }, []);

  const refreshLocalFs = useCallback(async () => {
    const nextDrives = await refreshDrives();
    if (!mountedRef.current) return;
    const curCwd = localRef.current.cwdRef.current;
    if (curCwd && nextDrives.length > 0 && !isCwdOnMountedDrive(curCwd, nextDrives)) {
      const fallback = localRef.current.homeRef.current || nextDrives[0].path;
      if (fallback) {
        await localRef.current.loadDir(fallback, () => !mountedRef.current);
      }
      return;
    }
    localRef.current.refresh();
  }, [refreshDrives]);

  return {
    drives,
    loadInitialLocalFs,
    refreshDrives,
    refreshLocalFs,
  };
}
