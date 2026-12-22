/** what a bulk action on the found videos list applies to: the same filters as the list */
export type BulkFilter = {
  filter: 'ignore' | 'pending';
  channel: string | null;
  vid_type: string | null;
  error: string | null;
  q: string;
};

export const toBulkParams = (filters: BulkFilter) => {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value) params.append(key, value);
  });
  return params.toString();
};
