import { DEFAULT_PRIMARY_INFO_DISPLAY, DEFAULT_SORT_BY } from '../../const';
import { HomeAssistant } from '../../lib/types';
import { CardConfig, DisplayItem, ScheduleStorageEntry } from '../../types';
import { computeScheduleDisplay } from '../format/compute_schedule_display';
import { computeTimestamp } from '../time/compute_timestamp';

export const SORT_KEYS = ['relative-time', 'title', 'title-desc', 'time-of-day'] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export const resolveSortBy = (sortBy?: string[] | string): string[] => [sortBy || DEFAULT_SORT_BY].flat();

// if several keys are configured, the one applied last by sortSchedules wins
export const activeSortKey = (sortBy: string[]): SortKey | undefined =>
  (['title', 'title-desc', 'time-of-day', 'relative-time'] as const).find((key) => sortBy.includes(key));

export const setSortKey = (sortBy: string[], key: SortKey): string[] => [key, ...sortBy.filter((e) => e == 'state')];

export const toggleSortByState = (sortBy: string[]): string[] =>
  sortBy.includes('state') ? sortBy.filter((e) => e != 'state') : [...sortBy, 'state'];

const compareNumbers = (a: number, b: number) => (a < b ? -1 : a > b ? 1 : 0);

const nextTimestamp = (schedule: ScheduleStorageEntry) =>
  new Date(schedule.timestamps[schedule.next_entries[0]]).valueOf();

const sortByRelativeTime = (scheduleA: ScheduleStorageEntry, scheduleB: ScheduleStorageEntry) => {
  const remainingA = nextTimestamp(scheduleA);
  const remainingB = nextTimestamp(scheduleB);
  const now = new Date().valueOf();
  const tieBreak = scheduleA.entity_id < scheduleB.entity_id ? 1 : -1;

  // schedules without a next execution go last
  if (isNaN(remainingA) || isNaN(remainingB)) {
    if (isNaN(remainingA) && isNaN(remainingB)) return tieBreak;
    return isNaN(remainingA) ? 1 : -1;
  }

  const reverse = remainingA < now && remainingB < now;

  if (remainingA < now && remainingB >= now) return 1;
  else if (remainingA >= now && remainingB < now) return -1;
  else if (remainingA > remainingB) return reverse ? -1 : 1;
  else if (remainingA < remainingB) return reverse ? 1 : -1;
  return tieBreak;
};

const scheduleTitle = (schedule: ScheduleStorageEntry, config: CardConfig, hass: HomeAssistant) => {
  // drop markup, the relative time is filled in by the row and is no part of the title
  const plainText = (display: (DisplayItem | string)[] | DisplayItem | string) =>
    computeScheduleDisplay(schedule, display, hass, config.customize)
      .join(' ')
      .replace(/<[^>]*>/g, '')
      .trim();
  try {
    return (
      plainText(config.display_options?.primary_info || DEFAULT_PRIMARY_INFO_DISPLAY) ||
      plainText(DEFAULT_PRIMARY_INFO_DISPLAY)
    );
  } catch (e) {
    return schedule.name || '';
  }
};

// earliest time of day at which the schedule executes an action
const firstSwitchingTime = (schedule: ScheduleStorageEntry, hass: HomeAssistant) => {
  try {
    const times = schedule.entries[0].slots.map((slot) => computeTimestamp(slot.start, hass));
    return times.length ? Math.min(...times) : Infinity;
  } catch (e) {
    return Infinity;
  }
};

const sortByState = (
  scheduleA: ScheduleStorageEntry,
  scheduleB: ScheduleStorageEntry,
  hass: HomeAssistant,
  expiredSchedulesLast: boolean
) => {
  const stateA = hass.states[scheduleA.entity_id]?.state;
  const stateB = hass.states[scheduleB.entity_id]?.state;

  const scheduleA_active = ['on', 'triggered'].includes(stateA);
  const scheduleB_active = ['on', 'triggered'].includes(stateB);

  if (scheduleA_active && !scheduleB_active) return -1;
  else if (!scheduleA_active && scheduleB_active) return 1;

  if (expiredSchedulesLast) {
    if (stateA != 'off' && stateB == 'off') return 1;
    else if (stateA == 'off' && stateB != 'off') return -1;
  }

  return 0;
};

export const sortSchedules = (schedules: ScheduleStorageEntry[], config: CardConfig, hass: HomeAssistant) => {
  const sortingOptions = resolveSortBy(config.sort_by);
  let result = [...schedules];

  if (sortingOptions.includes('relative-time')) {
    result.sort(sortByRelativeTime);
  }

  const byTitle = sortingOptions.includes('title') || sortingOptions.includes('title-desc');
  const byTimeOfDay = sortingOptions.includes('time-of-day');

  if (byTitle || byTimeOfDay) {
    const collator = new Intl.Collator(hass.locale?.language, { sensitivity: 'base', numeric: true });
    let items = result.map((schedule) => ({
      schedule,
      title: scheduleTitle(schedule, config, hass),
      time: byTimeOfDay ? firstSwitchingTime(schedule, hass) : 0,
    }));

    if (byTimeOfDay) {
      items.sort((a, b) => compareNumbers(a.time, b.time) || collator.compare(a.title, b.title));
    }
    if (byTitle) {
      const direction = sortingOptions.includes('title-desc') && !sortingOptions.includes('title') ? -1 : 1;
      items.sort((a, b) => direction * collator.compare(a.title, b.title));
    }
    result = items.map((e) => e.schedule);
  }

  if (sortingOptions.includes('state')) {
    result.sort((a, b) => sortByState(a, b, hass, sortingOptions.includes('relative-time')));
  }

  return result;
};
