import { Schedule, Timeslot } from '../../types';

export const removeTimeslot = (schedule: Schedule, entry: number, slotIdx: number): Schedule => {
  let slots = [...schedule.entries[entry].slots];
  const removed = slots[slotIdx];
  const previous = slotIdx > 0 ? slots[slotIdx - 1] : undefined;
  const next = slotIdx < slots.length - 1 ? slots[slotIdx + 1] : undefined;

  if (next && next.stop !== undefined) {
    slots = [...slots.slice(0, slotIdx), { ...next, start: removed.start }, ...slots.slice(slotIdx + 2)];
  } else if (!next && previous && previous.stop !== undefined) {
    slots = [...slots.slice(0, slotIdx - 1), <Timeslot>{ ...previous, stop: removed.stop ?? '00:00:00' }];
  } else {
    //neighbour is a checkpoint, keep the time range without actions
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
