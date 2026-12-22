import { ComponentType, lazy, Suspense } from 'react';
import loadPage from '../functions/loadPage';
import LoadingIndicator from './LoadingIndicator';

/** a page whose code is only loaded when it's opened */
const lazyPage = <P extends object>(
  name: string,
  load: () => Promise<{ default: ComponentType<P> }>,
) => {
  const Page = lazy(() => loadPage(name, load)) as unknown as ComponentType<P>;
  return (props: P) => (
    <Suspense
      fallback={
        <div className="boxed-content">
          <LoadingIndicator />
        </div>
      }
    >
      <Page {...props} />
    </Suspense>
  );
};

export default lazyPage;
