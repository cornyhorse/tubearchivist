import APIClient from '../../functions/APIClient';
import { BulkFilter, toBulkParams } from '../../functions/bulkFilter';

const deleteDownloadQueueByFilter = async (filters: BulkFilter) => {
  return APIClient(`/api/download/?${toBulkParams(filters)}`, {
    method: 'DELETE',
  });
};

export default deleteDownloadQueueByFilter;
