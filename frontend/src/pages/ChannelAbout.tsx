import { ReactNode, useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { ChannelOutletContextType } from './ChannelBase';
import Linkify from '../components/Linkify';
import deleteChannel from '../api/actions/deleteChannel';
import Routes from '../configuration/routes/RouteList';
import queueReindex, { ReindexType, ReindexTypeEnum } from '../api/actions/queueReindex';
import formatDate from '../functions/formatDates';
import updateChannelOverwrites from '../api/actions/updateChannelOverwrite';
import attempt from '../functions/attempt';
import useIsAdmin from '../functions/useIsAdmin';
import InputConfig from '../components/InputConfig';
import ToggleConfig from '../components/ToggleConfig';
import RuleEditor from '../components/rules/RuleEditor';
import EmbyNumberingSelect from '../components/EmbyNumberingSelect';
import ConfirmDialog from '../components/ux/ConfirmDialog';
import ExpandableText from '../components/ux/ExpandableText';
import { SettingRow } from '../components/settings/SettingField';

type OverwriteValue = string | boolean | number | null;

type OverwriteFieldProps = {
  type: 'text' | 'number';
  name: string;
  label: string;
  help: ReactNode;
  danger?: boolean;
  saved: string | number | null;
  onSave: (name: string, value: OverwriteValue) => Promise<void>;
};

/** one setting that replaces the general one for this channel; empty uses the general one */
const OverwriteField = ({
  type,
  name,
  label,
  help,
  danger,
  saved,
  onSave,
}: OverwriteFieldProps) => {
  const [value, setValue] = useState(saved);
  return (
    <SettingRow
      label={label}
      help={help}
      danger={danger}
      effect={saved === null ? 'Uses the general setting.' : undefined}
    >
      <InputConfig
        type={type}
        name={name}
        label={label}
        value={value}
        setValue={setValue as React.Dispatch<React.SetStateAction<string | null>>}
        oldValue={saved}
        updateCallback={async (key, next) => {
          await onSave(key, next);
          setValue(next as string | number | null);
        }}
      />
    </SettingRow>
  );
};

const ChannelAbout = () => {
  const { channel, reloadChannel, setStartNotification } =
    useOutletContext() as ChannelOutletContextType;
  const navigate = useNavigate();
  const isAdmin = useIsAdmin();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reindex, setReindex] = useState(false);

  const channelId = channel.channel_id;
  const overwrites = channel.channel_overwrites;
  const archived = channel.source === 'archive';
  const sponsorBlock = overwrites?.integrate_sponsorblock ?? null;

  const saveOverwrite = async (key: string, value: OverwriteValue) => {
    await updateChannelOverwrites(channelId, key, value);
    reloadChannel();
  };

  const refreshMetadata = (withVideos: boolean) =>
    attempt(async () => {
      await queueReindex([channelId], ReindexTypeEnum.channel as ReindexType, withVideos);
      setReindex(true);
      setStartNotification(true);
    });

  return (
    <>
      <title>{`TA | Channel: About ${channel.channel_name}`}</title>
      <div className="boxed-content readable" key={channelId}>
        <section className="ux-panel" aria-label="Description">
          {channel.channel_description ? (
            <ExpandableText>
              <Linkify>{channel.channel_description}</Linkify>
            </ExpandableText>
          ) : (
            <p className="ux-muted">This channel has no description.</p>
          )}
          {channel.channel_tags && channel.channel_tags.length > 0 && (
            <ul className="tag-list" aria-label="Tags">
              {channel.channel_tags.map(tag => (
                <li key={tag}>{tag}</li>
              ))}
            </ul>
          )}
          <p className="video-facts">
            {archived ? (
              <span>From files you added</span>
            ) : (
              <>
                {channel.channel_active ? (
                  <a
                    href={`https://www.youtube.com/channel/${channelId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open on YouTube
                  </a>
                ) : (
                  <span>No longer on YouTube</span>
                )}
                <span>Metadata refreshed {formatDate(channel.channel_last_refresh)}</span>
              </>
            )}
          </p>
        </section>

        {isAdmin && !archived && (
          <>
            <section className="ux-settings-section" aria-labelledby="channel-downloads">
              <h2 id="channel-downloads">Downloads from this channel</h2>
              <OverwriteField
                type="text"
                name="download_format"
                label="Download format"
                help="Used for this channel instead of the general format."
                saved={overwrites?.download_format ?? null}
                onSave={saveOverwrite}
              />
              <SettingRow
                label="Keep track of all its playlists"
                help="Adds every playlist of this channel to the archive. Slow for channels with many playlists."
              >
                <ToggleConfig
                  name="index_playlists"
                  label="Keep track of all its playlists"
                  value={overwrites?.index_playlists ?? false}
                  updateCallback={(name, value) => attempt(() => saveOverwrite(name, value))}
                />
              </SettingRow>
              <SettingRow
                label="SponsorBlock"
                help={
                  <>
                    Skip the segments people marked on{' '}
                    <a href="https://sponsor.ajay.app/" target="_blank" rel="noopener noreferrer">
                      SponsorBlock
                    </a>
                    .
                  </>
                }
              >
                <select
                  aria-label="SponsorBlock"
                  value={sponsorBlock === null ? '' : String(sponsorBlock)}
                  onChange={event =>
                    attempt(() =>
                      saveOverwrite(
                        'integrate_sponsorblock',
                        event.target.value === '' ? null : event.target.value === 'true',
                      ),
                    )
                  }
                >
                  <option value="">Use the general setting</option>
                  <option value="true">On for this channel</option>
                  <option value="false">Off for this channel</option>
                </select>
              </SettingRow>
              <OverwriteField
                type="number"
                name="subscriptions_channel_size"
                label="Videos to look at"
                help="How many of the newest videos a check looks at. 0 skips videos."
                saved={overwrites?.subscriptions_channel_size ?? null}
                onSave={saveOverwrite}
              />
              <OverwriteField
                type="number"
                name="subscriptions_shorts_channel_size"
                label="Shorts to look at"
                help="The same for Shorts. 0 skips them."
                saved={overwrites?.subscriptions_shorts_channel_size ?? null}
                onSave={saveOverwrite}
              />
              <OverwriteField
                type="number"
                name="subscriptions_live_channel_size"
                label="Livestreams to look at"
                help="The same for livestreams. 0 skips them."
                saved={overwrites?.subscriptions_live_channel_size ?? null}
                onSave={saveOverwrite}
              />
              <OverwriteField
                type="number"
                name="autodelete_days"
                label="Delete watched videos after"
                help="Days after watching until a video and its file are deleted from the archive. 0 never deletes this channel’s videos."
                danger
                saved={overwrites?.autodelete_days ?? null}
                onSave={saveOverwrite}
              />
            </section>

            <section className="ux-settings-section" aria-labelledby="channel-rule">
              <h2 id="channel-rule">Download rule</h2>
              <p className="ux-help">
                Which videos of this channel download. Empty fields match everything. Without a rule
                here the default rule applies; save a disabled rule to download everything anyway.
                Videos you add by link always download.
              </p>
              <RuleEditor
                key={JSON.stringify(channel.download_rule ?? null)}
                scope="channel"
                targetId={channelId}
                rule={channel.download_rule ?? null}
                onSaved={reloadChannel}
              />
            </section>
          </>
        )}

        {isAdmin && (
          <>
            <section className="ux-settings-section" aria-labelledby="channel-emby">
              <h2 id="channel-emby">Emby</h2>
              <SettingRow
                label="Episode numbering"
                help="How this channel’s videos are numbered as episodes. Numbers already given are kept when you add older videos."
              >
                <EmbyNumberingSelect
                  kind="channel"
                  id={channelId}
                  value={channel.emby_numbering ?? 'date'}
                  options={['date', 'year_frozen', 'absolute_frozen']}
                  onSaved={reloadChannel}
                />
              </SettingRow>
            </section>

            <section className="ux-settings-section" aria-labelledby="channel-maintenance">
              <h2 id="channel-maintenance">Maintenance</h2>
              {!archived && (
                <SettingRow
                  label="Refresh metadata"
                  help="Reads names, descriptions and counts from YouTube again. Including the videos can take a while."
                  status={reindex ? 'Refresh scheduled.' : ''}
                >
                  <div className="ux-inline-form">
                    <button type="button" disabled={reindex} onClick={() => refreshMetadata(false)}>
                      Refresh the channel
                    </button>
                    <button type="button" disabled={reindex} onClick={() => refreshMetadata(true)}>
                      Refresh the channel and its videos
                    </button>
                  </div>
                </SettingRow>
              )}
              <SettingRow
                label="Delete this channel"
                help="Removes the channel, all its videos and their files."
                danger
              >
                <button
                  type="button"
                  className="danger-button"
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete channel…
                </button>
              </SettingRow>
            </section>
          </>
        )}
      </div>

      {confirmDelete && (
        <ConfirmDialog
          title={`Delete ${channel.channel_name}?`}
          onClose={() => setConfirmDelete(false)}
          choices={[
            {
              label: 'Delete channel and all its videos',
              danger: true,
              run: async () => {
                await deleteChannel(channelId);
                navigate(Routes.Channels);
              },
            },
          ]}
        >
          <p>
            The channel, <strong>every downloaded video of it</strong> and the files on disk are
            deleted. This can’t be undone.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
};

export default ChannelAbout;
