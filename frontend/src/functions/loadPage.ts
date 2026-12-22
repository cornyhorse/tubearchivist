/**
 * Load the file of a page. After an update of the server the old files are
 * gone, so a page that can't be loaded reloads the app once; if it still
 * can't, the error page shows.
 */
const loadPage = async <T>(
  name: string,
  load: () => Promise<T>,
  reload = () => window.location.reload(),
): Promise<T> => {
  const key = `ta-page-reload-${name}`;
  try {
    const page = await load();
    try {
      sessionStorage.removeItem(key);
    } catch {
      // storage blocked: nothing was kept either
    }
    return page;
  } catch (error) {
    try {
      if (sessionStorage.getItem(key)) throw error;
      sessionStorage.setItem(key, 'true');
    } catch {
      throw error;
    }
    reload();
    // keep the spinner until the reload happens
    return new Promise(() => {});
  }
};

export default loadPage;
