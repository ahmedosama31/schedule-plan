import { Course, Section, SectionType, ClassSession, DayOfWeek } from '../types';

// Mirrors the portal import in scripts/build_semester_catalog.py. Section ids and times must
// stay identical to it, or schedules students already saved stop resolving after an import.

const DAYS = new Set<string>(Object.values(DayOfWeek));
const TYPE_SLUGS: Record<SectionType, string> = {
    [SectionType.Lecture]: 'lec',
    [SectionType.Tutorial]: 'tut',
    [SectionType.Lab]: 'lab',
};

const clean = (value = '') => value.replace(/_/g, '').trim();
const pad = (value: number) => String(value).padStart(2, '0');

/** The portal omits AM/PM: 1:00 through 7:59 are afternoon times. */
const parseClock = (value: string): { hour: number; minute: number } | null => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(clean(value));
    if (!match) return null;
    let hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour >= 1 && hour <= 7) hour += 12;
    return hour <= 23 && minute <= 59 ? { hour, minute } : null;
};

const normalizeType = (value: string): SectionType => {
    const lowered = clean(value).toLowerCase();
    if (lowered.includes('lab')) return SectionType.Lab;
    if (lowered.includes('tutorial') || lowered.includes('section')) return SectionType.Tutorial;
    return SectionType.Lecture;
};

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

export const parseRawCourseData = (rawText: string): Course[] => {
    const courses = new Map<string, Course>();
    const sections = new Map<string, Section>();

    for (const line of rawText.split(/\r?\n/)) {
        // 0: id, 1: code, 2: name, 3: group, 4: type, 5: day, 6: from, 7: to, ..., 12: location
        const parts = line.split('\t').map(part => part.trim());
        if (parts.length < 8) continue;

        const code = clean(parts[1]);
        const day = clean(parts[5]);
        const start = parseClock(parts[6]);
        const end = parseClock(parts[7]);
        if (!code || !DAYS.has(day) || !start || !end) continue;
        if (end.hour * 60 + end.minute <= start.hour * 60 + start.minute) {
            if (end.hour >= 12) continue;
            end.hour += 12;
        }

        let course = courses.get(code);
        if (!course) {
            course = { code, name: parts[2], sections: [], isMTHS: code.startsWith('MTHS') };
            courses.set(code, course);
        }

        const group = clean(parts[3]) || '1';
        const type = normalizeType(parts[4]);
        const sectionKey = `${code}|${type}|${group}`;
        let section = sections.get(sectionKey);
        if (!section) {
            section = { id: `${code}-${TYPE_SLUGS[type]}-${group}`, legacyIds: [], courseCode: code, type, group, sessions: [] };
            sections.set(sectionKey, section);
            course.sections.push(section);
        }

        const session: ClassSession = {
            day: day as DayOfWeek,
            startHour: start.hour + start.minute / 60,
            endHour: end.hour + end.minute / 60,
            startString: `${pad(start.hour)}:${pad(start.minute)}`,
            endString: `${pad(end.hour)}:${pad(end.minute)}`,
            ...(parts[12] ? { location: parts[12] } : {}),
        };

        const unpadded = (time: string) => time.replace(/^0+/, '');
        const legacyId = `${code}-${type}-${group}-${day}-${unpadded(session.startString)}-${unpadded(session.endString)}`;
        if (!section.legacyIds!.includes(legacyId)) section.legacyIds!.push(legacyId);

        if (!section.sessions.some(existing =>
            existing.day === session.day &&
            existing.startString === session.startString &&
            existing.endString === session.endString &&
            existing.location === session.location
        )) {
            section.sessions.push(session);
        }
    }

    const result = Array.from(courses.values()).sort((a, b) => compare(a.code, b.code));
    for (const course of result) {
        course.sections.sort((a, b) => compare(a.type, b.type) || compare(a.group, b.group) || compare(a.id, b.id));
        for (const section of course.sections) {
            section.sessions.sort((a, b) => compare(a.day, b.day) || a.startHour - b.startHour || a.endHour - b.endHour);
        }
    }
    return result;
};
