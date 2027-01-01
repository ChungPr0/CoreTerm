import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import {
  ALERT_DEFAULT_DURATION_MS,
  ALERT_MAX_VISIBLE,
  UI_Z_INDEX,
} from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import { IconButton } from "./IconButton";

export type AlertKind = "error" | "warn" | "info" | "success";

interface AlertItem {
  id: string;
  kind: AlertKind;
  message: string;
  duration: number;
  resetSeq: number;
}

export interface AlertApi {
  show: (kind: AlertKind, message: string, durationMs?: number) => void;
  error: (message: string, durationMs?: number) => void;
  warn: (message: string, durationMs?: number) => void;
  info: (message: string, durationMs?: number) => void;
  success: (message: string, durationMs?: number) => void;
}

const DEFAULT_DURATION_MS = ALERT_DEFAULT_DURATION_MS;
const MAX_ALERTS = ALERT_MAX_VISIBLE;
const ALERT_EXIT_MS = 140;

const AlertContext = createContext<AlertApi | null>(null);

const KIND_STYLES: Record<
  AlertKind,
  { border: string; icon: React.ReactNode; bar: string }
> = {
  error: {
    border: "border-ct-danger-border bg-ct-elevated/95 text-ct-fg",
    icon: <AlertCircle className="w-4 h-4 text-ct-danger-fg shrink-0 mt-0.5" />,
    bar: "bg-ct-danger",
  },
  warn: {
    border: "border-ct-warning-border bg-ct-elevated/95 text-ct-fg",
    icon: <AlertTriangle className="w-4 h-4 text-ct-warning-fg shrink-0 mt-0.5" />,
    bar: "bg-ct-warning",
  },
  success: {
    border: "border-ct-success-border bg-ct-elevated/95 text-ct-fg",
    icon: <CheckCircle2 className="w-4 h-4 text-ct-success-fg shrink-0 mt-0.5" />,
    bar: "bg-ct-success",
  },
  info: {
    border: "border-ct-accent-border bg-ct-elevated/95 text-ct-fg",
    icon: <Info className="w-4 h-4 text-ct-accent-fg shrink-0 mt-0.5" />,
    bar: "bg-ct-accent",
  },
};

const AlertCard: React.FC<{
  item: AlertItem;
  onDismiss: (id: string) => void;
}> = ({ item, onDismiss }) => {
  const { t } = useI18n();
  const [paused, setPaused] = useState(false);
  const [exiting, setExiting] = useState(false);
  const remainingRef = useRef(item.duration);
  const startedAtRef = useRef(Date.now());
  const exitTimerRef = useRef<number | null>(null);

  const startDismiss = useCallback(() => {
    setExiting((prev) => {
      if (prev) return prev;
      exitTimerRef.current = window.setTimeout(() => {
        onDismiss(item.id);
      }, ALERT_EXIT_MS);
      return true;
    });
  }, [item.id, onDismiss]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    remainingRef.current = item.duration;
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    setExiting(false);
  }, [item.duration, item.resetSeq]);

  useEffect(() => {
    if (paused || exiting) return;
    startedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      startDismiss();
    }, remainingRef.current);

    return () => {
      window.clearTimeout(timer);
      remainingRef.current = Math.max(
        0,
        remainingRef.current - (Date.now() - startedAtRef.current)
      );
    };
  }, [item.id, item.resetSeq, paused, exiting, startDismiss]);

  const style = KIND_STYLES[item.kind];

  return (
    <div
      role="alert"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className={`pointer-events-auto relative overflow-hidden rounded-ct-lg border shadow-ct-popover backdrop-blur-md px-3 py-2.5 text-xs flex items-start gap-2.5 ${style.border} ${
        exiting ? "animate-toast-out pointer-events-none" : "animate-toast-in"
      }`}
    >
      {style.icon}
      <p className="flex-1 min-w-0 leading-relaxed break-words select-text">
        {item.message}
      </p>
      <IconButton
        size="xs"
        onClick={startDismiss}
        title={t("common.close")}
        icon={<X className="w-3.5 h-3.5" />}
      />
      <div
        key={item.resetSeq}
        style={{
          transformOrigin: "left center",
          animation: `alert-progress ${item.duration}ms linear forwards`,
          animationPlayState: paused || exiting ? "paused" : "running",
        }}
        className={`absolute bottom-0 left-0 right-0 h-[2px] ${style.bar}`}
      />
    </div>
  );
};

export const AlertProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [items, setItems] = useState<AlertItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setItems((prev) => prev.filter((x) => x.id !== id));
  }, []);

  const show = useCallback(
    (kind: AlertKind, rawMsg: string, durationMs = DEFAULT_DURATION_MS) => {
      const message = rawMsg.trim();
      if (!message) return;

      setItems((prev) => {
        const existingIdx = prev.findIndex(
          (x) => x.kind === kind && x.message === message
        );
        if (existingIdx >= 0) {
          const next = [...prev];
          next[existingIdx] = {
            ...next[existingIdx],
            duration: durationMs,
            resetSeq: next[existingIdx].resetSeq + 1,
          };
          return next;
        }

        const nextItem: AlertItem = {
          id: crypto.randomUUID(),
          kind,
          message,
          duration: durationMs,
          resetSeq: 1,
        };
        const trimmed =
          prev.length >= MAX_ALERTS ? prev.slice(prev.length - MAX_ALERTS + 1) : prev;
        return [...trimmed, nextItem];
      });
    },
    []
  );

  const api = useMemo<AlertApi>(
    () => ({
      show,
      error: (msg, ms) => show("error", msg, ms),
      warn: (msg, ms) => show("warn", msg, ms),
      info: (msg, ms) => show("info", msg, ms),
      success: (msg, ms) => show("success", msg, ms),
    }),
    [show]
  );

  return (
    <AlertContext.Provider value={api}>
      {children}
      {items.length > 0 && (
        <div
          className={`fixed top-11 right-3 ${UI_Z_INDEX.alert} flex flex-col gap-2 w-[360px] max-w-[calc(100vw-1.5rem)] pointer-events-none select-none`}
        >
          {items.map((item) => (
            <AlertCard key={item.id} item={item} onDismiss={dismiss} />
          ))}
        </div>
      )}
    </AlertContext.Provider>
  );
};

export function useAlert(): AlertApi {
  const ctx = useContext(AlertContext);
  if (!ctx) {
    throw new Error("useAlert must be used within AlertProvider");
  }
  return ctx;
}

export function useOptionalAlert(): AlertApi | null {
  return useContext(AlertContext);
}
