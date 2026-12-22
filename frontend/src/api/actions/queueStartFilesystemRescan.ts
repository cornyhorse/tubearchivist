import APIClient from '../../functions/APIClient';

type RescanOptions = {
  ignore_error: boolean;
  prefer_local: boolean;
  /** forget videos even when many files are missing */
  allow_large_removal: boolean;
};

const queueStartFilesystemRescan = async (body: RescanOptions) => {
  return APIClient('/api/appsettings/rescan-filesystem/', { method: 'POST', body });
};
export default queueStartFilesystemRescan;
