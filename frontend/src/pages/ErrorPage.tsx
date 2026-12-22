import { useRouteError } from 'react-router-dom';
import Routes from '../configuration/routes/RouteList';

// This is not always the correct response
type ErrorType = {
  statusText?: string;
  message?: string;
};

const ErrorPage = () => {
  const error = useRouteError() as ErrorType;

  console.error('ErrorPage', error);

  return (
    <>
      <title>TA | Something went wrong</title>
      <main className="boxed-content message-page">
        <h1>Something went wrong</h1>
        <p>The page stopped working. Loading it again often helps.</p>
        {(error?.statusText || error?.message) && (
          <p className="ux-muted">
            <code>{error.statusText || error.message}</code>
          </p>
        )}
        <p className="button-box">
          <button type="button" className="primary" onClick={() => window.location.reload()}>
            Load it again
          </button>
          {/* a full load, since the app itself may be what broke */}
          <a className="button-link" href={Routes.Home}>
            Go to Home
          </a>
        </p>
      </main>
    </>
  );
};

export default ErrorPage;
