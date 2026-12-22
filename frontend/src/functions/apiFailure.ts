/** what went wrong, from an answer of APIClient that carries an error; null when it worked */
const apiFailure = (result: unknown): string | null => {
  const response = result as { status?: number; error?: { error?: string } } | undefined;
  if (!response?.error && !(Number(response?.status) >= 400)) return null;
  return response?.error?.error ?? 'The server refused.';
};

export default apiFailure;
