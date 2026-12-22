import { useState } from 'react';
import APIClient from '../functions/APIClient';
import errorText from '../functions/errorText';
import useLoad from '../functions/useLoad';
import ConfirmDialog from './ux/ConfirmDialog';
import LoadError from './LoadError';
import LoadingIndicator from './LoadingIndicator';

type ApiTokenResponse = {
  token: string;
};

type ProfileUserType = {
  id: number;
  username: string;
};

type SponsorTierType = {
  tier_id: number;
  name: string;
  description: string;
  max_subs: number;
};

type ProfileResponseType = {
  id: number;
  user: ProfileUserType;
  sponsor_tier: SponsorTierType;
  subscription_count: number;
  subscription_is_max: boolean;
  is_connected: boolean;
};

const loadToken = async () =>
  (await APIClient<ApiTokenResponse>('/api/appsettings/membership/token/')).data?.token || null;

export default function MembershipAppsettings() {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [inputType, setInputType] = useState('password');
  const { data: membershipApiToken, error: tokenError, reload: reloadToken } = useLoad(loadToken);
  const [notSaved, setNotSaved] = useState('');
  const [newToken, setNewToken] = useState<string | null>(null);
  const [profileResponse, setProfileResponse] = useState<ProfileResponseType | null>(null);
  const [profileResponseError, setProfileResponseError] = useState('');
  const [isLoadingProfile, setIsLoadingProfile] = useState(false);
  const [isLoadingSync, setIsLoadingSync] = useState(false);
  const [subSyncMessage, setSubSyncMessage] = useState('');

  const deleteMembershipToken = async () => {
    await APIClient('/api/appsettings/membership/token/', { method: 'DELETE' });
    reloadToken();
    setProfileResponseError('');
    setProfileResponse(null);
  };

  const updateToken = async () => {
    setNotSaved('');
    try {
      await APIClient('/api/appsettings/membership/token/', {
        method: 'POST',
        body: { token: newToken },
      });
      setNewToken(null);
      setInputType('password');
      reloadToken();
    } catch (error) {
      setNotSaved(`Not saved: ${errorText(error)}`);
    }
  };

  const fetchProfile = async () => {
    setProfileResponse(null);
    setProfileResponseError('');
    setSubSyncMessage('');

    try {
      setIsLoadingProfile(true);
      const { data } = await APIClient<ProfileResponseType>('/api/appsettings/membership/profile/');
      if (data) setProfileResponse(data);
    } catch (error) {
      setProfileResponseError(errorText(error));
    } finally {
      setIsLoadingProfile(false);
    }
  };

  const fetchSyncSubscriptions = async () => {
    setProfileResponseError('');
    setSubSyncMessage('');

    try {
      setIsLoadingSync(true);
      await APIClient('/api/appsettings/membership/sync/', { method: 'POST' });
      setSubSyncMessage('Task created');
    } catch (error) {
      setProfileResponseError(errorText(error));
    } finally {
      setIsLoadingSync(false);
    }
  };

  const toggleShowKey = () => {
    if (inputType === 'password') {
      setInputType('text');
    } else {
      setInputType('password');
    }
  };

  const handleInputChange = (value: string) => {
    setNewToken(value);
  };

  return (
    <>
      <h2>Membership</h2>
      <p className="ux-help">
        For sponsors of the original TubeArchivist project. Not needed for anything else here.
      </p>
      <details className="ux-panel">
        <summary>How it works</summary>
        <p>
          Unlock additional perks by sponsoring this project. More details on{' '}
          <a href="https://members.tubearchivist.com/" target="_blank" rel="noopener noreferrer">
            members.tubearchivist.com
          </a>
          .
        </p>
        <ul>
          <li>
            Enter the API token from{' '}
            <a href="https://members.tubearchivist.com/profile">
              members.tubearchivist.com/profile
            </a>
            .
          </li>
          <li>Click on validate to verify everything is working.</li>
          <li>
            Setup the{' '}
            <a href="https://github.com/tubearchivist/members" target="_blank">
              Client Container
            </a>
            .
          </li>
          <li>
            If you are subscribed to fewer channels than your sponsor tier allows, you can directly
            sync all your subscriptions here.
          </li>
          <ul>
            <li>Repeat the sync after changing subscriptions here.</li>
            <li>
              That will unsubscribe from channels on the membership platform if you are no longer
              subscribed here.
            </li>
          </ul>
        </ul>
      </details>
      <div className="settings-box-wrapper">
        <div>
          <p>Membership API key</p>
        </div>
        <div>
          <input
            type={inputType}
            aria-label="Membership API key"
            autoComplete="off"
            value={newToken || membershipApiToken || ''}
            onChange={e => handleInputChange(e.target.value)}
          />
          <LoadError error={tokenError} retry={reloadToken} />
          {notSaved && (
            <p className="ux-error-text" role="alert">
              {notSaved}
            </p>
          )}
          <div className="button-box">
            {(membershipApiToken || newToken) && (
              <button onClick={toggleShowKey}>{inputType === 'password' ? 'Show' : 'Hide'}</button>
            )}
            {newToken && (
              <>
                <button onClick={updateToken}>Save</button>
                <button onClick={() => setNewToken(null)}>Cancel</button>
              </>
            )}
            {membershipApiToken && (
              <button className="danger-button" onClick={() => setConfirmDelete(true)}>
                Delete…
              </button>
            )}
          </div>
        </div>
        {membershipApiToken && (
          <>
            <div>
              <p>Your Profile</p>
            </div>
            <div>
              <div className="button-box">
                {isLoadingProfile ? (
                  <LoadingIndicator />
                ) : (
                  <button onClick={fetchProfile}>Validate</button>
                )}
                {isLoadingSync ? (
                  <LoadingIndicator />
                ) : (
                  <button onClick={fetchSyncSubscriptions}>Sync Subscriptions</button>
                )}
              </div>
              {profileResponseError && <p className="danger-zone">Error: {profileResponseError}</p>}
              {profileResponse && (
                <>
                  <p>
                    Username: {profileResponse.user.username}
                    <br />
                    Sponsortier: {profileResponse.sponsor_tier.name} -{' '}
                    {profileResponse.sponsor_tier.description}
                    <br />
                    Subscriptions: {profileResponse.subscription_count}/
                    {profileResponse.sponsor_tier.max_subs}
                    <br />
                    Socket:{' '}
                    {profileResponse.is_connected ? (
                      'Established'
                    ) : (
                      <>
                        Not established. Make sure the{' '}
                        <a href="https://github.com/tubearchivist/members" target="_blank">
                          Client Container
                        </a>{' '}
                        is connected.
                      </>
                    )}
                  </p>
                </>
              )}
              {subSyncMessage && <p>Sync: {subSyncMessage}</p>}
            </div>
          </>
        )}
      </div>
      {confirmDelete && (
        <ConfirmDialog
          title="Delete the membership key?"
          onClose={() => setConfirmDelete(false)}
          choices={[{ label: 'Delete key', danger: true, run: deleteMembershipToken }]}
        >
          <p>The connection to the membership platform stops until you enter a key again.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
