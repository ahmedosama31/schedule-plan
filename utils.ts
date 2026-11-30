
import { CourseSelection, Section, ClassSession, Course, SectionType } from './types';

// Helper to check if two sessions overlap
const sessionsOverlap = (s1: ClassSession, s2: ClassSession): boolean => {
  if (s1.day !== s2.day) return false;
  // Overlap logic: Start1 < End2 AND Start2 < End1
  return s1.startHour < s2.endHour && s2.startHour < s1.endHour;
};

// Check if a potential section conflicts with any currently selected section
export const getConflict = (
  newSection: Section,
  currentSelections: CourseSelection[]
): string | null => {
  for (const selection of currentSelections) {
    const sectionsToCheck: Section[] = [];
    const course = selection.course;
    const isSameCourse = course.code === newSection.courseCode;

    // A new MTHS group replaces the old group as a unit. Regular-course options
    // replace only their own type, so they must still be checked against the
    // selected lecture/tutorial/lab of the other types in the same course.
    if (isSameCourse && course.isMTHS) continue;

    if (course.isMTHS && selection.selectedMthsGroup) {
      // Add both Lec and Tut for this group
      const groupSections = course.sections.filter(s => s.group === selection.selectedMthsGroup);
      sectionsToCheck.push(...groupSections);
    } else {
      if (selection.selectedLectureId) {
        const s = course.sections.find(sec => sec.id === selection.selectedLectureId);
        if (s && (!isSameCourse || s.type !== newSection.type)) sectionsToCheck.push(s);
      }
      if (selection.selectedTutorialId) {
        const s = course.sections.find(sec => sec.id === selection.selectedTutorialId);
        if (s && (!isSameCourse || s.type !== newSection.type)) sectionsToCheck.push(s);
      }
      if (selection.selectedLabId) {
        const s = course.sections.find(sec => sec.id === selection.selectedLabId);
        if (s && (!isSameCourse || s.type !== newSection.type)) sectionsToCheck.push(s);
      }
    }

    for (const existingSection of sectionsToCheck) {
      for (const existingSession of existingSection.sessions) {
        for (const newSession of newSection.sessions) {
          if (sessionsOverlap(existingSession, newSession)) {
            return `Conflict with ${course.code} (${existingSection.type} Grp ${existingSection.group})`;
          }
        }
      }
    }
  }
  return null;
};

export interface ConflictSuggestion {
  label: string;
  courseCode: string;
  action: {
    type: 'mths_group' | 'section';
    newGroup?: string;
    sectionType?: SectionType;
    newSectionId?: string;
  };
}

const MAX_SUGGESTIONS = 2;

const describeTime = (section?: Section) => section?.sessions[0]
  ? `${section.sessions[0].day} ${section.sessions[0].startString}`
  : 'another time';

// Moves one side of a conflict somewhere that is free of clashes.
const findMoves = (
  courseCode: string,
  sectionTypeName: string,
  selections: CourseSelection[],
  allCourses: Course[]
): ConflictSuggestion[] => {
  const selection = selections.find(s => s.course.code === courseCode);
  const course = allCourses.find(c => c.code === courseCode);
  if (!selection || !course) return [];

  if (course.isMTHS) {
    if (selection.lockedMthsGroup) return [];
    // A new group replaces the whole course, so compare it against the other courses only.
    const others = selections.filter(s => s.course.code !== courseCode);
    return Array.from(new Set<string>(course.sections.map(s => s.group)))
      .filter(group => group !== selection.selectedMthsGroup)
      .map(group => ({ group, sections: course.sections.filter(s => s.group === group) }))
      .filter(({ sections }) => sections.every(section => !getConflict(section, others)))
      .map(({ group, sections }) => ({
        label: `Switch ${courseCode} to Group ${group} (${describeTime(sections[0])})`,
        courseCode,
        action: { type: 'mths_group' as const, newGroup: group }
      }));
  }

  const type = Object.values(SectionType).find(value => value === sectionTypeName);
  if (!type) return [];

  const [selectedId, locked] = {
    [SectionType.Lecture]: [selection.selectedLectureId, selection.lockedLecture],
    [SectionType.Tutorial]: [selection.selectedTutorialId, selection.lockedTutorial],
    [SectionType.Lab]: [selection.selectedLabId, selection.lockedLab],
  }[type] as [string | undefined, boolean | undefined];
  if (locked) return [];

  // getConflict ignores the same course's section of this type, but still checks its other types.
  return course.sections
    .filter(section => section.type === type && section.id !== selectedId && !getConflict(section, selections))
    .map(section => ({
      label: `Switch ${courseCode} ${type} to ${section.group} (${describeTime(section)})`,
      courseCode,
      action: { type: 'section' as const, sectionType: type, newSectionId: section.id }
    }));
};

// Helper to suggest alternatives for conflicts
export const getConflictAlternatives = (
  conflict: {
    course1: string;
    course2: string;
    section1Type: string;
    section2Type: string;
    day: string;
    time: string;
  },
  selections: CourseSelection[],
  allCourses: Course[]
): ConflictSuggestion[] => {
  const first = findMoves(conflict.course1, conflict.section1Type, selections, allCourses);
  const suggestions = first.length >= MAX_SUGGESTIONS
    ? first
    : [...first, ...findMoves(conflict.course2, conflict.section2Type, selections, allCourses)];

  return suggestions
    .filter((item, index) => suggestions.findIndex(other => other.label === item.label) === index)
    .slice(0, MAX_SUGGESTIONS);
};
