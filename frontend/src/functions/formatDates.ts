/** a plain date, or midnight UTC, which is how a date without a time is stored */
const DAY_ONLY = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00(?:\.0+)?(?:Z|\+00:00))?$/;

const formatDate = (date: string | number | Date) => {
  // a day has no time zone: reading it as UTC shows the day before west of Greenwich
  const day = typeof date === 'string' ? date.match(DAY_ONLY) : null;
  const dateObj = day
    ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]))
    : new Date(date);
  return Intl.DateTimeFormat(navigator.language).format(dateObj);
};

export default formatDate;
