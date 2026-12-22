import { Link, Outlet } from 'react-router-dom';
import Routes from '../configuration/routes/RouteList';
import useIsAdmin from '../functions/useIsAdmin';
import { useUserAccountStore } from '../stores/UserAccountStore';

// The server refuses these pages' requests for everyone else, so a typed or
// shared address says so instead of showing forms that can't be saved.
const AdminPages = () => {
  const isAdmin = useIsAdmin();
  const { userAccount } = useUserAccountStore();

  if (isAdmin) return <Outlet />;
  // not known yet on the first render
  if (!userAccount) return null;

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
