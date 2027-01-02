import React from "react";

export type BadgeTone =
  | "neutral"
  | "accent"
  | "success"
  | "warning"
  | "danger"
  | "purple";

export type BadgeSize = "xs" | "sm";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  size?: BadgeSize;
  mono?: boolean;
  uppercase?: boolean;
  icon?: React.ReactNode;
  dot?: boolean;
}

const TONE_CLASSES: Record<BadgeTone, { box: string; dot: string }> = {
  neutral: {
    box: "bg-ct-subtle border-ct-border text-ct-fg-muted",
    dot: "bg-ct-fg-subtle",
  },
  accent: {
    box: "bg-ct-accent-soft border-ct-accent-border text-ct-accent-fg",
    dot: "bg-ct-accent",
  },
  success: {
    box: "bg-ct-success-soft border-ct-success-border text-ct-success-fg",
    dot: "bg-ct-success",
  },
  warning: {
    box: "bg-ct-warning-soft border-ct-warning-border text-ct-warning-fg",
    dot: "bg-ct-warning",
  },
  danger: {
    box: "bg-ct-danger-soft border-ct-danger-border text-ct-danger-fg",
    dot: "bg-ct-danger",
  },
  purple: {
    box: "bg-ct-purple-soft border-ct-purple-border text-ct-purple-fg",
    dot: "bg-ct-purple-fg",
  },
};

const SIZE_CLASSES: Record<BadgeSize, string> = {
  xs: "px-1.5 py-0.5 text-[9px] font-semibold tracking-wide leading-none gap-1",
  sm: "px-1.5 py-0.5 text-[10px] font-medium leading-tight gap-1",
};

export const Badge: React.FC<BadgeProps> = ({
  tone = "neutral",
  size = "sm",
  mono = false,
  uppercase = false,
  icon,
  dot = false,
  className = "",
  children,
  ...rest
}) => {
  const toneSpec = TONE_CLASSES[tone];
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-ct-xs border whitespace-nowrap select-none ${SIZE_CLASSES[size]} ${toneSpec.box} ${
        mono ? "font-mono" : ""
      } ${uppercase ? "uppercase font-semibold" : ""} ${className}`.trim()}
      {...rest}
    >
      {dot && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${toneSpec.dot}`} />}
      {icon && <span className="shrink-0 flex items-center">{icon}</span>}
      {children}
    </span>
  );
};

Badge.displayName = "Badge";
