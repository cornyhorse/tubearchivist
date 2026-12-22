import APIClient from '../../functions/APIClient';
import { BulkFilter, toBulkParams } from '../../functions/bulkFilter';

export type DownloadQueueStatus = 'ignore' | 'pending' | 'priority' | 'clear_error';

const updateDownloadQueueByFilter = async (filters: BulkFilter, status: DownloadQueueStatus) => {
  return APIClient(`/api/download/?${toBulkParams(filters)}`, {
    method: 'PATCH',
    body: { status: status },
  });
};

export default updateDownloadQueueByFilter;
