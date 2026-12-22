import { Link } from 'react-router-dom';
import Routes from '../configuration/routes/RouteList';
import { FORK_REPO, UPSTREAM_BASE, UPSTREAM_REPO } from '../configuration/project';
import useIsAdmin from '../functions/useIsAdmin';
import { useAuthStore } from '../stores/AuthDataStore';

const About = () => {
  const { auth } = useAuthStore();
  const isAdmin = useIsAdmin();

  return (
    <>
      <title>TA | About</title>
      <div className="boxed-content readable">
        <div className="title-bar">
          <h1>About TubeArchivist</h1>
          <p className="ux-help">Your own archive of YouTube videos, on your own server.</p>
        </div>

        <section className="ux-panel">
          <h2>This version</h2>
          <dl className="ux-facts">
            <dt>Version</dt>
            <dd>{auth?.version ?? 'unknown'}</dd>
            <dt>Based on</dt>
            <dd>
              <a href={UPSTREAM_REPO} target="_blank" rel="noreferrer">
                TubeArchivist
              </a>{' '}
              {UPSTREAM_BASE}
            </dd>
            <dt>Source code</dt>
            <dd>
              <a href={FORK_REPO} target="_blank" rel="noreferrer">
                {FORK_REPO.replace('https://', '')}
              </a>
            </dd>
            <dt>Licence</dt>
            <dd>
              <a href={`${FORK_REPO}/blob/main/LICENSE`} target="_blank" rel="noreferrer">
                GNU General Public License, version 3
              </a>
            </dd>
          </dl>
          <p className="ux-muted">
            This is a modified version, kept separately. Its problems belong in{' '}
            <a href={`${FORK_REPO}/issues`} target="_blank" rel="noreferrer">
              its own issue list
            </a>
            , not with the original project.
          </p>
        </section>

        <section className="ux-panel">
          <h2>Help</h2>
          <p>
            The{' '}
            <a href="https://docs.tubearchivist.com" target="_blank" rel="noreferrer">
              user guide
            </a>{' '}
            is the original project’s. Some pages here look and work differently.
          </p>
          {isAdmin && (
            <p>
              Everything you can change is in <Link to={Routes.SettingsDashboard}>Settings</Link>.
            </p>
          )}
        </section>
      </div>
    </>
  );
};

export default About;
