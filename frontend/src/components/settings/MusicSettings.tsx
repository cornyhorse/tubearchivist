import { useState } from 'react';
import { Link } from 'react-router-dom';
import { getMusicSetup, MusicTest, testMusicSetup } from '../../api/ux/client';
import Routes from '../../configuration/routes/RouteList';
import errorText from '../../functions/errorText';
import useLoad from '../../functions/useLoad';
import LoadError from '../LoadError';
import { SettingRow } from './SettingField';
import SettingsSection from './SettingsSection';

const loadSetup = async () => (await getMusicSetup()).data;

/** the connection to utunes: set by the environment, so there's only something to test */
const MusicSettings = () => {
  const { data: setup, error, reload } = useLoad(loadSetup);
  const [test, setTest] = useState<MusicTest | 'testing' | null>(null);

  const runTest = async () => {
    setTest('testing');
    try {
      const { data } = await testMusicSetup();
      setTest(data ?? { ok: false, version: null, can_approve: false, error: 'No answer' });
    } catch (failure) {
      setTest({ ok: false, version: null, can_approve: false, error: errorText(failure) });
    }
  };

  return (
    <SettingsSection
      id="music"
      title="Music library (utunes)"
      intro="Songs from YouTube Music go to utunes, which owns the music library. TA keeps a record of what it downloaded, not the songs."
    >
      <LoadError error={error} retry={reload} />
      {setup && (
        <>
          <SettingRow
            label="Setup"
            help="Set with environment variables where TA is installed, so nothing can be changed here."
          >
            {setup.ready ? (
              <p>
                Ready. Add music on the <Link to={Routes.Music}>Music page</Link>.
              </p>
            ) : (
              <p>
                Off. Still to set: <code>{setup.missing.join(', ')}</code>
              </p>
            )}
          </SettingRow>
          {setup.folder && (
            <SettingRow
              label="Handoff folder"
              help="Songs wait here until they’re in the library, then TA deletes its copies."
              effect={`utunes sees it as ${setup.utunes_path}`}
            >
              <p>
                <code>{setup.folder}</code>{' '}
                {!setup.folder_ok && <span className="ux-failed">TA can’t write to it.</span>}
              </p>
            </SettingRow>
          )}
          {setup.ready && (
            <SettingRow
              label="Test connection"
              help="Asks utunes whether TA’s token may bring in music."
            >
              <div className="ux-inline-form">
                <button type="button" onClick={runTest} disabled={test === 'testing'}>
                  {test === 'testing' ? 'Testing…' : 'Test connection'}
                </button>
                <span role="status">
                  {test && test !== 'testing' && test.ok && (
                    <span className="ux-ok">
                      ✓ Connected to utunes {test.version}
                      {test.can_approve && ', and TA may send finished metadata'}
                    </span>
                  )}
                  {test && test !== 'testing' && !test.ok && (
                    <span className="ux-failed">✗ {test.error}</span>
                  )}
                </span>
              </div>
            </SettingRow>
          )}
        </>
      )}
    </SettingsSection>
  );
};

export default MusicSettings;
