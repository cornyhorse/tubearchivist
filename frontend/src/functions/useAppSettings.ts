import { useCallback, useState } from 'react';
import loadAppsettingsConfig, { AppSettingsConfigType } from '../api/loader/loadAppsettingsConfig';
import updateAppsettingsConfig from '../api/actions/updateAppsettingsConfig';
import { SettingPath, settingPatch, SettingValue } from '../configuration/settingsFields';
import { useAppSettingsStore } from '../stores/AppSettingsStore';
import useLoad from './useLoad';

const loadConfig = async () => (await loadAppsettingsConfig()).data;

const withSetting = (config: AppSettingsConfigType, path: SettingPath, value: SettingValue) => {
  const [group, key] = path.split('.') as [keyof AppSettingsConfigType, string];
  return { ...config, [group]: { ...config[group], [key]: value } };
};

/** the application config, and a save that updates it in place */
const useAppSettings = () => {
  const { data: loaded, error, reload } = useLoad(loadConfig);
  const [changed, setChanged] = useState<AppSettingsConfigType>();
  const config = changed ?? loaded;

  const save = useCallback(
    async (path: SettingPath, value: SettingValue) => {
      await updateAppsettingsConfig(settingPatch(path, value));
      setChanged(current => {
        const before = current ?? loaded;
        return before && withSetting(before, path, value);
      });
      // the player reads its settings from here
      const { appSettingsConfig, setAppSettingsConfig } = useAppSettingsStore.getState();
      setAppSettingsConfig(withSetting(appSettingsConfig, path, value));
    },
    [loaded],
  );

  return { config, save, error, reload };
};

export default useAppSettings;
