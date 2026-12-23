import { useState } from 'react';
import LoadError from '../components/LoadError';
import Notifications from '../components/Notifications';
import ConfirmDialog from '../components/ux/ConfirmDialog';
import SettingsNavigation from '../components/SettingsNavigation';
import SettingsSection from '../components/settings/SettingsSection';
import { SettingRow } from '../components/settings/SettingField';
import loadApiToken from '../api/loader/loadApiToken';
import deleteApiToken from '../api/actions/deleteApiToken';
import useAppSettings from '../functions/useAppSettings';
import useLoad from '../functions/useLoad';
import { PLAYER_FIELDS } from '../configuration/settingsFields';
import MediaServerSettings from '../components/settings/MediaServerSettings';
import MusicSettings from '../components/settings/MusicSettings';

const loadToken = async () => (await loadApiToken()).data?.token;

const SettingsMediaServer = () => {
  const { config, save, error, reload } = useAppSettings();
  const { data: token, error: tokenError, reload: reloadToken } = useLoad(loadToken);
  const [confirmToken, setConfirmToken] = useState(false);
  const [showToken, setShowToken] = useState(false);

  return (
    <>
      <title>TA | Media server</title>
      <div className="boxed-content readable">
        <SettingsNavigation />
        <Notifications pageName={'all'} />
        <div className="title-bar">
          <h1>Media server</h1>
          <p className="ux-help">
            How your videos reach Emby or Jellyfin and other apps. TA writes an Emby library
            (episode files and artwork) into the <code>.emby</code> folder next to your videos;
            point an Emby or Jellyfin “Shows” library at it. Episode numbering is set per channel
            and playlist.
          </p>
        </div>

        <LoadError error={error} retry={reload} />
        <MediaServerSettings />
        <MusicSettings />

        <SettingsSection id="apps" title="Other apps">
          <SettingRow
            label="API token"
            help="Lets other apps and scripts use TA’s API as you. Keep it secret."
            effect={
              tokenError
                ? undefined
                : token
                  ? 'A token exists.'
                  : 'No token yet; one is made when you show it.'
            }
          >
            <LoadError error={tokenError} retry={reloadToken} />
            <div className="ux-inline-form">
              {showToken && <input readOnly aria-label="API token" value={token ?? ''} />}
              <button type="button" onClick={() => setShowToken(!showToken)}>
                {showToken ? 'Hide' : 'Show token'}
              </button>
              {showToken && (
                <button
                  type="button"
                  className="danger-button"
                  title="Makes a new token; apps using the old one stop working"
                  onClick={() => setConfirmToken(true)}
                >
                  Replace token…
                </button>
              )}
            </div>
          </SettingRow>
        </SettingsSection>

        <SettingsSection
          id="player"
          title="Playing in the browser"
          fields={PLAYER_FIELDS}
          config={config}
          onSave={save}
        />
      </div>
      {confirmToken && (
        <ConfirmDialog
          title="Replace the API token?"
          onClose={() => setConfirmToken(false)}
          choices={[
            {
              label: 'Replace token',
              danger: true,
              run: async () => {
                await deleteApiToken();
                setShowToken(false);
                reloadToken();
              },
            },
          ]}
        >
          <p>
            Every app and script that uses the current token stops working until you give it the new
            one.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
};

export default SettingsMediaServer;
