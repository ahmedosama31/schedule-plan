import { Course, CourseSelection } from '../types';
import { parseSchedule } from './scheduleSerialization';

/** Encodes selections for the `share` query parameter. */
export const encodeShare = (selections: CourseSelection[]): string =>
    encodeURIComponent(btoa(JSON.stringify(selections.map(s => ({
        c: s.course.code,
        l: s.selectedLectureId,
        t: s.selectedTutorialId,
        b: s.selectedLabId,
        m: s.selectedMthsGroup,
    })))));

/** Decodes a value read with URLSearchParams. Returns null when the link is not a shared schedule. */
export const decodeShare = (value: string, courses: Course[]): CourseSelection[] | null => {
    try {
        // Links copied from older versions left "+" unescaped, which reads back as a space.
        const items = JSON.parse(atob(value.replace(/ /g, '+')));
        if (!Array.isArray(items)) return null;
        return parseSchedule(JSON.stringify(items.map(item => ({
            courseCode: item?.c,
            selectedLectureId: item?.l,
            selectedTutorialId: item?.t,
            selectedLabId: item?.b,
            selectedMthsGroup: item?.m,
        }))), courses);
    } catch {
        return null;
    }
};
