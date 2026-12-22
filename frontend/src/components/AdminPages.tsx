import { Link, Outlet } from 'react-router-dom';
import { useState } from 'react';
import Routes from '../configuration/routes/RouteList';
import loadUserAccount from '../api/loader/loadUserAccount';
import errorText from '../functions/errorText';
import useIsAdmin from '../functions/useIsAdmin';
import { useUserAccountStore } from '../stores/UserAccountStore';
import LoadError from './LoadError';

// The server refuses these pages' requests for everyone else, so a typed or
// shared address says so instead of showing forms that can't be saved.
const AdminPages = () => {
  const isAdmin = useIsAdmin();
  const { userAccount, setUserAccount, accountFailed } = useUserAccountStore();
  const [problem, setProblem] = useState('the server didn’t say who you are.');

  if (isAdmin) return <Outlet />;
  // not known yet on the first render
  if (!userAccount && !accountFailed) return null;

  if (!userAccount) {
    const retry = async () => {
      try {
        const { data } = await loadUserAccount();
        if (data) setUserAccount(data);
      } catch (error) {
        setProblem(errorText(error));
      }
    };
    return (
      <div className="boxed-content">
        <LoadError error={{ message: problem }} retry={retry} />
      </div>
    );
  }

  return (
    <>
      <title>TA | Admins only</title>
      <div className="boxed-content message-page">
        <h1>Only admins can open this page</h1>
        <p>Ask the person who runs this server to make you an admin.</p>
        <p className="button-box">
          <Link className="button-link primary" to={Routes.Home}>
            Go to Home
          </Link>
        </p>
      </div>
    </>
  );
};

export default AdminPages;
