import errorText from '../functions/errorText';

type LoadErrorProps = {
  /** what the load threw; nothing is shown without one */
  error: unknown;
  retry: () => void;
};

/** says that something couldn't be loaded, instead of an endless spinner */
const LoadError = ({ error, retry }: LoadErrorProps) => {
  if (!error) return null;
  return (
    <p className="ux-error-text" role="alert">
      This couldn’t be loaded: {errorText(error)}{' '}
      <button type="button" className="ux-link-button" onClick={retry}>
        Try again
      </button>
    </p>
  );
};

export default LoadError;
