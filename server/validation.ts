import { DayOfWeek, SectionType } from '../types';

export const MAX_STUDENT_ID_LENGTH = 64;
export const MAX_SCHEDULE_NAME_LENGTH = 100;
export const MAX_SCHEDULE_JSON_LENGTH = 50_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

export const countCourses = (scheduleJson: unknown): number => {
    if (typeof scheduleJson !== 'string') return 0;
    try {
        const parsed = JSON.parse(scheduleJson);
        return Array.isArray(parsed) ? parsed.length : 0;
    } catch {
        return 0;
    }
};

/** Returns why a schedule cannot be stored, or null when it is acceptable. Names must already be trimmed. */
export const validateSchedule = (studentId: string, scheduleName: string, scheduleJson: unknown): string | null => {
    if (!studentId) return 'Missing student_id';
    if (studentId.length > MAX_STUDENT_ID_LENGTH) return 'student_id is too long';
    if (scheduleName.length > MAX_SCHEDULE_NAME_LENGTH) return 'Schedule name is too long';
    if (typeof scheduleJson !== 'string') return 'Missing schedule_json';
    if (scheduleJson.length > MAX_SCHEDULE_JSON_LENGTH) return 'schedule_json is too large';

    let parsed: unknown;
    try {
        parsed = JSON.parse(scheduleJson);
    } catch {
        return 'Invalid schedule_json';
    }
    if (!Array.isArray(parsed) || !parsed.every(item => isRecord(item) && isText(item.courseCode))) {
        return 'schedule_json must be an array of course selections';
    }
    return null;
};

const DAYS = new Set<string>(Object.values(DayOfWeek));
const TYPES = new Set<string>(Object.values(SectionType));

const isSession = (value: unknown) =>
    isRecord(value) &&
    DAYS.has(value.day as string) &&
    typeof value.startHour === 'number' &&
    typeof value.endHour === 'number' &&
    value.startHour >= 0 &&
    value.endHour <= 24 &&
    value.endHour > value.startHour &&
    isText(value.startString) &&
    isText(value.endString);

const isSection = (value: unknown) =>
    isRecord(value) &&
    isText(value.id) &&
    isText(value.courseCode) &&
    isText(value.group) &&
    TYPES.has(value.type as string) &&
    Array.isArray(value.sessions) &&
    value.sessions.every(isSession);

/** Returns why a catalog would break the planner, or null when every course is well formed. */
export const validateCatalog = (courses: unknown): string | null => {
    if (!Array.isArray(courses) || courses.length === 0) return 'parsed_json must be a non-empty course array';
    for (const [index, course] of courses.entries()) {
        const valid = isRecord(course) &&
            isText(course.code) &&
            isText(course.name) &&
            typeof course.isMTHS === 'boolean' &&
            Array.isArray(course.sections) &&
            course.sections.every(isSection);
        if (!valid) {
            const label = isRecord(course) && isText(course.code) ? course.code : `#${index + 1}`;
            return `Course ${label} is malformed`;
        }
    }
    return null;
};
