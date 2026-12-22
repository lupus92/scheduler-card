import { Schedule, Timeslot } from '../../types';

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
