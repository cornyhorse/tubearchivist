import { useEffect } from 'react';

/** call it every so many milliseconds while the page is visible; null switches it off */
const usePolling = (callback: () => void, interval: number | null) => {
  useEffect(() => {
    if (interval === null) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') callback();
    }, interval);
    // back on this tab: don't wait for the next turn
    const onVisible = () => {
      if (document.visibilityState !== 'hidden') callback();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [callback, interval]);
};

export default usePolling;
