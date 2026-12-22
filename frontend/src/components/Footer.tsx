import { Link } from 'react-router-dom';
import Routes from '../configuration/routes/RouteList';
import { FORK_REPO, UPSTREAM_BASE } from '../configuration/project';
import { useAuthStore } from '../stores/AuthDataStore';

const Footer = () => {
  const { auth } = useAuthStore();
  const version = auth?.version;
  const update = auth?.ta_update?.version;

  return (
    <footer className="footer">
      <span title={`Fork of TubeArchivist ${UPSTREAM_BASE}`}>TubeArchivist {version}</span>
      {update && (
        <a href={`${FORK_REPO}/compare/${version}...${update}`} target="_blank" rel="noreferrer">
          {update} is available
        </a>
      )}
      <Link to={Routes.About}>About</Link>
      <a href={FORK_REPO} target="_blank" rel="noreferrer">
        Source
      </a>
    </footer>
  );
};

export default Footer;
