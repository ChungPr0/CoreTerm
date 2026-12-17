/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ["class", '[data-theme="dark"]'],
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        ct: {
          app: "var(--ct-bg-app)",
          titlebar: "var(--ct-bg-titlebar)",
          panel: "var(--ct-bg-panel)",
          editor: "var(--ct-bg-editor)",
          surface: "var(--ct-bg-surface)",
          elevated: "var(--ct-bg-elevated)",
          subtle: "var(--ct-bg-subtle)",
          input: "var(--ct-bg-input)",
          hover: "var(--ct-bg-hover)",
          active: "var(--ct-bg-active)",
          backdrop: "var(--ct-bg-backdrop)",
          "switch-thumb": "var(--ct-switch-thumb)",

          fg: {
            DEFAULT: "var(--ct-fg-primary)",
            secondary: "var(--ct-fg-secondary)",
            muted: "var(--ct-fg-muted)",
            subtle: "var(--ct-fg-subtle)",
            disabled: "var(--ct-fg-disabled)",
            inverse: "var(--ct-fg-inverse)",
          },

          border: {
            subtle: "var(--ct-border-subtle)",
            DEFAULT: "var(--ct-border-default)",
            strong: "var(--ct-border-strong)",
          },

          ring: {
            DEFAULT: "var(--ct-ring-accent)",
            neutral: "var(--ct-ring-neutral)",
          },

          accent: {
            DEFAULT: "var(--ct-accent)",
            hover: "var(--ct-accent-hover)",
            active: "var(--ct-accent-active)",
            on: "var(--ct-on-accent)",
            soft: "var(--ct-accent-soft)",
            "soft-hover": "var(--ct-accent-soft-hover)",
            border: "var(--ct-accent-border)",
            fg: "var(--ct-accent-fg)",
          },

          success: {
            DEFAULT: "var(--ct-success)",
            hover: "var(--ct-success-hover)",
            active: "var(--ct-success-active)",
            on: "var(--ct-on-success)",
            soft: "var(--ct-success-soft)",
            "soft-hover": "var(--ct-success-soft-hover)",
            border: "var(--ct-success-border)",
            fg: "var(--ct-success-fg)",
          },

          warning: {
            DEFAULT: "var(--ct-warning)",
            hover: "var(--ct-warning-hover)",
            active: "var(--ct-warning-active)",
            on: "var(--ct-on-warning)",
            soft: "var(--ct-warning-soft)",
            "soft-hover": "var(--ct-warning-soft-hover)",
            border: "var(--ct-warning-border)",
            fg: "var(--ct-warning-fg)",
          },

          danger: {
            DEFAULT: "var(--ct-danger)",
            hover: "var(--ct-danger-hover)",
            active: "var(--ct-danger-active)",
            on: "var(--ct-on-danger)",
            soft: "var(--ct-danger-soft)",
            "soft-hover": "var(--ct-danger-soft-hover)",
            border: "var(--ct-danger-border)",
            fg: "var(--ct-danger-fg)",
          },

          purple: {
            soft: "var(--ct-purple-soft)",
            border: "var(--ct-purple-border)",
            fg: "var(--ct-purple-fg)",
          },
        },
      },
      borderRadius: {
        "ct-xs": "var(--ct-radius-xs)",
        "ct-sm": "var(--ct-radius-sm)",
        "ct-md": "var(--ct-radius-md)",
        "ct-lg": "var(--ct-radius-lg)",
        "ct-xl": "var(--ct-radius-xl)",
      },
      boxShadow: {
        "ct-sm": "var(--ct-shadow-sm)",
        "ct-popover": "var(--ct-shadow-popover)",
        "ct-modal": "var(--ct-shadow-modal)",
      },
      fontFamily: {
        mono: ['"JetBrains Mono"', '"Cascadia Mono"', "Consolas", "monospace"],
      },
    },
  },
  plugins: [],
};
