/** why something thrown by APIClient (or anything else) failed, to show to the user */
const errorText = (error: unknown): string =>
  (error as { message?: string } | undefined)?.message || 'Something went wrong.';

export default errorText;
