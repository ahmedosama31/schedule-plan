const clock = hour => `${String(Math.floor(hour)).padStart(2, "0")}:${String(Math.round((hour % 1) * 60)).padStart(2, "0")}`;

export const section = (code, id, { type = "Lecture", group = "1", day = "Monday", start = 9, end = start + 1 } = {}) => ({
  id: `${code}-${id}`,
  legacyIds: [`legacy-${code}-${id}`],
  courseCode: code,
  type,
  group,
  sessions: [{ day, startHour: start, endHour: end, startString: clock(start), endString: clock(end) }],
});

export const course = (code, sections, isMTHS = false) => ({
  code,
  name: `${code} name`,
  isMTHS,
  sections: sections.map(([id, options]) => section(code, id, options)),
});
