/**
 * Schedule Optimizer
 * 
 * Finds optimal section combinations that minimize attendance days
 * and prefer shorter gaps between classes.
 */

import { Course, CourseSelection, Section, SectionType, DayOfWeek, ClassSession } from './types';
import { SchedulePreferences, DEFAULT_PREFERENCES } from './preferences';
import { WEEK_DAYS } from './lib/scheduleDisplay';

/**
 * Represents a possible section choice for a single course.
 * Contains all selected sections (lecture, tutorial, lab, or MTHS group).
 */
export interface CourseChoice {
    course: Course;
    sections: Section[];
    lectureId?: string;
    tutorialId?: string;
    labId?: string;
    mthsGroup?: string;
}

/**
 * Represents a complete schedule (all courses with their section choices).
 */
export interface ScheduleOption {
    choices: CourseChoice[];
    daysUsed: DayOfWeek[];
    dayCount: number;
    gapScore: number;       // Lower is better (less gap time)
    hasConflicts: boolean;
    conflicts: ConflictInfo[];
    healthScore: number; // 0-100 score indicating schedule quality
    flags: string[]; // Descriptive tags for why this schedule is good/bad
}

export interface ConflictInfo {
    course1: string;
    course2: string;
    section1Type: string;
    section2Type: string;
    day: DayOfWeek;
    time: string;
}

// University timetable blocks leave ten minutes for changing rooms. That
// passing time is not an idle gap; only free time beyond it should be scored.
const PASSING_TIME_MINUTES = 10;
const LONG_DAY_HOURS = 9;

function calculateIdleGapHours(previousEnd: number, nextStart: number): number {
    const minutesBetween = Math.round((nextStart - previousEnd) * 60);
    return Math.max(0, minutesBetween - PASSING_TIME_MINUTES) / 60;
}

export interface ScheduleSearchLimits {
    /** Cap on search steps (partial and complete schedules visited). */
    maxCombinationsChecked?: number;
    /** How many of the best schedules to keep. */
    maxValidSchedules?: number;
    maxTimeMs?: number;
    /** Also keep the best schedule for every distinct key, even outside the top results. */
    representativeKey?: (choices: CourseChoice[]) => string;
}

export interface ScheduleSearchResult {
    options: ScheduleOption[];
    /** Best schedule per distinct `representativeKey`; empty when no key was supplied. */
    representatives: ScheduleOption[];
    checkedCount: number;
    limited: boolean;
    limitReason?: 'combinations' | 'valid-schedules' | 'time';
}

/**
 * Gets all possible section combinations for a single course.
 * For non-MTHS courses: all combos of (lecture × tutorial × lab)
 * For MTHS courses: all group options
 */
function getAllChoicesForCourse(course: Course): CourseChoice[] {
    const choices: CourseChoice[] = [];

    if (course.isMTHS) {
        // MTHS courses: each group is a choice
        const groups = Array.from(new Set(course.sections.map(s => s.group))).sort();
        for (const group of groups) {
            const sections = course.sections.filter(s => s.group === group);
            choices.push({
                course,
                sections,
                mthsGroup: group
            });
        }
    } else {
        // Regular courses: generate cartesian product of section types
        const lectures = course.sections.filter(s => s.type === SectionType.Lecture);
        const tutorials = course.sections.filter(s => s.type === SectionType.Tutorial);
        const labs = course.sections.filter(s => s.type === SectionType.Lab);

        // If no lectures, add empty placeholder
        const lecOptions = lectures.length > 0 ? lectures : [null];
        const tutOptions = tutorials.length > 0 ? tutorials : [null];
        const labOptions = labs.length > 0 ? labs : [null];

        for (const lec of lecOptions) {
            for (const tut of tutOptions) {
                for (const lab of labOptions) {
                    const sections: Section[] = [];
                    if (lec) sections.push(lec);
                    if (tut) sections.push(tut);
                    if (lab) sections.push(lab);

                    // Skip if no sections at all
                    if (sections.length === 0) continue;

                    choices.push({
                        course,
                        sections,
                        lectureId: lec?.id,
                        tutorialId: tut?.id,
                        labId: lab?.id
                    });
                }
            }
        }
    }

    return choices;
}

/**
 * Checks if two sessions overlap in time.
 */
function sessionsOverlap(s1: ClassSession, s2: ClassSession): boolean {
    if (s1.day !== s2.day) return false;
    return s1.startHour < s2.endHour && s2.startHour < s1.endHour;
}

/**
 * Finds all conflicts within a set of course choices.
 */
// Export for external use
export function findConflicts(choices: CourseChoice[]): ConflictInfo[] {
    const conflicts: ConflictInfo[] = [];
    const allSessions: Array<{ course: string; section: Section; session: ClassSession }> = [];

    // Flatten all sessions
    for (const choice of choices) {
        for (const section of choice.sections) {
            for (const session of section.sessions) {
                allSessions.push({
                    course: choice.course.code,
                    section,
                    session
                });
            }
        }
    }

    // Check all pairs
    for (let i = 0; i < allSessions.length; i++) {
        for (let j = i + 1; j < allSessions.length; j++) {
            const a = allSessions[i];
            const b = allSessions[j];

            if (sessionsOverlap(a.session, b.session)) {
                conflicts.push({
                    course1: a.course,
                    course2: b.course,
                    section1Type: a.section.type,
                    section2Type: b.section.type,
                    day: a.session.day,
                    time: `${a.session.startString}-${a.session.endString}`
                });
            }
        }
    }

    return conflicts;
}

/** True when any session of one choice overlaps any session of the other. */
function choicesClash(a: CourseChoice, b: CourseChoice): boolean {
    return a.sections.some(first => b.sections.some(second =>
        first.sessions.some(s1 => second.sessions.some(s2 => sessionsOverlap(s1, s2)))));
}

/**
 * Gets all unique days used by a set of course choices.
 */
function getDaysUsed(choices: CourseChoice[]): DayOfWeek[] {
    const days = new Set<DayOfWeek>();
    for (const choice of choices) {
        for (const section of choice.sections) {
            for (const session of section.sessions) {
                days.add(session.day);
            }
        }
    }
    return WEEK_DAYS.filter(d => days.has(d));
}

/**
 * Calculates the total gap time between classes on the same day.
 * Lower score = less idle time = better.
 */
function calculateGapScore(choices: CourseChoice[]): number {
    // Group sessions by day
    const sessionsByDay = new Map<DayOfWeek, { start: number; end: number }[]>();

    for (const choice of choices) {
        for (const section of choice.sections) {
            for (const session of section.sessions) {
                if (!sessionsByDay.has(session.day)) {
                    sessionsByDay.set(session.day, []);
                }
                sessionsByDay.get(session.day)!.push({
                    start: session.startHour,
                    end: session.endHour
                });
            }
        }
    }

    let totalGap = 0;

    for (const [, sessions] of sessionsByDay) {
        if (sessions.length <= 1) continue;

        // Sort by start time
        sessions.sort((a, b) => a.start - b.start);

        // Calculate gaps between consecutive sessions
        for (let i = 1; i < sessions.length; i++) {
            const idleGap = calculateIdleGapHours(sessions[i - 1].end, sessions[i].start);
            if (idleGap > 0) {
                totalGap += idleGap;
            }
        }
    }

    return totalGap;
}

/**
 * Checks the constraints that can never be repaired by adding more courses.
 * Returns true if a (possibly partial) schedule should be EXCLUDED.
 */
function violatesHardConstraints(choices: CourseChoice[], prefs: SchedulePreferences): boolean {
    const dailyBounds = new Map<DayOfWeek, { start: number; end: number }>();

    for (const choice of choices) {
        for (const section of choice.sections) {
            for (const session of section.sessions) {
                // Check "no classes before" constraint
                if (prefs.noClassesBefore !== undefined && session.startHour < prefs.noClassesBefore) {
                    return true;
                }
                // Check "no classes after" constraint
                if (prefs.noClassesAfter !== undefined && session.endHour > prefs.noClassesAfter) {
                    return true;
                }
                // Check "avoid days" constraint
                if (prefs.avoidDays && prefs.avoidDays.includes(session.day)) {
                    return true;
                }

                if (prefs.noLongDays) {
                    const bounds = dailyBounds.get(session.day);
                    dailyBounds.set(session.day, {
                        start: Math.min(bounds?.start ?? session.startHour, session.startHour),
                        end: Math.max(bounds?.end ?? session.endHour, session.endHour)
                    });
                }
            }
        }
    }

    // A long day is measured from the first class start to the last class end.
    if (prefs.noLongDays) {
        for (const { start, end } of dailyBounds.values()) {
            if (end - start > LONG_DAY_HOURS) {
                return true;
            }
        }
    }

    return false;
}

/** Only meaningful for a complete schedule: a later course can add a second class to a day. */
function hasSingleSessionDay(choices: CourseChoice[]): boolean {
    // Count lectures and tutorials per day, not labs
    const sessionsPerDay = new Map<DayOfWeek, number>();

    for (const choice of choices) {
        for (const section of choice.sections) {
            if (section.type === SectionType.Lecture || section.type === SectionType.Tutorial) {
                for (const session of section.sessions) {
                    sessionsPerDay.set(session.day, (sessionsPerDay.get(session.day) || 0) + 1);
                }
            }
        }
    }

    return Array.from(sessionsPerDay.values()).includes(1);
}

export function scheduleOptionSignature(option: ScheduleOption): string {
    return option.choices
        .map(choice => [
            choice.course.code,
            choice.lectureId || '',
            choice.tutorialId || '',
            choice.labId || '',
            choice.mthsGroup || '',
        ].join(':'))
        .join('|');
}

/** Ranks by days, then idle gaps (unless the student opted out), then health. */
export function createScheduleComparator(preferences: Pick<SchedulePreferences, 'preferConsecutive'> = DEFAULT_PREFERENCES) {
    const useGaps = preferences.preferConsecutive !== false;

    return (a: ScheduleOption, b: ScheduleOption): number => {
        if (a.dayCount !== b.dayCount) return a.dayCount - b.dayCount;
        if (useGaps && a.gapScore !== b.gapScore) return a.gapScore - b.gapScore;
        if (a.healthScore !== b.healthScore) return b.healthScore - a.healthScore;

        const aSignature = scheduleOptionSignature(a);
        const bSignature = scheduleOptionSignature(b);
        return aSignature < bSignature ? -1 : aSignature > bSignature ? 1 : 0;
    };
}

/** The choices open to one course, narrowed to the student's locked sections where they still exist. */
function getAllowedChoices(course: Course, locked?: CourseSelection): CourseChoice[] {
    const allChoices = getAllChoicesForCourse(course);
    if (!locked) return allChoices;

    const matching = allChoices.filter(choice => course.isMTHS
        ? !(locked.lockedMthsGroup && locked.selectedMthsGroup) || choice.mthsGroup === locked.selectedMthsGroup
        : (!(locked.lockedLecture && locked.selectedLectureId) || choice.lectureId === locked.selectedLectureId) &&
            (!(locked.lockedTutorial && locked.selectedTutorialId) || choice.tutorialId === locked.selectedTutorialId) &&
            (!(locked.lockedLab && locked.selectedLabId) || choice.labId === locked.selectedLabId));

    // A lock pointing at a section that has since been removed is ignored.
    return matching.length > 0 ? matching : allChoices;
}

/** Enumerates and ranks valid schedules while reporting whether a search cap was reached. */
export function enumerateScheduleOptions(
    courses: Course[],
    preferences: SchedulePreferences = DEFAULT_PREFERENCES,
    lockedSelections?: CourseSelection[],
    limits: ScheduleSearchLimits = {}
): ScheduleSearchResult {
    const empty: ScheduleSearchResult = { options: [], representatives: [], checkedCount: 0, limited: false };
    if (courses.length === 0) return empty;

    // Drop choices that are invalid on their own before combining anything.
    const choicesPerCourse = courses.map(course =>
        getAllowedChoices(course, lockedSelections?.find(s => s.course.code === course.code))
            .filter(choice => !violatesHardConstraints([choice], preferences) && findConflicts([choice]).length === 0)
    );

    if (choicesPerCourse.some(choices => choices.length === 0)) return empty;

    // Limits
    const MAX_COMBINATIONS_CHECKED = limits.maxCombinationsChecked ?? 2000000;
    const MAX_VALID_SCHEDULES = limits.maxValidSchedules ?? 5000;
    const MAX_TIME_MS = limits.maxTimeMs ?? 2000;
    const startTime = performance.now();
    const compare = createScheduleComparator(preferences);

    let checkedCount = 0;
    let limitReason: ScheduleSearchResult['limitReason'];
    let stopped = false;
    let truncated = false;
    let kept: ScheduleOption[] = [];
    const representatives = new Map<string, ScheduleOption>();
    const chosen: CourseChoice[] = [];

    const keepBest = () => {
        kept.sort(compare);
        if (kept.length > MAX_VALID_SCHEDULES) {
            truncated = true;
            kept = kept.slice(0, MAX_VALID_SCHEDULES);
        }
    };

    const record = () => {
        if (preferences.excludeSingleSessionDays && hasSingleSessionDay(chosen)) return;

        const choices = [...chosen];
        const daysUsed = getDaysUsed(choices);
        const gapScore = calculateGapScore(choices);
        const { score: healthScore, flags } = calculateHealthAndFlags(choices, daysUsed);
        const option: ScheduleOption = {
            choices,
            daysUsed,
            dayCount: daysUsed.length,
            gapScore,
            healthScore,
            hasConflicts: false,
            conflicts: [],
            flags
        };

        if (limits.representativeKey) {
            const key = limits.representativeKey(choices);
            const best = representatives.get(key);
            if (!best || compare(option, best) < 0) representatives.set(key, option);
        }

        kept.push(option);
        // Trim in batches so the whole space can be searched with bounded memory.
        if (kept.length >= MAX_VALID_SCHEDULES * 2) keepBest();
    };

    // Depth-first search that abandons a branch at its first clash or broken constraint.
    const search = (index: number) => {
        if (index === choicesPerCourse.length) {
            record();
            return;
        }

        for (const choice of choicesPerCourse[index]) {
            if (stopped) return;
            checkedCount++;
            if (checkedCount > MAX_COMBINATIONS_CHECKED) {
                limitReason = 'combinations';
                stopped = true;
                return;
            }
            // Time check every 1000 items to avoid perf hit
            if (checkedCount % 1000 === 0 && performance.now() - startTime > MAX_TIME_MS) {
                limitReason = 'time';
                stopped = true;
                return;
            }

            if (chosen.some(other => choicesClash(other, choice))) continue;
            chosen.push(choice);
            if (!(preferences.noLongDays && violatesHardConstraints(chosen, preferences))) search(index + 1);
            chosen.pop();
        }
    };

    search(0);
    keepBest();
    if (truncated && !limitReason) limitReason = 'valid-schedules';

    return {
        options: kept,
        representatives: Array.from(representatives.values()).sort(compare),
        checkedCount,
        limited: limitReason !== undefined,
        limitReason
    };
}

export function optimizeSchedule(
    courses: Course[],
    topN: number = 10,
    preferences: SchedulePreferences = DEFAULT_PREFERENCES,
    lockedSelections?: CourseSelection[]
): ScheduleOption[] {
    return enumerateScheduleOptions(courses, preferences, lockedSelections).options.slice(0, topN);
}

/**
 * Calculates a 'Health Score' (0-100) and generates descriptive flags.
 */
function calculateHealthAndFlags(choices: CourseChoice[], daysUsed: DayOfWeek[]): { score: number, flags: string[] } {
    let score = 100;
    const flags: string[] = [];

    const sessionsByDay = new Map<DayOfWeek, { start: number; end: number }[]>();

    // 1. Populate daily sessions
    for (const choice of choices) {
        for (const section of choice.sections) {
            for (const session of section.sessions) {
                if (!sessionsByDay.has(session.day)) sessionsByDay.set(session.day, []);
                sessionsByDay.get(session.day)!.push({
                    start: session.startHour,
                    end: session.endHour
                });
            }
        }
    }

    // 2. Analyze each day
    let totalDayDuration = 0;
    const dayDurations: number[] = [];
    let startsBeforeNine = false;
    let hasLateEnd = false;
    let hasLongDay = false;
    let hasGruelingBlock = false;

    for (const sessions of sessionsByDay.values()) {
        if (sessions.length === 0) continue;
        sessions.sort((a, b) => a.start - b.start);

        const firstStart = sessions[0].start;
        const lastEnd = sessions[sessions.length - 1].end;
        const duration = lastEnd - firstStart;

        totalDayDuration += duration;
        dayDurations.push(duration);

        // -- Penalties --

        if (firstStart < 9) startsBeforeNine = true;

        // Early Start Penalty (before 9:00 AM)
        if (firstStart < 9 && lastEnd > 13) {
            score -= 5;
        }

        // Late End Penalty (after 5:00 PM / 17:00)
        if (lastEnd > 17) {
            score -= 5;
            hasLateEnd = true;
        }

        // Long Day Penalty
        if (duration > LONG_DAY_HOURS) {
            score -= 15;
            hasLongDay = true;
        }

        // Continuous blocks check
        let maxContinuousBlock = 0;
        let currentBlock = 0;

        for (let i = 0; i < sessions.length; i++) {
            const current = sessions[i];
            const duration = current.end - current.start;

            if (i > 0) {
                const prev = sessions[i - 1];
                const idleGap = calculateIdleGapHours(prev.end, current.start);

                if (idleGap > 0) {
                    currentBlock = 0;
                    if (idleGap > 3) {
                        score -= 8;
                    }
                }
            }
            currentBlock += duration;
            maxContinuousBlock = Math.max(maxContinuousBlock, currentBlock);
        }

        if (maxContinuousBlock > 4) {
            score -= 15;
            hasGruelingBlock = true;
        }
    }

    // 3. Balance Bonus
    let isBalanced = false;
    if (dayDurations.length > 1) {
        const mean = totalDayDuration / dayDurations.length;
        const variance = dayDurations.reduce((acc, val) => acc + Math.pow(val - mean, 2), 0) / dayDurations.length;
        const stdDev = Math.sqrt(variance);

        if (stdDev < 1.2) {
            score += 5;
            isBalanced = true;
        }
        if (stdDev > 3) score -= 5;
    }

    // 4. Free Day Bonus
    if (daysUsed.length <= 3) {
        score += 20;
    } else if (daysUsed.length <= 4) {
        score += 10;
    }

    // 5. Total Gap Penalty
    let totalGapHours = 0;
    for (const sessions of sessionsByDay.values()) {
        if (sessions.length <= 1) continue;
        sessions.sort((a, b) => a.start - b.start);
        for (let i = 1; i < sessions.length; i++) {
            const idleGap = calculateIdleGapHours(sessions[i - 1].end, sessions[i].start);
            if (idleGap > 0) totalGapHours += idleGap;
        }
    }
    score -= Math.round(totalGapHours * 2);

    // --- Generate Flags ---
    // Only positive flags for "Why is this better?"

    // Primary: Day Count (Most important)
    if (daysUsed.length <= 4) {
        flags.push(`${daysUsed.length} ${daysUsed.length === 1 ? 'Day' : 'Days'} Only`);
    }

    // Secondary: Time conveniences
    if (!startsBeforeNine) flags.push("Late Mornings"); // Nothing before 9am
    if (!hasLateEnd) flags.push("Early Finish"); // Ends by 5pm

    // Tertiary: Schedule density/feel
    if (totalGapHours < 1.0) flags.push("Compact"); // Little to no gaps
    if (isBalanced) flags.push("Balanced"); // Even spread of work
    if (!hasLongDay && !hasGruelingBlock) flags.push("Relaxed Pace"); // No 10h+ days or 4h+ continuous blocks

    return {
        score: Math.max(0, Math.min(100, Math.round(score))),
        flags
    };
}

/**
 * Converts a ScheduleOption to an array of CourseSelection objects
 * that can be used directly with the existing app state.
 */
export function optionToSelections(option: ScheduleOption): CourseSelection[] {
    return option.choices.map(choice => {
        const selection: CourseSelection = {
            course: choice.course,
        };

        if (choice.mthsGroup) {
            selection.selectedMthsGroup = choice.mthsGroup;
        } else {
            if (choice.lectureId) selection.selectedLectureId = choice.lectureId;
            if (choice.tutorialId) selection.selectedTutorialId = choice.tutorialId;
            if (choice.labId) selection.selectedLabId = choice.labId;
        }

        return selection;
    });
}

/**
 * Helper to convert selections to choices for conflict checking.
 */
export function selectionsToChoices(selections: CourseSelection[]): CourseChoice[] {
    return selections.map(sel => {
        const sections: Section[] = [];
        const c = sel.course;

        if (c.isMTHS) {
            const mthsSections = c.sections.filter(s => s.group === sel.selectedMthsGroup);
            sections.push(...mthsSections);
            return { course: c, sections, mthsGroup: sel.selectedMthsGroup };
        } else {
            if (sel.selectedLectureId) {
                const s = c.sections.find(s => s.id === sel.selectedLectureId);
                if (s) sections.push(s);
            }
            if (sel.selectedTutorialId) {
                const s = c.sections.find(s => s.id === sel.selectedTutorialId);
                if (s) sections.push(s);
            }
            if (sel.selectedLabId) {
                const s = c.sections.find(s => s.id === sel.selectedLabId);
                if (s) sections.push(s);
            }
            return {
                course: c,
                sections,
                lectureId: sel.selectedLectureId,
                tutorialId: sel.selectedTutorialId,
                labId: sel.selectedLabId
            };
        }
    });
}
