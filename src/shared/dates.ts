/** Dates are ISO strings (YYYY-MM-DD). All arithmetic uses UTC, so the time zone cannot shift a day. */
export type Day = string;

export function today(): Day {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function addDays(day: Day, count: number): Day {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(from: Day, to: Day): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function isWeekday(day: Day): boolean {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return weekday !== 0 && weekday !== 6;
}

/** Returns the same day, or the next Monday if the day is on a weekend. */
export function onWeekday(day: Day): Day {
  let result = day;
  while (!isWeekday(result)) result = addDays(result, 1);
  return result;
}

/** A negative count goes back. */
export function addWeekdays(day: Day, count: number): Day {
  let result = onWeekday(day);
  for (let left = count; left > 0; left--) result = onWeekday(addDays(result, 1));
  for (let left = count; left < 0; left++) do result = addDays(result, -1); while (!isWeekday(result));
  return result;
}

/** The count that `addWeekdays` needs to go from one day to the other. */
export function weekdaysBetween(from: Day, to: Day): number {
  const [start, end] = [onWeekday(from), onWeekday(to)];
  let count = 0;
  if (start <= end) for (let day = start; day < end; day = addWeekdays(day, 1)) count++;
  else for (let day = end; day < start; day = addWeekdays(day, 1)) count--;
  return count;
}

export const isDay = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
