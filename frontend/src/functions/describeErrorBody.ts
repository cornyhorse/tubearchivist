/** keys that hold the message itself rather than name a field */
const UNNAMED = ['error', 'errors', 'message', 'detail', 'non_field_errors'];

const messages = (value: unknown): string[] => {
  if (value === null || value === undefined || value === '') return [];
  if (Array.isArray(value)) return value.flatMap(messages);
  if (typeof value !== 'object') return [String(value)];
  const { url, error } = value as { url?: unknown; error?: unknown };
  if (url && error) return [`${url}: ${error}`];
  return Object.entries(value).flatMap(([key, inner]) =>
    messages(inner).map(text =>
      UNNAMED.includes(key) ? text : `${key.replaceAll('_', ' ')}: ${text}`,
    ),
  );
};

/** all messages of an error answer in one line, with the field each one is about */
const describeErrorBody = (body: unknown): string => messages(body).join('; ');

export default describeErrorBody;
