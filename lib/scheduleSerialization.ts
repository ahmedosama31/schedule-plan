import { Course, CourseSelection } from '../types';

/** Maps a saved section id (current or legacy) to the id used by this catalog. */
export const resolveSectionId = (course: Course, sectionId?: string): string | undefined => {
    if (!sectionId) return undefined;
    const section = course.sections.find(s => s.id === sectionId || s.legacyIds?.includes(sectionId));
    return section?.id || sectionId;
};

export const serializeSchedule = (
    selections: CourseSelection[],
    { includeLocks = true }: { includeLocks?: boolean } = {}
): string => JSON.stringify(selections.map(selection => ({
    courseCode: selection.course.code,
    selectedLectureId: selection.selectedLectureId,
    selectedTutorialId: selection.selectedTutorialId,
    selectedLabId: selection.selectedLabId,
    selectedMthsGroup: selection.selectedMthsGroup,
    ...(includeLocks ? {
        lockedLecture: selection.lockedLecture,
        lockedTutorial: selection.lockedTutorial,
        lockedLab: selection.lockedLab,
        lockedMthsGroup: selection.lockedMthsGroup,
    } : {}),
})));

const text = (value: unknown) => typeof value === 'string' && value ? value : undefined;

/** Rebuilds selections from stored JSON. Corrupt rows and courses missing from the catalog are skipped. */
export const parseSchedule = (json: string, courses: Course[]): CourseSelection[] => {
    let parsed: unknown;
    try {
        parsed = JSON.parse(json);
    } catch {
        return [];
    }
    if (!Array.isArray(parsed)) return [];

    return parsed.flatMap((item: Record<string, unknown> | null) => {
        const course = courses.find(candidate => candidate.code === item?.courseCode);
        if (!item || !course) return [];
        return [{
            course,
            selectedLectureId: resolveSectionId(course, text(item.selectedLectureId)),
            selectedTutorialId: resolveSectionId(course, text(item.selectedTutorialId)),
            selectedLabId: resolveSectionId(course, text(item.selectedLabId)),
            selectedMthsGroup: text(item.selectedMthsGroup),
            lockedLecture: Boolean(item.lockedLecture),
            lockedTutorial: Boolean(item.lockedTutorial),
            lockedLab: Boolean(item.lockedLab),
            lockedMthsGroup: Boolean(item.lockedMthsGroup),
        }];
    });
};

/** Applies new section choices while keeping the lock flags the student had set. */
export const preserveLocks = (next: CourseSelection[], current: CourseSelection[]): CourseSelection[] =>
    next.map(selection => {
        const previous = current.find(item => item.course.code === selection.course.code);
        return previous ? {
            ...selection,
            lockedLecture: previous.lockedLecture,
            lockedTutorial: previous.lockedTutorial,
            lockedLab: previous.lockedLab,
            lockedMthsGroup: previous.lockedMthsGroup,
        } : selection;
    });
