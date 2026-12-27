import React, { useEffect, useState } from "react";
import { Rocket } from "lucide-react";
import {
  clampLaunchCols,
  clampLaunchRows,
  LAUNCH_COLS_MAX,
  LAUNCH_COLS_MIN,
  LAUNCH_ROWS_MAX,
  LAUNCH_ROWS_MIN,
} from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import { Select, Switch, useAlert } from "@/shared/ui";
import { formatLocalizedError } from "@/shared/utils/formatError";
import { useMcpStore } from "@/modules/mcp";
import {
  windowApi,
  type WindowsStartupMode,
} from "@/modules/workspace/api/windowApi";
import type {
  AppSettingsValues,
  DefaultImeMode,
  LaunchMode,
  NewInstanceBehavior,
  StartupBehavior,
} from "../types";
import {
  matchesSettingsQuery,
  SettingsCard,
  SettingsNumberInput,
  SettingsRow,
  SettingsSectionFooter,
  SettingsSectionHeader,
} from "./SettingsPrimitives";

interface StartupSettingsSectionProps {
  settings: AppSettingsValues;
  query: string;
  resetSeq?: number;
  onPatch: (patch: Partial<AppSettingsValues>) => void;
  onResetSection?: () => void;
}

export const StartupSettingsSection: React.FC<StartupSettingsSectionProps> = ({
  settings,
  query,
  resetSeq = 0,
  onPatch,
  onResetSection,
}) => {
  const { t } = useI18n();
  const alert = useAlert();
  const mcpStatus = useMcpStore((s) => s.status);
  const refreshMcpStatus = useMcpStore((s) => s.refreshStatus);
  const mcpBackgroundActive = Boolean(
    mcpStatus?.enabled && mcpStatus?.background_enabled
  );
  const [startupMode, setStartupMode] = useState<WindowsStartupMode>("off");
  const [startupBusy, setStartupBusy] = useState(false);

  useEffect(() => {
    if (!mcpStatus) {
      void refreshMcpStatus();
    }
  }, [mcpStatus, refreshMcpStatus]);

  useEffect(() => {
    let active = true;
    windowApi
      .startupGetMode()
      .then((mode) => {
        if (active) setStartupMode(mode);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [resetSeq, mcpBackgroundActive]);

  const handleChangeStartupMode = async (next: WindowsStartupMode) => {
    if (startupBusy || next === startupMode) return;
    const prev = startupMode;
    setStartupMode(next);
    setStartupBusy(true);
    try {
      const actual = await windowApi.startupSetMode(next);
      setStartupMode(actual);
    } catch (err) {
      setStartupMode(prev);
      alert.error(formatLocalizedError(err, t));
    } finally {
      setStartupBusy(false);
    }
  };

  const showLaunchOnStartup = matchesSettingsQuery(
    query,
    t("settings.cat_startup"),
    t("settings.launch_on_startup"),
    t("settings.launch_on_startup_desc"),
    t("settings.launch_on_startup_off"),
    t("settings.launch_on_startup_window"),
    t("settings.launch_on_startup_background"),
    "startup windows autorun tray mcp"
  );
  const showStartupBehavior = matchesSettingsQuery(
    query,
    t("settings.cat_startup"),
    t("settings.startup_behavior"),
    t("settings.startup_behavior_desc"),
    t("settings.startup_default_profile"),
    t("settings.startup_restore_session"),
    "startup restore session"
  );
  const showNewInstance = matchesSettingsQuery(
    query,
    t("settings.cat_startup"),
    t("settings.new_instance"),
    t("settings.new_instance_desc"),
    t("settings.new_instance_attach"),
    t("settings.new_instance_window"),
    "instance window attach"
  );
  const showImeMode = matchesSettingsQuery(
    query,
    t("settings.cat_startup"),
    t("settings.ime_mode"),
    t("settings.ime_mode_desc"),
    t("settings.ime_default"),
    t("settings.ime_alphanumeric"),
    "ime input english"
  );
  const showLaunchMode = matchesSettingsQuery(
    query,
    t("settings.cat_startup"),
    t("settings.launch_size"),
    t("settings.launch_mode"),
    t("settings.launch_mode_desc"),
    t("settings.launch_mode_default"),
    t("settings.launch_mode_maximized"),
    t("settings.launch_mode_fullscreen"),
    "launch parameters fullscreen maximized"
  );
  const showLaunchSize = matchesSettingsQuery(
    query,
    t("settings.cat_startup"),
    t("settings.launch_size"),
    t("settings.cols"),
    t("settings.rows"),
    "window size"
  );
  const showCenterOnLaunch = matchesSettingsQuery(
    query,
    t("settings.cat_startup"),
    t("settings.launch_size"),
    t("settings.center_on_launch"),
    t("settings.center_on_launch_desc"),
    "center launch parameters"
  );

  if (
    !showLaunchOnStartup &&
    !showStartupBehavior &&
    !showNewInstance &&
    !showImeMode &&
    !showLaunchMode &&
    !showLaunchSize &&
    !showCenterOnLaunch
  ) {
    return null;
  }

  return (
    <section className="space-y-4">
      <SettingsSectionHeader
        icon={<Rocket className="w-4 h-4" />}
        title={t("settings.cat_startup")}
        description={t("settings.cat_startup_desc")}
      />

      <SettingsCard title={t("settings.group_behavior")}>
        <SettingsRow
          visible={showLaunchOnStartup}
          title={t("settings.launch_on_startup")}
          description={t("settings.launch_on_startup_desc")}
        >
          <Select
            value={startupMode}
            disabled={startupBusy}
            onChange={(e) =>
              void handleChangeStartupMode(e.target.value as WindowsStartupMode)
            }
            aria-label={t("settings.launch_on_startup")}
            containerClassName="w-60"
          >
            <option value="off">{t("settings.launch_on_startup_off")}</option>
            <option value="window">
              {t("settings.launch_on_startup_window")}
            </option>
            <option value="background" disabled={!mcpBackgroundActive}>
              {t("settings.launch_on_startup_background")}
            </option>
          </Select>
        </SettingsRow>

        <SettingsRow
          visible={showStartupBehavior}
          title={t("settings.startup_behavior")}
          description={t("settings.startup_behavior_desc")}
        >
          <Select
            value={settings.startupBehavior}
            onChange={(e) =>
              onPatch({ startupBehavior: e.target.value as StartupBehavior })
            }
            containerClassName="w-60"
          >
            <option value="default_profile">
              {t("settings.startup_default_profile")}
            </option>
            <option value="restore_session">
              {t("settings.startup_restore_session")}
            </option>
          </Select>
        </SettingsRow>

        <SettingsRow
          visible={showNewInstance}
          title={t("settings.new_instance")}
          description={t("settings.new_instance_desc")}
        >
          <Select
            value={settings.newInstanceBehavior}
            onChange={(e) =>
              onPatch({ newInstanceBehavior: e.target.value as NewInstanceBehavior })
            }
            containerClassName="w-60"
          >
            <option value="attach">{t("settings.new_instance_attach")}</option>
            <option value="new_window">{t("settings.new_instance_window")}</option>
          </Select>
        </SettingsRow>

        <SettingsRow
          visible={showImeMode}
          title={t("settings.ime_mode")}
          description={t("settings.ime_mode_desc")}
        >
          <Select
            value={settings.defaultImeMode}
            onChange={(e) =>
              onPatch({ defaultImeMode: e.target.value as DefaultImeMode })
            }
            containerClassName="w-60"
          >
            <option value="default">{t("settings.ime_default")}</option>
            <option value="alphanumeric">{t("settings.ime_alphanumeric")}</option>
          </Select>
        </SettingsRow>
      </SettingsCard>

      <SettingsCard title={t("settings.launch_size")}>
        <SettingsRow
          visible={showLaunchMode}
          title={t("settings.launch_mode")}
          description={t("settings.launch_mode_desc")}
        >
          <Select
            value={settings.launchMode}
            onChange={(e) => onPatch({ launchMode: e.target.value as LaunchMode })}
            containerClassName="w-52"
          >
            <option value="default">{t("settings.launch_mode_default")}</option>
            <option value="maximized">{t("settings.launch_mode_maximized")}</option>
            <option value="fullscreen">{t("settings.launch_mode_fullscreen")}</option>
          </Select>
        </SettingsRow>

        <SettingsRow visible={showLaunchSize} title={t("settings.cols")}>
          <SettingsNumberInput
            value={settings.launchCols}
            min={LAUNCH_COLS_MIN}
            max={LAUNCH_COLS_MAX}
            clamp={clampLaunchCols}
            onCommit={(next) => onPatch({ launchCols: next })}
          />
        </SettingsRow>

        <SettingsRow visible={showLaunchSize} title={t("settings.rows")}>
          <SettingsNumberInput
            value={settings.launchRows}
            min={LAUNCH_ROWS_MIN}
            max={LAUNCH_ROWS_MAX}
            clamp={clampLaunchRows}
            onCommit={(next) => onPatch({ launchRows: next })}
          />
        </SettingsRow>

        <SettingsRow
          visible={showCenterOnLaunch}
          title={t("settings.center_on_launch")}
          description={t("settings.center_on_launch_desc")}
        >
          <Switch
            checked={settings.centerOnLaunch}
            onChange={(checked) => onPatch({ centerOnLaunch: checked })}
            aria-label={t("settings.center_on_launch")}
          />
        </SettingsRow>
      </SettingsCard>

      <SettingsSectionFooter
        visible={!query.trim()}
        onResetSection={onResetSection}
      />
    </section>
  );
};
