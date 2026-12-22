/**
 * TA's schedules are a short cron: "minute hour day-of-week" (0 = Sunday),
 * or "auto" for the backend's default. The scheduler won't run anything
 * more often than once an hour.
 */

export type SchedulePreset = 'off' | 'hourly' | 'every6h' | 'daily' | 'weekly' | 'auto' | 'custom';

type ParsedSchedule = {
  preset: SchedulePreset;
  time?: string;
  /** 0 = Sunday */ weekday?: number;
};

const pad = (value: number) => String(value).padStart(2, '0');

/** recognise a schedule as one of the presets */
export const parseSchedule = (schedule: string | null | undefined): ParsedSchedule => {
  const value = (schedule ?? '').trim();
  if (!value || value === 'false') return { preset: 'off' };
  if (value === 'auto') return { preset: 'auto' };
  const parts = value.split(/\s+/);
  if (parts.length !== 3) return { preset: 'custom' };
  const [minute, hour, weekday] = parts;
  const atOneTime = /^\d{1,2}$/.test(minute) && /^\d{1,2}$/.test(hour);
  const time = `${pad(Number(hour))}:${pad(Number(minute))}`;
  if (atOneTime && /^[0-7]$/.test(weekday)) {
    return { preset: 'weekly', time, weekday: Number(weekday) % 7 };
  }
  if (weekday !== '*') return { preset: 'custom' };
  if (minute === '0' && hour === '*') return { preset: 'hourly' };
  if (minute === '0' && hour === '*/6') return { preset: 'every6h' };
  if (atOneTime) return { preset: 'daily', time };
  return { preset: 'custom' };
};

/** the cron for a preset; null means remove the schedule */
export const presetToCron = (
  preset: SchedulePreset,
  time = '03:00',
  weekday = 0,
): string | null => {
  const [hour, minute] = time.split(':').map(Number);
  switch (preset) {
    case 'off':
      return null;
    case 'hourly':
      return '0 * *';
    case 'every6h':
      return '0 */6 *';
    case 'auto':
      return 'auto';
    case 'daily':
      return `${minute} ${hour} *`;
    case 'weekly':
      return `${minute} ${hour} ${weekday}`;
    default:
      return null;
  }
};

export const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

/** "today 18:00", "tomorrow 03:00", "Saturday 08:30", or a date beyond a week */
export const formatNextRun = (when: Date, now = new Date()): string => {
  const time = `${pad(when.getHours())}:${pad(when.getMinutes())}`;
  const startOfDay = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((startOfDay(when) - startOfDay(now)) / 86400000);
  if (days === 0) return `today ${time}`;
  if (days === 1) return `tomorrow ${time}`;
  if (days < 7) return `${WEEKDAYS[when.getDay()]} ${time}`;
  return `${when.toLocaleDateString()} ${time}`;
};

/** a schedule in plain words, e.g. "Every 6 hours", "Daily at 03:00" */
export const describeSchedule = (schedule: string | null | undefined): string => {
  const parsed = parseSchedule(schedule);
  switch (parsed.preset) {
    case 'off':
      return 'Off';
    case 'auto':
      return 'Automatic (TA’s default)';
    case 'hourly':
      return 'Every hour';
    case 'every6h':
      return 'Every 6 hours';
    case 'daily':
      return `Daily at ${parsed.time}`;
    case 'weekly':
      return `Every ${WEEKDAYS[parsed.weekday ?? 0]} at ${parsed.time}`;
    default:
      return `Custom: ${schedule}`;
  }
};
