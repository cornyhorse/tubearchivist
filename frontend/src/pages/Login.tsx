import { useEffect, useState } from 'react';
import Routes from '../configuration/routes/RouteList';
import { useNavigate } from 'react-router-dom';
import { FORK_REPO } from '../configuration/project';
import signIn from '../api/actions/signIn';
import loadAuth from '../api/loader/loadAuth';
import LoadingIndicator from '../components/LoadingIndicator';

const Login = () => {
  const navigate = useNavigate();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [saveLogin, setSaveLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [waitingForBackend, setWaitingForBackend] = useState(false);
  const [waitedCount, setWaitedCount] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (event: { preventDefault: () => void }) => {
    event.preventDefault();

    if (waitingForBackend) {
      return false;
    }

    setErrorMessage(null);
    setBusy(true);
    try {
      const loginResponse = await signIn(username, password, saveLogin);
      if (loginResponse.status === 204) {
        navigate(Routes.Home);
        return;
      }
      const data = await loginResponse.json().catch(() => null);
      setErrorMessage(data?.error || 'the server gave no reason.');
    } catch {
      setErrorMessage('the server can’t be reached.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    let retryCount = 0;

    const backendCheckInterval = setInterval(async () => {
      try {
        const auth = await loadAuth();

        const authData = await auth.json();

        if (auth.status === 403) {
          setWaitingForBackend(false);
          clearInterval(backendCheckInterval);
        }

        if (authData.response === 'pong') {
          setWaitingForBackend(false);
          clearInterval(backendCheckInterval);

          navigate(Routes.Home);
        }
      } catch {
        retryCount += 1;
        setWaitedCount(retryCount);
        setWaitingForBackend(true);
      }
    }, 1000);

    return () => {
      clearInterval(backendCheckInterval);
    };
  }, [navigate]);

  return (
    <>
      <title>TA | Sign in</title>
      <main className="login-page">
        <div className="login-logo" role="img" aria-label="TubeArchivist" />
        <h1>Sign in</h1>

        {errorMessage !== null && (
          <p className="ux-error-text" role="alert">
            You’re not signed in: {errorMessage}
          </p>
        )}

        <form onSubmit={handleSubmit}>
          <label htmlFor="id_username">Username</label>
          <input
            type="text"
            name="username"
            id="id_username"
            autoComplete="username"
            autoCapitalize="none"
            maxLength={150}
            required
            autoFocus
            value={username}
            onChange={event => setUsername(event.target.value)}
          />

          <label htmlFor="id_password">Password</label>
          <input
            type="password"
            name="password"
            id="id_password"
            autoComplete="current-password"
            required
            value={password}
            onChange={event => setPassword(event.target.value)}
          />

          <label className="ux-check">
            <input
              type="checkbox"
              name="remember_me"
              checked={saveLogin}
              onChange={() => setSaveLogin(!saveLogin)}
            />
            Keep me signed in
          </label>

          {waitingForBackend ? (
            <p role="status">
              Waiting for the server… <LoadingIndicator />
            </p>
          ) : (
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          )}
        </form>

        {waitingForBackend && waitedCount > 10 && (
          <section className="ux-panel">
            <h2>The server isn’t answering</h2>
            <p>It can take a minute to start. If it stays like this, check these settings:</p>
            <ul>
              <li>
                <code>TA_HOST={window.location.origin}</code>
              </li>
              <li>
                <code>REDIS_CON=redis://archivist-redis:6379</code>
              </li>
            </ul>
          </section>
        )}

        <p className="ux-muted">
          <a href={FORK_REPO} target="_blank" rel="noreferrer">
            Source code
          </a>
        </p>
      </main>
    </>
  );
};

export default Login;
