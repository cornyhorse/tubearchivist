import { ApiError } from './APIClient';
import errorText from './errorText';

/** run an update for every id; if some fail the others still run, and it throws saying how many */
const forEachId = async <T>(ids: string[], update: (id: string) => Promise<T>): Promise<T[]> => {
  const results = await Promise.allSettled(ids.map(update));
  const failed = results.filter(result => result.status === 'rejected');
  if (failed.length > 0) {
    const reason = failed[0].reason as ApiError;
    throw {
      status: reason?.status ?? 0,
      message: `${failed.length} of ${ids.length} failed: ${errorText(reason)}`,
    } as ApiError;
  }
  return results.filter(result => result.status === 'fulfilled').map(result => result.value);
};

export default forEachId;
