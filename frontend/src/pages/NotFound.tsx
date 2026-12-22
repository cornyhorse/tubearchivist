import { Link } from 'react-router-dom';
import Routes from '../configuration/routes/RouteList';

const NotFound = ({ failType = 'page' }) => {
  return (
    <>
      <title>TA | Not found</title>
      <div className="boxed-content message-page">
        <h1>That {failType} isn’t here</h1>
        <p>It may have been deleted, or the link may be wrong.</p>
        <p className="button-box">
          <Link className="button-link primary" to={Routes.Home}>
            Go to Home
          </Link>
          <Link className="button-link" to={Routes.Search}>
            Search the archive
          </Link>
        </p>
      </div>
    </>
  );
};

export default NotFound;
