import { useState } from 'react';
import updateUserConfig, {
  FileSizeUnits,
  HomeLayoutType,
  UserConfigType,
} from '../api/actions/updateUserConfig';
import SettingsNavigation from '../components/SettingsNavigation';
import ThemePicker from '../components/ThemePicker';
import ToggleConfig from '../components/ToggleConfig';
import SettingsSection from '../components/settings/SettingsSection';
import { SettingRow } from '../components/settings/SettingField';
import useHomeLayout, { HOME_LAYOUTS } from '../functions/useHomeLayout';
import useIsAdmin from '../functions/useIsAdmin';
import { useUserConfigStore } from '../stores/UserConfigStore';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];

/** kept in this browser by the player, so changed here too */
const useBrowserSetting = (key: string, fallback: string) => {
  const [value, setValue] = useState(localStorage.getItem(key) || fallback);
  const save = (next: string) => {
    localStorage.setItem(key, next);
    setValue(next);
  };
  return [value, save] as const;
};

const PageSizeField = ({ saved, onSave }: { saved: number; onSave: (value: number) => void }) => {
  const [text, setText] = useState(String(saved));
  const size = Number(text);
  const valid = Number.isInteger(size) && size > 0;
  return (
    <form
      className="ux-inline-form"
      onSubmit={event => {
        event.preventDefault();
        if (valid) onSave(size);
      }}
    >
      <input
        id="page-size"
        type="number"
        min={1}
        value={text}
        onChange={event => setText(event.target.value)}
      />
      {valid && size !== saved && <button type="submit">Save</button>}
    </form>
  );
};

/** everything that is about you rather than the archive */
const SettingsUser = () => {
  const { userConfig, setUserConfig } = useUserConfigStore();
  const isAdmin = useIsAdmin();
  const [layout, setLayout] = useHomeLayout();
  const [speed, setSpeed] = useBrowserSetting('playerSpeed', '1');
  const [autoplay, setAutoplay] = useBrowserSetting('playlistAutoplay', 'false');
  const [status, setStatus] = useState('');

  const update = async (config: Partial<UserConfigType>) => {
    try {
      const { data } = await updateUserConfig(config);
      if (data) setUserConfig(data);
      setStatus('Saved');
    } catch (error) {
      setStatus(`Not saved: ${(error as { message?: string })?.message ?? 'something went wrong'}`);
    }
  };

  return (
    <>
      <title>TA | Your preferences</title>
      <div className="boxed-content readable">
        <SettingsNavigation />
        <div className="title-bar">
          <h1>Your preferences</h1>
          <p className="ux-help">Only for you; other people keep theirs. Changes save at once.</p>
          <p role="status" className="ux-muted">
            {status}
          </p>
        </div>

        <SettingsSection id="appearance" title="Appearance">
          <SettingRow label="Theme" help="Also in the menu at the top right.">
            <ThemePicker />
          </SettingRow>
          <SettingRow
            label="Home page"
            help="How Home shows your videos."
            htmlFor="home-layout"
            effect={HOME_LAYOUTS.find(item => item.value === layout)?.help}
          >
            <select
              id="home-layout"
              value={layout}
              onChange={event => setLayout(event.target.value as HomeLayoutType)}
            >
              {HOME_LAYOUTS.map(item => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </SettingRow>
          <SettingRow
            label="Items per page"
            help="In lists of videos, channels and playlists."
            htmlFor="page-size"
          >
            <PageSizeField
              key={userConfig.page_size}
              saved={userConfig.page_size}
              onSave={page_size => update({ page_size })}
            />
          </SettingRow>
          <SettingRow
            label="File sizes"
            help="Whether a kilobyte is 1000 or 1024 bytes."
            htmlFor="file-size-unit"
          >
            <select
              id="file-size-unit"
              value={userConfig.file_size_unit}
              onChange={event =>
                update({ file_size_unit: event.target.value as UserConfigType['file_size_unit'] })
              }
            >
              <option value={FileSizeUnits.Metric}>1000 (MB, GB)</option>
              <option value={FileSizeUnits.Binary}>1024 (MiB, GiB)</option>
            </select>
          </SettingRow>
        </SettingsSection>

        <SettingsSection id="playback" title="Playback" intro="Kept in this browser.">
          <SettingRow
            label="Speed"
            help="Videos start at this speed. Changing it in the player changes it here."
            htmlFor="player-speed"
          >
            <select
              id="player-speed"
              value={speed}
              onChange={event => setSpeed(event.target.value)}
            >
              {Array.from(new Set([...SPEEDS, Number(speed)]))
                .sort((a, b) => a - b)
                .map(option => (
                  <option key={option} value={String(option)}>
                    {option === 1 ? 'Normal' : `${option}×`}
                  </option>
                ))}
            </select>
          </SettingRow>
          <SettingRow
            label="Go on through a playlist"
            help="Play the next video of the playlist you started when one ends."
          >
            <ToggleConfig
              name="playlistAutoplay"
              label="Go on through a playlist"
              value={autoplay === 'true'}
              updateCallback={(_, on) => setAutoplay(String(on))}
            />
          </SettingRow>
        </SettingsSection>

        {isAdmin && (
          <SettingsSection id="users" title="People">
            <SettingRow
              label="User accounts"
              help="Add or remove people and change passwords in the admin pages."
            >
              <a className="button-link" href="/admin/">
                Manage users
              </a>
            </SettingRow>
          </SettingsSection>
        )}
      </div>
    </>
  );
};

export default SettingsUser;
