const plural = (count: number, unit: string) =>
  `${count.toLocaleString(navigator.language)} ${unit}${count === 1 ? '' : 's'}`;

/** a long time in the one or two units people think in: "21 days", "5 hours", "12 minutes" */
const formatDuration = (seconds: number): string => {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return plural(minutes, 'minute');
  const hours = Math.round(seconds / 3600);
  if (hours < 48) return plural(hours, 'hour');
  return plural(Math.round(seconds / 86400), 'day');
};

export default formatDuration;
