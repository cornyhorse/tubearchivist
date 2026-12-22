import { useState } from 'react';
import LoadError from '../components/LoadError';
import Notifications from '../components/Notifications';
import ConfirmDialog from '../components/ux/ConfirmDialog';
import SettingsNavigation from '../components/SettingsNavigation';
import SettingsSection from '../components/settings/SettingsSection';
import { SettingRow } from '../components/settings/SettingField';
import loadCookie from '../api/loader/loadCookie';
import updateCookie from '../api/actions/updateCookie';
import deleteCookie from '../api/actions/deleteCookie';
import validateCookie from '../api/actions/validateCookie';
import errorText from '../functions/errorText';
import useAppSettings from '../functions/useAppSettings';
import useLoad from '../functions/useLoad';
import { YOUTUBE_FIELDS } from '../configuration/settingsFields';

const loadCookieState = async () => (await loadCookie()).data;

const SettingsYouTube = () => {
  const { config, save, error, reload } = useAppSettings();
  const { data: cookie, error: cookieError, reload: reloadCookie } = useLoad(loadCookieState);
  const [status, setStatus] = useState('');
  const [cookieText, setCookieText] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [showCookieForm, setShowCookieForm] = useState(false);

  /** a cookie that doesn't work is forgotten by the server, so look again either way */
  const run = async (doing: string, done: string, action: () => Promise<unknown>) => {
    setStatus(doing);
    try {
      await action();
      setStatus(done);
    } catch (failure) {
      setStatus(`That didn’t work: ${errorText(failure)}`);
    }
    reloadCookie();
  };

  return (
    <>
      <title>TA | YouTube access</title>
      <div className="boxed-content readable">
        <SettingsNavigation />
        <Notifications pageName={'all'} />
        <div className="title-bar">
          <h1>YouTube access</h1>
          <p className="ux-help">
            How TA talks to YouTube. Only needed when downloads fail with “sign in to confirm” or
            similar errors.
          </p>
        </div>

        <LoadError error={error} retry={reload} />
        <SettingsSection id="cookie" title="Your YouTube cookie">
          <SettingRow
            label="Sign in with your cookie"
            help={
              <>
                Makes requests as your YouTube account, which avoids many blocks. Paste a cookie in
                Netscape format, or send it with the{' '}
                <a href="https://github.com/tubearchivist/browser-extension" target="_blank">
                  browser extension
                </a>
                .
              </>
            }
            isDefault={cookie && !cookie.cookie_enabled}
            status={status}
            effect={
              cookie?.cookie_enabled
                ? `On. Last checked ${cookie.validated_str ?? 'never'}${
                    cookie.status === false ? ', and it didn’t work' : ''
                  }.`
                : cookie && 'Off. Requests are anonymous.'
            }
          >
            <LoadError error={cookieError} retry={reloadCookie} />
            <div className="button-box">
              <button type="button" onClick={() => setShowCookieForm(!showCookieForm)}>
                {cookie?.cookie_enabled ? 'Replace cookie…' : 'Add cookie…'}
              </button>
              {cookie?.cookie_enabled && (
                <>
                  <button
                    type="button"
                    title="Asks YouTube whether the cookie still works"
                    onClick={() => run('Checking…', 'Checked', validateCookie)}
                  >
                    Check it works
                  </button>
                  <button
                    type="button"
                    className="danger-button"
                    title="Forgets the cookie; requests become anonymous"
                    onClick={() => setConfirmRemove(true)}
                  >
                    Remove cookie…
                  </button>
                </>
              )}
            </div>
            {showCookieForm && (
              <div className="ux-cookie-form">
                <label htmlFor="cookie-text">Cookie (Netscape format)</label>
                <textarea
                  id="cookie-text"
                  rows={4}
                  value={cookieText}
                  onChange={event => setCookieText(event.target.value)}
                />
                <div className="button-box">
                  <button
                    type="button"
                    disabled={!cookieText.trim()}
                    onClick={() =>
                      run('Saving…', 'Saved', async () => {
                        await updateCookie(cookieText);
                        setCookieText('');
                        setShowCookieForm(false);
                      })
                    }
                  >
                    Save cookie
                  </button>
                  <button type="button" onClick={() => setShowCookieForm(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </SettingRow>
        </SettingsSection>

        <SettingsSection
          id="po-token"
          title="PO token"
          intro={
            <>
              See the{' '}
              <a
                target="_blank"
                href="https://docs.tubearchivist.com/settings/application/#po-token-provider-url"
              >
                user guide
              </a>{' '}
              before setting this.
            </>
          }
          fields={YOUTUBE_FIELDS}
          config={config}
          onSave={save}
        />
      </div>
      {confirmRemove && (
        <ConfirmDialog
          title="Remove your YouTube cookie?"
          onClose={() => setConfirmRemove(false)}
          choices={[
            {
              label: 'Remove cookie',
              danger: true,
              run: async () => {
                await deleteCookie();
                reloadCookie();
              },
            },
          ]}
        >
          <p>
            Requests become anonymous, so YouTube may block more downloads. To sign in again you
            have to paste a new cookie.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
};

export default SettingsYouTube;
