import { Schedule, Timeslot } from '../../types';
import { addTimeOffset } from '../time/add_time_offset';
import { parseTimeString } from '../time/parse_time_string';
import { timeToString } from '../time/time_to_string';

export const removeTimeslot = (schedule: Schedule, entry: number, slotIdx: number): Schedule => {
  let slots = [...schedule.entries[entry].slots];
  const removed = slots[slotIdx];
  const previous = slotIdx > 0 ? slots[slotIdx - 1] : undefined;
  const next = slotIdx < slots.length - 1 ? slots[slotIdx + 1] : undefined;

  if (next && next.stop !== undefined) {
    //the next timeslot takes over the time range of the removed one
    slots = [
      ...slots.slice(0, slotIdx),
      { ...next, start: removed.start, stop: next.stop },
      ...slots.slice(slotIdx + 2),
    ];
  } else if (!next && previous && previous.stop !== undefined) {
    //the last timeslot has no successor, so the previous one takes over its time range (up to the end of the day)
    slots = [...slots.slice(0, slotIdx - 1), <Timeslot>{ ...previous, stop: removed.stop ?? '00:00:00' }];
  } else if (!removed.actions.length && previous) {
    //the next timeslot is a checkpoint which must keep its time, so the previous one takes over the empty range
    const stop = removed.stop ?? next?.start ?? '00:00:00';
    slots = [...slots.slice(0, slotIdx - 1), <Timeslot>{ ...previous, stop: stop }, ...slots.slice(slotIdx + 1)];
  } else if (!removed.actions.length && next) {
    //there is no previous timeslot, so the checkpoint following the empty range moves to its start
    const after = slots[slotIdx + 2];
    const merge = after !== undefined && after.stop !== undefined && !after.actions.length;
    const gapStart = timeToString(addTimeOffset(parseTimeString(removed.start), { minutes: 1 }));
    slots = [
      { ...next, start: removed.start },
      merge ? { ...after, start: gapStart } : { ...removed, start: gapStart, stop: after?.start ?? '00:00:00' },
      ...slots.slice(merge ? 3 : 2),
    ];
  } else {
    //the neighbouring timeslot is a checkpoint and cannot take over a time range: keep the range without actions
    slots = Object.assign(slots, { [slotIdx]: <Timeslot>{ ...removed, actions: [] } });
  }

  schedule = {
    ...schedule,
    entries: Object.assign(schedule.entries, {
      [entry]: { ...schedule.entries[entry], slots: slots },
    }),
  };
  return schedule;
};
