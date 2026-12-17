import React, { useCallback } from "react";
import { useSettingsStore } from "@/modules/settings";
import { windowApi } from "@/modules/workspace";
import { I18nProvider } from "@/shared/i18n";
import { ThemeProvider, type ResolvedTheme } from "@/shared/theme";
import { AlertProvider, ContextMenuProvider, TooltipProvider } from "@/shared/ui";

const ThemeBridge: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const themeMode = useSettingsStore((s) => s.settings.themeMode);
  const handleResolvedThemeChange = useCallback((resolved: ResolvedTheme) => {
    windowApi.windowSetTheme(resolved === "dark").catch(() => {});
  }, []);

  return (
    <ThemeProvider
      mode={themeMode}
      onResolvedThemeChange={handleResolvedThemeChange}
    >
      {children}
    </ThemeProvider>
  );
};

export const AppProviders: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => (
  <I18nProvider>
    <ThemeBridge>
      <TooltipProvider>
        <AlertProvider>
          <ContextMenuProvider>{children}</ContextMenuProvider>
        </AlertProvider>
      </TooltipProvider>
    </ThemeBridge>
  </I18nProvider>
);
