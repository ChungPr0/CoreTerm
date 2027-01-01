import React, { forwardRef, useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { copyText } from "@/shared/utils/clipboard";
import { Button, type ButtonProps, type ButtonSize, type ButtonVariant } from "./Button";
import { IconButton, type IconButtonSize, type IconButtonTone } from "./IconButton";

export type ActionButtonSize = "2xs" | "xs" | "sm" | "md" | "lg";

const SIZE_MAP: Record<
  ActionButtonSize,
  { button: ButtonSize; iconButton: IconButtonSize; icon: string }
> = {
  "2xs": { button: "2xs", iconButton: "xs", icon: "w-3 h-3" },
  xs: { button: "xs", iconButton: "sm", icon: "w-3.5 h-3.5" },
  sm: { button: "sm", iconButton: "md", icon: "w-3.5 h-3.5" },
  md: { button: "md", iconButton: "lg", icon: "w-3.5 h-3.5" },
  lg: { button: "lg", iconButton: "xl", icon: "w-4 h-4" },
};

const COPIED_RESET_MS = 1500;

type ActionBaseProps = Omit<
  ButtonProps,
  "variant" | "size" | "leftIcon" | "rightIcon"
> & {
  iconOnly?: boolean;
  size?: ActionButtonSize;
  label?: React.ReactNode;
};

function resolveIconOnlyTitle(
  title: string | undefined,
  ariaLabel: string | undefined,
  fallback: string
): string | undefined {
  if (title !== undefined) return title;
  return ariaLabel !== undefined ? undefined : fallback;
}

export interface CopyButtonProps extends ActionBaseProps {
  text?: string | (() => string | Promise<string>);
  copied?: boolean;
  copiedLabel?: React.ReactNode;
  stopPropagation?: boolean;
}

export const CopyButton = forwardRef<HTMLButtonElement, CopyButtonProps>(
  (
    {
      text,
      copied,
      label,
      copiedLabel,
      children,
      iconOnly = false,
      size,
      stopPropagation = false,
      instant = true,
      reserveLabels,
      onClick,
      title,
      "aria-label": ariaLabel,
      className = "",
      ...rest
    },
    ref
  ) => {
    const { t } = useI18n();
    const [internalCopied, setInternalCopied] = useState(false);
    const timerRef = useRef<number | null>(null);

    useEffect(() => {
      return () => {
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      };
    }, []);

    const effCopied = copied ?? internalCopied;
    const resolvedLabel = children ?? label ?? t("common.copy");
    const resolvedCopiedLabel = copiedLabel ?? t("common.copied");
    const spec = SIZE_MAP[size ?? (iconOnly ? "xs" : "sm")];

    const triggerCopiedFeedback = () => {
      if (copied !== undefined) return;
      setInternalCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setInternalCopied(false);
      }, COPIED_RESET_MS);
    };

    const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
      if (stopPropagation) e.stopPropagation();

      if (text !== undefined) {
        onClick?.(e);
        const resolved = typeof text === "function" ? text() : text;
        void Promise.resolve(resolved)
          .then((val) => {
            if (!val) return false;
            return copyText(val).then(() => true);
          })
          .then((didCopy) => {
            if (didCopy) triggerCopiedFeedback();
          })
          .catch(() => {});
        return;
      }

      const clickRes = onClick?.(e);
      void Promise.resolve(clickRes)
        .then(() => triggerCopiedFeedback())
        .catch(() => {});
    };

    const icon = effCopied ? (
      <Check className={`${spec.icon} text-ct-success-fg`} />
    ) : (
      <Copy className={spec.icon} />
    );

    if (iconOnly) {
      const fallbackTitle = String(effCopied ? resolvedCopiedLabel : resolvedLabel);
      return (
        <IconButton
          ref={ref}
          size={spec.iconButton}
          tone={effCopied ? "success" : "neutral"}
          bordered={false}
          instant={instant}
          title={resolveIconOnlyTitle(title, ariaLabel, fallbackTitle)}
          aria-label={ariaLabel}
          onClick={handleClick}
          icon={icon}
          {...rest}
        />
      );
    }

    return (
      <Button
        ref={ref}
        variant="outline"
        size={spec.button}
        instant={instant}
        title={title}
        aria-label={ariaLabel}
        reserveLabels={reserveLabels ?? [resolvedLabel, resolvedCopiedLabel]}
        leftIcon={icon}
        onClick={handleClick}
        className={`${
          effCopied
            ? "border-ct-success-border text-ct-success-fg hover:border-ct-success-border hover:text-ct-success-fg"
            : ""
        } ${className}`.trim()}
        {...rest}
      >
        {effCopied ? resolvedCopiedLabel : resolvedLabel}
      </Button>
    );
  }
);
CopyButton.displayName = "CopyButton";

export interface AddButtonProps extends ActionBaseProps {
  solid?: boolean;
  tone?: IconButtonTone;
}

export const AddButton = forwardRef<HTMLButtonElement, AddButtonProps>(
  (
    {
      iconOnly = false,
      solid = false,
      tone = "accent",
      size,
      label,
      children,
      reserveLabels,
      title,
      "aria-label": ariaLabel,
      ...rest
    },
    ref
  ) => {
    const { t } = useI18n();
    const resolvedLabel = children ?? label ?? t("common.add");
    const spec = SIZE_MAP[size ?? (iconOnly ? "xs" : "sm")];

    if (iconOnly) {
      return (
        <IconButton
          ref={ref}
          size={spec.iconButton}
          tone={tone}
          bordered={false}
          title={resolveIconOnlyTitle(title, ariaLabel, String(resolvedLabel))}
          aria-label={ariaLabel}
          icon={<Plus className={spec.icon} />}
          {...rest}
        />
      );
    }

    return (
      <Button
        ref={ref}
        variant={solid ? "primary" : "outline"}
        size={spec.button}
        title={title}
        aria-label={ariaLabel}
        reserveLabels={reserveLabels}
        leftIcon={<Plus className={`${spec.icon}${solid ? "" : " text-ct-accent-fg"}`} />}
        {...rest}
      >
        {resolvedLabel}
      </Button>
    );
  }
);
AddButton.displayName = "AddButton";

export type EditButtonProps = ActionBaseProps;

export const EditButton = forwardRef<HTMLButtonElement, EditButtonProps>(
  (
    {
      iconOnly = false,
      size,
      label,
      children,
      reserveLabels,
      title,
      "aria-label": ariaLabel,
      ...rest
    },
    ref
  ) => {
    const { t } = useI18n();
    const resolvedLabel = children ?? label ?? t("common.edit");
    const spec = SIZE_MAP[size ?? (iconOnly ? "xs" : "sm")];

    if (iconOnly) {
      return (
        <IconButton
          ref={ref}
          size={spec.iconButton}
          tone="accent"
          bordered={false}
          title={resolveIconOnlyTitle(title, ariaLabel, String(resolvedLabel))}
          aria-label={ariaLabel}
          icon={<Pencil className={spec.icon} />}
          {...rest}
        />
      );
    }

    return (
      <Button
        ref={ref}
        variant="outline"
        size={spec.button}
        title={title}
        aria-label={ariaLabel}
        reserveLabels={reserveLabels}
        leftIcon={<Pencil className={spec.icon} />}
        {...rest}
      >
        {resolvedLabel}
      </Button>
    );
  }
);
EditButton.displayName = "EditButton";

export interface DeleteButtonProps extends ActionBaseProps {
  solid?: boolean;
  variant?: "outline" | "ghost";
}

export const DeleteButton = forwardRef<HTMLButtonElement, DeleteButtonProps>(
  (
    {
      iconOnly = false,
      solid = false,
      variant = "outline",
      size,
      label,
      children,
      reserveLabels,
      title,
      "aria-label": ariaLabel,
      className = "",
      ...rest
    },
    ref
  ) => {
    const { t } = useI18n();
    const resolvedLabel = children ?? label ?? t("common.delete");
    const spec = SIZE_MAP[size ?? (iconOnly ? "xs" : "sm")];

    if (iconOnly) {
      return (
        <IconButton
          ref={ref}
          size={spec.iconButton}
          tone="danger"
          bordered={false}
          title={resolveIconOnlyTitle(title, ariaLabel, String(resolvedLabel))}
          aria-label={ariaLabel}
          className={className}
          icon={<Trash2 className={spec.icon} />}
          {...rest}
        />
      );
    }

    const hoverDangerCls = solid
      ? ""
      : variant === "ghost"
        ? "text-ct-fg-muted hover:bg-ct-danger-soft hover:text-ct-danger-fg"
        : "text-ct-fg-secondary hover:border-ct-danger-border hover:bg-ct-danger-soft hover:text-ct-danger-fg";

    return (
      <Button
        ref={ref}
        variant={solid ? "danger" : variant}
        size={spec.button}
        title={title}
        aria-label={ariaLabel}
        reserveLabels={reserveLabels}
        leftIcon={<Trash2 className={spec.icon} />}
        className={`${hoverDangerCls} ${className}`.trim()}
        {...rest}
      >
        {resolvedLabel}
      </Button>
    );
  }
);
DeleteButton.displayName = "DeleteButton";

export interface SaveButtonProps extends ActionBaseProps {
  dirty?: boolean;
}

export const SaveButton = forwardRef<HTMLButtonElement, SaveButtonProps>(
  (
    {
      iconOnly = false,
      dirty = false,
      size,
      label,
      children,
      reserveLabels,
      title,
      "aria-label": ariaLabel,
      ...rest
    },
    ref
  ) => {
    const { t } = useI18n();
    const resolvedLabel = children ?? label ?? t("common.save");
    const spec = SIZE_MAP[size ?? (iconOnly ? "xs" : "sm")];

    if (iconOnly) {
      return (
        <IconButton
          ref={ref}
          size={spec.iconButton}
          tone={dirty ? "accent" : "neutral"}
          active={Boolean(dirty)}
          bordered={false}
          title={resolveIconOnlyTitle(title, ariaLabel, String(resolvedLabel))}
          aria-label={ariaLabel}
          icon={<Save className={spec.icon} />}
          {...rest}
        />
      );
    }

    return (
      <Button
        ref={ref}
        variant="primary"
        size={spec.button}
        title={title}
        aria-label={ariaLabel}
        reserveLabels={reserveLabels}
        leftIcon={<Save className={spec.icon} />}
        {...rest}
      >
        {resolvedLabel}
      </Button>
    );
  }
);
SaveButton.displayName = "SaveButton";

export type CancelButtonProps = ActionBaseProps;

export const CancelButton = forwardRef<HTMLButtonElement, CancelButtonProps>(
  (
    {
      iconOnly = false,
      size,
      label,
      children,
      instant = true,
      reserveLabels,
      title,
      "aria-label": ariaLabel,
      ...rest
    },
    ref
  ) => {
    const { t } = useI18n();
    const resolvedLabel = children ?? label ?? t("common.cancel");
    const spec = SIZE_MAP[size ?? (iconOnly ? "xs" : "sm")];

    if (iconOnly) {
      return (
        <IconButton
          ref={ref}
          size={spec.iconButton}
          tone="neutral"
          bordered={false}
          instant={instant}
          title={resolveIconOnlyTitle(title, ariaLabel, String(resolvedLabel))}
          aria-label={ariaLabel}
          icon={<X className={spec.icon} />}
          {...rest}
        />
      );
    }

    return (
      <Button
        ref={ref}
        variant="secondary"
        size={spec.button}
        instant={instant}
        title={title}
        aria-label={ariaLabel}
        reserveLabels={reserveLabels}
        {...rest}
      >
        {resolvedLabel}
      </Button>
    );
  }
);
CancelButton.displayName = "CancelButton";

export interface CloseButtonProps extends ActionBaseProps {
  tone?: "neutral" | "danger";
}

export const CloseButton = forwardRef<HTMLButtonElement, CloseButtonProps>(
  (
    {
      iconOnly,
      tone = "neutral",
      size,
      label,
      children,
      instant = true,
      reserveLabels,
      title,
      "aria-label": ariaLabel,
      ...rest
    },
    ref
  ) => {
    const { t } = useI18n();
    const isIconOnly =
      iconOnly !== undefined ? iconOnly : children === undefined && label === undefined;
    const resolvedLabel = children ?? label ?? t("common.close");
    const spec = SIZE_MAP[size ?? (isIconOnly ? "xs" : "sm")];

    if (isIconOnly) {
      return (
        <IconButton
          ref={ref}
          size={spec.iconButton}
          tone={tone}
          bordered={false}
          instant={instant}
          title={resolveIconOnlyTitle(title, ariaLabel, String(resolvedLabel))}
          aria-label={ariaLabel}
          icon={<X className={spec.icon} />}
          {...rest}
        />
      );
    }

    return (
      <Button
        ref={ref}
        variant={tone === "danger" ? "danger" : "secondary"}
        size={spec.button}
        instant={instant}
        title={title}
        aria-label={ariaLabel}
        reserveLabels={reserveLabels}
        leftIcon={tone === "danger" ? <X className={spec.icon} /> : undefined}
        {...rest}
      >
        {resolvedLabel}
      </Button>
    );
  }
);
CloseButton.displayName = "CloseButton";

export interface RefreshButtonProps extends ActionBaseProps {
  solid?: boolean;
  variant?: ButtonVariant;
  tone?: IconButtonTone;
}

export const RefreshButton = forwardRef<HTMLButtonElement, RefreshButtonProps>(
  (
    {
      iconOnly = false,
      solid = false,
      variant,
      tone = "neutral",
      size,
      label,
      children,
      reserveLabels,
      title,
      "aria-label": ariaLabel,
      ...rest
    },
    ref
  ) => {
    const { t } = useI18n();
    const resolvedLabel = children ?? label ?? t("files.refresh");
    const spec = SIZE_MAP[size ?? (iconOnly ? "xs" : "sm")];

    if (iconOnly) {
      return (
        <IconButton
          ref={ref}
          size={spec.iconButton}
          tone={tone}
          bordered={false}
          title={resolveIconOnlyTitle(title, ariaLabel, String(resolvedLabel))}
          aria-label={ariaLabel}
          icon={<RefreshCw className={spec.icon} />}
          {...rest}
        />
      );
    }

    return (
      <Button
        ref={ref}
        variant={variant ?? (solid ? "primary" : "outline")}
        size={spec.button}
        title={title}
        aria-label={ariaLabel}
        reserveLabels={reserveLabels}
        leftIcon={<RefreshCw className={spec.icon} />}
        {...rest}
      >
        {resolvedLabel}
      </Button>
    );
  }
);
RefreshButton.displayName = "RefreshButton";

export interface ReconnectButtonProps extends ActionBaseProps {
  solid?: boolean;
  variant?: ButtonVariant;
  tone?: IconButtonTone;
}

export const ReconnectButton = forwardRef<HTMLButtonElement, ReconnectButtonProps>(
  (
    {
      iconOnly = false,
      solid = false,
      variant,
      tone = "neutral",
      size,
      label,
      children,
      reserveLabels,
      title,
      "aria-label": ariaLabel,
      ...rest
    },
    ref
  ) => {
    const { t } = useI18n();
    const resolvedLabel = children ?? label ?? t("common.reconnect");
    const spec = SIZE_MAP[size ?? (iconOnly ? "xs" : "sm")];

    if (iconOnly) {
      return (
        <IconButton
          ref={ref}
          size={spec.iconButton}
          tone={tone}
          bordered={false}
          title={resolveIconOnlyTitle(title, ariaLabel, String(resolvedLabel))}
          aria-label={ariaLabel}
          icon={<RotateCw className={spec.icon} />}
          {...rest}
        />
      );
    }

    return (
      <Button
        ref={ref}
        variant={variant ?? (solid ? "primary" : "outline")}
        size={spec.button}
        title={title}
        aria-label={ariaLabel}
        reserveLabels={reserveLabels}
        leftIcon={<RotateCw className={spec.icon} />}
        {...rest}
      >
        {resolvedLabel}
      </Button>
    );
  }
);
ReconnectButton.displayName = "ReconnectButton";

export interface ResetButtonProps extends ActionBaseProps {
  danger?: boolean;
}

export const ResetButton = forwardRef<HTMLButtonElement, ResetButtonProps>(
  (
    {
      iconOnly = false,
      danger = false,
      size,
      label,
      children,
      reserveLabels,
      title,
      "aria-label": ariaLabel,
      ...rest
    },
    ref
  ) => {
    const { t } = useI18n();
    const resolvedLabel = children ?? label ?? t("ctx.reset_split");
    const spec = SIZE_MAP[size ?? (iconOnly ? "xs" : "sm")];

    if (iconOnly) {
      return (
        <IconButton
          ref={ref}
          size={spec.iconButton}
          tone={danger ? "danger" : "neutral"}
          bordered={false}
          title={resolveIconOnlyTitle(title, ariaLabel, String(resolvedLabel))}
          aria-label={ariaLabel}
          icon={<RotateCcw className={spec.icon} />}
          {...rest}
        />
      );
    }

    return (
      <Button
        ref={ref}
        variant={danger ? "danger" : "outline"}
        size={spec.button}
        title={title}
        aria-label={ariaLabel}
        reserveLabels={reserveLabels}
        leftIcon={<RotateCcw className={spec.icon} />}
        {...rest}
      >
        {resolvedLabel}
      </Button>
    );
  }
);
ResetButton.displayName = "ResetButton";

export interface RevealButtonProps extends ActionBaseProps {
  revealed: boolean;
  onToggle: () => void;
  showLabel?: string;
  hideLabel?: string;
  tone?: IconButtonTone;
  /** `"action"` (default, for secrets): Eye when hidden, EyeOff when shown. `"state"` (for visibility filters): Eye when shown, EyeOff when hidden. */
  iconMode?: "action" | "state";
}

export const RevealButton = forwardRef<HTMLButtonElement, RevealButtonProps>(
  (
    {
      revealed,
      onToggle,
      iconOnly,
      showLabel,
      hideLabel,
      tone = "neutral",
      iconMode = "action",
      size,
      label,
      children,
      instant = true,
      reserveLabels,
      onClick,
      title,
      "aria-label": ariaLabel,
      ...rest
    },
    ref
  ) => {
    const { t } = useI18n();
    const isIconOnly =
      iconOnly !== undefined ? iconOnly : children === undefined && label === undefined;
    const spec = SIZE_MAP[size ?? (isIconOnly ? "2xs" : "xs")];
    const resolvedText = revealed
      ? (hideLabel ?? t("common.hide"))
      : (showLabel ?? t("common.show"));
    const showOpenEye = iconMode === "state" ? revealed : !revealed;
    const icon = showOpenEye ? (
      <Eye className={spec.icon} />
    ) : (
      <EyeOff className={spec.icon} />
    );

    const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
      onToggle();
      onClick?.(e);
    };

    if (isIconOnly) {
      return (
        <IconButton
          ref={ref}
          size={spec.iconButton}
          tone={tone}
          bordered={false}
          instant={instant}
          title={resolveIconOnlyTitle(title, ariaLabel, resolvedText)}
          aria-label={ariaLabel}
          onClick={handleClick}
          icon={icon}
          {...rest}
        />
      );
    }

    return (
      <Button
        ref={ref}
        variant="ghost"
        size={spec.button}
        instant={instant}
        title={title}
        aria-label={ariaLabel}
        reserveLabels={reserveLabels}
        leftIcon={icon}
        onClick={handleClick}
        {...rest}
      >
        {children ?? label ?? resolvedText}
      </Button>
    );
  }
);
RevealButton.displayName = "RevealButton";
