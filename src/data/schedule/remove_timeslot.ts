import { Schedule, Timeslot } from '../../types';

export const removeTimeslot = (schedule: Schedule, entry: number, slotIdx: number): Schedule => {
  let slots = [...schedule.entries[entry].slots];

  if (slotIdx == slots.length - 1) {
    //the last timeslot has no successor, so the previous one takes over its time range
    const previous = slots[slotIdx - 1];
    slots = [
      ...slots.slice(0, slotIdx - 1),
      <Timeslot>{ ...previous, stop: previous.stop !== undefined ? slots[slotIdx].stop : undefined },
    ];
  } else {
    //the next timeslot takes over the time range of the removed one
    slots = [
      ...slots.slice(0, slotIdx),
      {
        ...slots[slotIdx + 1],
        start: slots[slotIdx].start,
        stop: slots[slotIdx + 1].stop!,
      },
      ...slots.slice(slotIdx + 2),
    ];
  }

  schedule = {
    ...schedule,
    entries: Object.assign(schedule.entries, {
      [entry]: { ...schedule.entries[entry], slots: slots },
    }),
  };
  return schedule;
};
