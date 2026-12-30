import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { BUTTON_MIN_SPIN_MS } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import { useIsomorphicLayoutEffect } from "./useIsomorphicLayoutEffect";

export interface LockedDimensions {
  width: number;
  height: number;
}

export type ButtonLockMode = "auto" | "fixed" | "stretch";

const FLEXIBLE_WIDTH_CLASS_RE = /\b(?:w-full|flex-1|grow)\b/;

export function resolveButtonLockMode(
  lockMode: ButtonLockMode | undefined,
  className?: string
): "fixed" | "stretch" {
  if (lockMode === "fixed" || lockMode === "stretch") {
    return lockMode;
  }
  if (className && FLEXIBLE_WIDTH_CLASS_RE.test(className)) {
    return "stretch";
  }
  return "fixed";
}

export interface MeasurableButtonElement {
  style: {
    width: string;
    minWidth: string;
    maxWidth: string;
    height: string;
    minHeight: string;
    maxHeight: string;
  };
  offsetWidth?: number;
  offsetHeight?: number;
  getBoundingClientRect: () => { width: number; height: number };
}

export function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as PromiseLike<unknown>).then === "function"
  );
}

export function applySizeStyle(
  el: MeasurableButtonElement,
  dims: LockedDimensions | null,
  lockWidth: boolean = true
): void {
  if (dims) {
    const h = `${dims.height}px`;
    el.style.height = h;
    el.style.minHeight = h;
    el.style.maxHeight = h;
    if (lockWidth) {
      const w = `${dims.width}px`;
      el.style.width = w;
      el.style.minWidth = w;
      el.style.maxWidth = w;
    } else {
      el.style.width = "";
      el.style.minWidth = "";
      el.style.maxWidth = "";
    }
  } else {
    el.style.width = "";
    el.style.minWidth = "";
    el.style.maxWidth = "";
    el.style.height = "";
    el.style.minHeight = "";
    el.style.maxHeight = "";
  }
}

export interface DimensionLockState {
  dims: LockedDimensions | null;
  locale: string;
}

/**
 * Captures and locks a button's initial non-zero dimensions once for its lifetime,
 * unlocking to re-measure only when the lock signature (locale / size preset) changes.
 */
export function syncLockedButtonDimensions(
  el: MeasurableButtonElement,
  state: DimensionLockState,
  lockSignature: string,
  lockWidth: boolean = true
): boolean {
  if (state.locale !== lockSignature) {
    state.locale = lockSignature;
    state.dims = null;
    applySizeStyle(el, null, lockWidth);
  }

  if (state.dims) {
    applySizeStyle(el, state.dims, lockWidth);
    return true;
  }

  const rect = el.getBoundingClientRect();
  // Never lock smaller than layout box when an ancestor has a CSS scale transform.
  const rawWidth = Math.max(rect.width, el.offsetWidth ?? 0);
  const rawHeight = Math.max(rect.height, el.offsetHeight ?? 0);
  if (rawWidth > 0 && rawHeight > 0) {
    state.dims = {
      width: Math.round(rawWidth * 100) / 100,
      height: Math.round(rawHeight * 100) / 100,
    };
    applySizeStyle(el, state.dims, lockWidth);
    return true;
  }

  return false;
}

export interface AsyncClickController {
  run: (invoke: () => unknown) => boolean;
  dispose: () => void;
}

/**
 * Coordinates single-flight async click execution with a minimum spinner duration
 * so fast promises do not flicker and duplicate clicks are ignored until release.
 */
export function createAsyncClickController(
  onPendingChange: (pending: boolean) => void,
  minSpinMs: number = BUTTON_MIN_SPIN_MS
): AsyncClickController {
  let locked = false;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  return {
    run(invoke) {
      if (locked || disposed) return false;
      const result = invoke();
      if (!isPromiseLike(result)) return false;

      locked = true;
      const startedAt = Date.now();
      onPendingChange(true);

      const finish = () => {
        if (disposed) {
          locked = false;
          return;
        }
        const remaining = Math.max(0, minSpinMs - (Date.now() - startedAt));
        const release = () => {
          timer = null;
          locked = false;
          if (!disposed) {
            onPendingChange(false);
          }
        };
        if (remaining > 0) {
          timer = setTimeout(release, remaining);
        } else {
          release();
        }
      };

      Promise.resolve(result).then(finish, finish);
      return true;
    },
    dispose() {
      disposed = true;
      locked = false;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}

export interface UseLockedAsyncButtonOptions {
  disabled?: boolean;
  loading?: boolean;
  instant?: boolean;
  lockMode?: ButtonLockMode;
  lockKey?: string | number;
  className?: string;
  style?: React.CSSProperties;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  forwardedRef?: React.ForwardedRef<HTMLButtonElement>;
}

export interface UseLockedAsyncButtonResult {
  ref: (node: HTMLButtonElement | null) => void;
  isBusy: boolean;
  isDisabled: boolean;
  resolvedLockMode: "fixed" | "stretch";
  lockedStyle: React.CSSProperties | undefined;
  handleClick: React.MouseEventHandler<HTMLButtonElement>;
}

export function useLockedAsyncButton({
  disabled = false,
  loading = false,
  instant = false,
  lockMode = "auto",
  lockKey,
  className,
  style,
  onClick,
  forwardedRef,
}: UseLockedAsyncButtonOptions): UseLockedAsyncButtonResult {
  const { locale } = useI18n();
  const resolvedLockMode = resolveButtonLockMode(lockMode, className);
  const lockWidth = resolvedLockMode === "fixed";
  const lockSignature =
    lockKey !== undefined && lockKey !== ""
      ? `${locale}::${resolvedLockMode}::${String(lockKey)}`
      : `${locale}::${resolvedLockMode}`;

  const elRef = useRef<HTMLButtonElement | null>(null);
  const lockStateRef = useRef<DimensionLockState>({
    dims: null,
    locale: lockSignature,
  });

  const [asyncPending, setAsyncPending] = useState(false);
  const [propCooldown, setPropCooldown] = useState(false);
  const mountedRef = useRef(true);
  const asyncControllerRef = useRef<AsyncClickController | null>(null);
  const propTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const propLoadingStartRef = useRef<number | null>(loading ? Date.now() : null);

  if (!asyncControllerRef.current) {
    asyncControllerRef.current = createAsyncClickController((pending) => {
      if (mountedRef.current) {
        setAsyncPending(pending);
      }
    });
  }

  useEffect(() => {
    mountedRef.current = true;
    const controller = createAsyncClickController((pending) => {
      if (mountedRef.current) {
        setAsyncPending(pending);
      }
    });
    asyncControllerRef.current = controller;
    return () => {
      mountedRef.current = false;
      controller.dispose();
      if (propTimerRef.current !== null) {
        clearTimeout(propTimerRef.current);
        propTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (loading) {
      if (propTimerRef.current !== null) {
        clearTimeout(propTimerRef.current);
        propTimerRef.current = null;
      }
      setPropCooldown(false);
      if (propLoadingStartRef.current === null) {
        propLoadingStartRef.current = Date.now();
      }
      return;
    }

    if (propLoadingStartRef.current !== null) {
      const elapsed = Date.now() - propLoadingStartRef.current;
      propLoadingStartRef.current = null;
      const remaining = BUTTON_MIN_SPIN_MS - elapsed;
      if (remaining > 0) {
        setPropCooldown(true);
        propTimerRef.current = setTimeout(() => {
          propTimerRef.current = null;
          if (mountedRef.current) {
            setPropCooldown(false);
          }
        }, remaining);
      }
    }
  }, [loading]);

  const setRef = useCallback(
    (node: HTMLButtonElement | null) => {
      elRef.current = node;
      if (typeof forwardedRef === "function") {
        forwardedRef(node);
      } else if (forwardedRef) {
        (forwardedRef as React.MutableRefObject<HTMLButtonElement | null>).current = node;
      }
    },
    [forwardedRef]
  );

  useIsomorphicLayoutEffect(() => {
    const el = elRef.current;
    if (!el) return;

    if (syncLockedButtonDimensions(el, lockStateRef.current, lockSignature, lockWidth)) {
      return;
    }

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(() => {
      if (lockStateRef.current.dims && lockStateRef.current.locale === lockSignature) {
        observer.disconnect();
        return;
      }
      if (syncLockedButtonDimensions(el, lockStateRef.current, lockSignature, lockWidth)) {
        observer.disconnect();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [lockSignature, lockWidth]);

  const isBusy = Boolean(loading) || propCooldown || asyncPending;
  const isDisabled = Boolean(disabled) || isBusy;

  const handleClick = useCallback<React.MouseEventHandler<HTMLButtonElement>>(
    (e) => {
      if (disabled || loading || propCooldown || asyncPending) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (!onClick) return;
      if (instant) {
        onClick(e);
        return;
      }
      asyncControllerRef.current?.run(() => onClick(e));
    },
    [disabled, loading, propCooldown, asyncPending, instant, onClick]
  );

  const dims =
    lockStateRef.current.locale === lockSignature ? lockStateRef.current.dims : null;
  const lockedStyle: React.CSSProperties | undefined = dims
    ? lockWidth
      ? {
          ...style,
          width: `${dims.width}px`,
          minWidth: `${dims.width}px`,
          maxWidth: `${dims.width}px`,
          height: `${dims.height}px`,
          minHeight: `${dims.height}px`,
          maxHeight: `${dims.height}px`,
        }
      : {
          ...style,
          height: `${dims.height}px`,
          minHeight: `${dims.height}px`,
          maxHeight: `${dims.height}px`,
        }
    : style;

  return {
    ref: setRef,
    isBusy,
    isDisabled,
    resolvedLockMode,
    lockedStyle,
    handleClick,
  };
}
