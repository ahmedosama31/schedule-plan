import React, { useState, useMemo, useRef, useEffect } from 'react';
import { DndContext, DragEndEvent, DragStartEvent, useSensor, useSensors, MouseSensor, TouchSensor } from '@dnd-kit/core';
import { Course, CourseSelection, SectionType, CandidateItem } from '../types';
import CourseCard from '../components/CourseCard';
import ScheduleGrid from '../components/ScheduleGrid';
import OptimizerModal from '../components/OptimizerModal';
import PreferencesPanel from '../components/PreferencesPanel';
import ThemeToggle from '../components/ThemeToggle';
import { optimizeSchedule, ScheduleOption, findConflicts, selectionsToChoices } from '../optimizer';
import { SchedulePreferences, DEFAULT_PREFERENCES } from '../preferences';
import { Search, Calendar, PlusCircle, Save, Zap, Loader, LogOut, FileWarning, Share, BookOpen, Grid3x3, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { fetchCourses, loadSchedule, saveQueue } from '../lib/api';
import { parseSchedule, preserveLocks, serializeSchedule } from '../lib/scheduleSerialization';
import { decodeShare } from '../lib/share';
import WelcomeModal from '../components/WelcomeModal';
import { getConflictAlternatives, ConflictSuggestion } from '../utils';
import ShareModal from '../components/ShareModal';
import SaveModal from '../components/SaveModal';
import { DEFAULT_SCHEDULE_NAME, TERM_LABEL } from '../constants';

type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'failed';

const STUDENT_ID_KEY = 'student_id';
const lastScheduleKey = (studentId: string) => `schedule_name:${studentId}`;

const formatLastSaved = (timestamp: number) => new Date(timestamp * 1000).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit'
});

const SchedulerPage: React.FC = () => {
    const [courses, setCourses] = useState<Course[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [studentId, setStudentId] = useState<string | null>(null);
    const [scheduleName, setScheduleName] = useState<string | null>(null);
    const [showWelcome, setShowWelcome] = useState(false);
    const [selections, setSelections] = useState<CourseSelection[]>([]);
    const [searchTerm, setSearchTerm] = useState('');
    const [mobileTab, setMobileTab] = useState<'courses' | 'schedule'>('courses'); // Mobile-only tab state
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const [isOptimizerOpen, setIsOptimizerOpen] = useState(false);
    const [optimizerResults, setOptimizerResults] = useState<ScheduleOption[]>([]);
    const [preferences, setPreferences] = useState<SchedulePreferences>(DEFAULT_PREFERENCES);
    const [isPreferencesExpanded, setIsPreferencesExpanded] = useState(false);
    const [candidateSections, setCandidateSections] = useState<CandidateItem[]>([]);
    const [isShareModalOpen, setIsShareModalOpen] = useState(false);
    const [isSaveModalOpen, setIsSaveModalOpen] = useState(false);
    // A schedule opened from a share link is never autosaved over the student's own work.
    const [isSharedPreview, setIsSharedPreview] = useState(false);
    const [editCount, setEditCount] = useState(0); // Bumped by every user edit; drives autosave
    const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
    const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
    const [saveError, setSaveError] = useState<string | null>(null);

    const markDirty = () => setEditCount(count => count + 1);

    const activeSchedule = useRef({ studentId, name: scheduleName || DEFAULT_SCHEDULE_NAME });
    activeSchedule.current = { studentId, name: scheduleName || DEFAULT_SCHEDULE_NAME };

    useEffect(() => {
        if (!editCount || !studentId || isSharedPreview) return;
        setSaveStatus('pending');
        setSaveError(null);
        void saveQueue.enqueue({
            studentId,
            scheduleName: scheduleName || DEFAULT_SCHEDULE_NAME,
            scheduleJson: serializeSchedule(selections),
            source: 'autosave'
        });
        // Only user edits trigger a write; loading a schedule must not.
    }, [editCount]);

    useEffect(() => saveQueue.subscribe(event => {
        const { studentId: activeId, name } = activeSchedule.current;
        if (event.job.studentId !== activeId || event.job.scheduleName !== name) return;
        if (event.type === 'saving') setSaveStatus('saving');
        if (event.type === 'saved') {
            setLastSavedAt(event.result.updated_at || Math.floor(Date.now() / 1000));
            setSaveStatus(event.remaining ? 'pending' : 'saved');
            setSaveError(null);
        }
        if (event.type === 'failed') {
            setSaveStatus('failed');
            setSaveError(event.result.message || 'Save failed');
        }
    }), []);

    // Warn about unsaved changes, and push pending saves out when the tab is hidden.
    const hasUnsavableEdits = editCount > 0 && (!studentId || isSharedPreview);
    useEffect(() => {
        const handleBeforeUnload = (e: BeforeUnloadEvent) => {
            if (saveQueue.hasUnsaved() || hasUnsavableEdits) {
                e.preventDefault();
                e.returnValue = '';
            }
        };
        const handleVisibility = () => {
            if (document.visibilityState === 'hidden') void saveQueue.flush();
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        document.addEventListener('visibilitychange', handleVisibility);
        return () => {
            window.removeEventListener('beforeunload', handleBeforeUnload);
            document.removeEventListener('visibilitychange', handleVisibility);
        };
    }, [hasUnsavableEdits]);

    useEffect(() => {
        if (studentId && scheduleName) localStorage.setItem(lastScheduleKey(studentId), scheduleName);
    }, [studentId, scheduleName]);

    // Configure drag sensors with activation constraints
    const sensors = useSensors(
        useSensor(MouseSensor, {
            activationConstraint: {
                distance: 8, // 8px movement required before drag starts
            },
        }),
        // A swipe scrolls the grid; press and hold to drag. A pointer sensor cannot do this,
        // because the browser cancels its pointer as soon as it starts scrolling.
        useSensor(TouchSensor, {
            activationConstraint: {
                delay: 200,
                tolerance: 8,
            },
        })
    );

    const searchContainerRef = useRef<HTMLDivElement>(null);

    // Close dropdown when clicking outside
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (searchContainerRef.current && !searchContainerRef.current.contains(event.target as Node)) {
                setIsDropdownOpen(false);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, []);

    /** Signs a student in and shows the schedule they used last. Returns false on a network error. */
    const openStudent = async (id: string, courseList: Course[], isCancelled = () => false) => {
        let name = localStorage.getItem(lastScheduleKey(id)) || DEFAULT_SCHEDULE_NAME;
        let status = await loadSchedule(id, name);
        if (status && !status.exists && name !== DEFAULT_SCHEDULE_NAME) {
            name = DEFAULT_SCHEDULE_NAME;
            status = await loadSchedule(id, name);
        }
        if (isCancelled()) return true;
        if (!status) return false;

        const json = status.exists ? status.schedule_json : undefined;
        localStorage.setItem(STUDENT_ID_KEY, id);
        setStudentId(id);
        setScheduleName(name);
        setSelections(json ? parseSchedule(json, courseList) : []);
        setIsSharedPreview(false);
        setLastSavedAt(null);
        setSaveStatus(json ? 'saved' : 'idle');
        return true;
    };

    // Load courses and user data on mount
    useEffect(() => {
        let cancelled = false;
        const init = async () => {
            setIsLoading(true);
            try {
                // Finish any save still in flight from another page before reading schedules back.
                const [courseData] = await Promise.all([fetchCourses(), saveQueue.flush()]);
                if (cancelled) return;
                setCourses(courseData);

                const cachedId = localStorage.getItem(STUDENT_ID_KEY);

                // Check for shared schedule in URL
                const shareData = new URLSearchParams(window.location.search).get('share');
                if (shareData) {
                    // Clear the URL param after reading it
                    window.history.replaceState({}, '', window.location.pathname);
                    const shared = decodeShare(shareData, courseData);
                    if (shared?.length) {
                        setSelections(shared);
                        setStudentId(cachedId);
                        setIsSharedPreview(true);
                        return;
                    }
                    alert('That share link is invalid, or its courses are no longer offered.');
                }

                if (!cachedId || !await openStudent(cachedId, courseData, () => cancelled)) {
                    if (!cancelled) setShowWelcome(true);
                }
            } catch (e) {
                console.error("Init error", e);
                if (!cancelled) setShowWelcome(true);
            } finally {
                if (!cancelled) setIsLoading(false);
            }
        };
        init();
        return () => {
            cancelled = true;
        };
    }, []);

    const handleLogin = async (id: string) => {
        setShowWelcome(false);

        if (isSharedPreview) {
            // Keep the shared schedule on screen and ask what to call the copy.
            localStorage.setItem(STUDENT_ID_KEY, id);
            setStudentId(id);
            setScheduleName(null);
            setIsSaveModalOpen(true);
            return;
        }

        setIsLoading(true);
        const opened = await openStudent(id, courses);
        setIsLoading(false);
        if (!opened) {
            alert("Network error checking ID");
            setShowWelcome(true);
        }
    };

    const handleReturnToOwnSchedule = async () => {
        if (!studentId) return;
        setIsLoading(true);
        const opened = await openStudent(studentId, courses);
        setIsLoading(false);
        if (!opened) alert('Failed to load your schedule');
    };

    const handleLogout = () => {
        void saveQueue.flush();
        setStudentId(null);
        setScheduleName(null);
        localStorage.removeItem(STUDENT_ID_KEY);
        setSelections([]);
        setIsSharedPreview(false);
        setEditCount(0);
        setSaveStatus('idle');
        setLastSavedAt(null);
        setShowWelcome(true);
    };

    // Filter available courses to add (exclude already selected)
    const availableCourses = useMemo(() => {
        const selectedCodes = new Set(selections.map(s => s.course.code));
        return courses.filter(c =>
            !selectedCodes.has(c.code) &&
            (c.code.toLowerCase().includes(searchTerm.toLowerCase()) ||
                c.name.toLowerCase().includes(searchTerm.toLowerCase()))
        );
    }, [courses, selections, searchTerm]);

    const activeConflicts = useMemo(() => {
        if (selections.length === 0) return [];
        const choices = selectionsToChoices(selections);
        return findConflicts(choices);
    }, [selections]);

    const addCourse = (courseCode: string) => {
        const course = courses.find(c => c.code === courseCode);
        if (!course) return;
        setSelections([...selections, { course }]);
        setSearchTerm('');
        setIsDropdownOpen(false);
        markDirty();
    };

    const removeCourse = (courseCode: string) => {
        setSelections(selections.filter(s => s.course.code !== courseCode));
        markDirty();
    };

    const updateSelection = (updated: CourseSelection) => {
        setSelections(selections.map(s => s.course.code === updated.course.code ? updated : s));
        markDirty();
    };

    const handleSave = () => {
        // Open save modal for manual saves with custom names
        if (studentId) setIsSaveModalOpen(true);
        else setShowWelcome(true);
    };

    const handleManualSave = async (name: string, saveLocks: boolean) => {
        if (!studentId) return;

        // Switch first, so edits made while saving go to the new name.
        setScheduleName(name);
        setIsSharedPreview(false);
        setSaveStatus('saving');

        const result = await saveQueue.enqueue({
            studentId,
            scheduleName: name,
            scheduleJson: serializeSchedule(selections, { includeLocks: saveLocks }),
            source: 'manual_save'
        }, { immediate: true });

        if (result.success) {
            setLastSavedAt(result.updated_at || Math.floor(Date.now() / 1000));
            setSaveStatus('saved');
            alert(`Schedule "${name}" saved successfully!`);
        } else {
            setSaveStatus('failed');
            setSaveError(result.message || 'Save failed');
            alert(`Failed to save: ${result.message}`);
        }
    };

    const handleLoadSchedule = async (name: string) => {
        if (!studentId) return;
        setIsLoading(true);
        await saveQueue.flush();
        if (saveQueue.hasUnsaved() && !confirm('Some changes could not be saved. Load another schedule anyway?')) {
            setIsLoading(false);
            return;
        }
        const status = await loadSchedule(studentId, name);
        setIsLoading(false);

        if (status && status.exists && status.schedule_json) {
            setSelections(parseSchedule(status.schedule_json, courses));
            setScheduleName(name);
            setIsSharedPreview(false);
            setLastSavedAt(null);
            setSaveStatus('saved');
        } else {
            alert('Failed to load schedule');
        }
    };

    const handleScheduleDeleted = (name: string) => {
        if (name !== scheduleName) return;
        setSaveStatus('idle');
        setLastSavedAt(null);
    };

    const handleOptimize = () => {
        if (selections.length === 0) {
            alert('Add some courses first before optimizing.');
            return;
        }
        const courses = selections.map(s => s.course);
        const results = optimizeSchedule(courses, 5, preferences, selections);
        if (results.length === 0) {
            // Build detailed error message showing active preferences
            const activePrefs: string[] = [];
            if (preferences.noClassesBefore !== undefined) {
                activePrefs.push(`No classes before ${preferences.noClassesBefore}:00`);
            }
            if (preferences.noClassesAfter !== undefined) {
                activePrefs.push(`No classes after ${preferences.noClassesAfter}:00`);
            }
            if (preferences.avoidDays && preferences.avoidDays.length > 0) {
                const days = preferences.avoidDays.map(d => d.substring(0, 3)).join(', ');
                activePrefs.push(`Avoiding: ${days}`);
            }
            if (preferences.noLongDays) {
                activePrefs.push('No days spanning more than 9 hours');
            }
            if (preferences.excludeSingleSessionDays) {
                activePrefs.push('No days with only 1 class');
            }
            if (selections.some(sel => sel.lockedLecture || sel.lockedTutorial || sel.lockedLab || sel.lockedMthsGroup)) {
                activePrefs.push('Locked sections');
            }

            let errorMsg = '⚠️ No valid schedules found with your current preferences.';
            if (activePrefs.length > 0) {
                errorMsg += '\n\nActive constraints:\n• ' + activePrefs.join('\n• ');
                errorMsg += '\n\nTry relaxing some of these constraints to find more options.';
            } else {
                errorMsg += '\n\nThis may be due to course section conflicts or limited availability.';
            }

            alert(errorMsg);
            return;
        }
        setOptimizerResults(results);
        setIsOptimizerOpen(true);
    };

    const handleApplyOptimization = (newSelections: CourseSelection[]) => {
        setSelections(preserveLocks(newSelections, selections));
        setIsOptimizerOpen(false);
        markDirty();
        // Autosave will handle saving automatically via the useEffect
    };

    const handleDragStart = (event: DragStartEvent) => {
        const data = event.active.data.current;

        // Check if dragging a grid event (RenderItem from ScheduleGrid)
        if (data && data.name && data.type) {
            const course = courses.find(c => c.code === data.name);
            if (!course) return;

            const candidates: CandidateItem[] = [];

            if (data.isMTHS) {
                // For MTHS courses, show all groups as candidates
                // Get unique groups from the course sections
                const groups = Array.from(new Set<string>(course.sections.map(s => s.group)));

                groups.forEach(group => {
                    // Get all sections (Lecture + Tutorial) for this group
                    const groupSections = course.sections.filter(s => s.group === group);

                    // Create a candidate for each session in the group
                    groupSections.forEach(section => {
                        section.sessions.forEach((session, idx) => {
                            candidates.push({
                                id: `candidate-mths-${group}-${section.type}-${idx}`,
                                sectionId: group, // For MTHS, sectionId is the group number
                                courseCode: course.code,
                                type: section.type,
                                day: session.day,
                                start: session.startHour,
                                end: session.endHour,
                                label: `Group ${group} (${section.type === SectionType.Lecture ? 'Lec' : 'Tut'})`
                            });
                        });
                    });
                });
            } else {
                // For regular courses, show sections of the same type
                const sameTypeSections = course.sections.filter(s => s.type === data.type);

                sameTypeSections.forEach(section => {
                    section.sessions.forEach((session, idx) => {
                        candidates.push({
                            id: `candidate-${section.id}-${idx}`,
                            sectionId: section.id,
                            courseCode: course.code,
                            type: section.type,
                            day: session.day,
                            start: session.startHour,
                            end: session.endHour,
                            label: `${section.type === SectionType.Lecture ? 'Lec' : section.type === SectionType.Tutorial ? 'Tut' : 'Lab'} ${section.group}`
                        });
                    });
                });
            }

            setCandidateSections(candidates);
        }
    };

    const handleDragEnd = (event: DragEndEvent) => {
        setCandidateSections([]);

        const { over } = event;
        if (!over || !over.data.current) return;

        // Check if dropped on a candidate slot
        if (over.data.current.isCandidate) {
            const candidate = over.data.current as CandidateItem;
            const { courseCode, sectionId, type } = candidate;

            setSelections(prev => prev.map(sel => {
                if (sel.course.code === courseCode) {
                    const updated = { ...sel };

                    // Check if this is an MTHS course
                    if (sel.course.isMTHS) {
                        // For MTHS, sectionId is the group number
                        updated.selectedMthsGroup = sectionId;
                    } else {
                        // For regular courses, update the specific section type
                        if (type === SectionType.Lecture) updated.selectedLectureId = sectionId;
                        else if (type === SectionType.Tutorial) updated.selectedTutorialId = sectionId;
                        else if (type === SectionType.Lab) updated.selectedLabId = sectionId;
                    }

                    return updated;
                }
                return sel;
            }));
            markDirty();
        }
    };

    // Toggle lock on a specific section for a course
    const handleToggleLock = (courseCode: string, sectionType: SectionType) => {
        setSelections(prev => prev.map(sel => {
            if (sel.course.code === courseCode) {
                const updated = { ...sel };
                if (sel.course.isMTHS) {
                    updated.lockedMthsGroup = !sel.lockedMthsGroup;
                } else {
                    if (sectionType === SectionType.Lecture) updated.lockedLecture = !sel.lockedLecture;
                    else if (sectionType === SectionType.Tutorial) updated.lockedTutorial = !sel.lockedTutorial;
                    else if (sectionType === SectionType.Lab) updated.lockedLab = !sel.lockedLab;
                }
                return updated;
            }
            return sel;
        }));
        markDirty();
    };

    return (
        <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd} onDragCancel={() => setCandidateSections([])}>
            <div className="flex flex-col h-screen overflow-hidden bg-[--bg-secondary] text-[--text-primary] transition-colors">
                {isLoading && (
                    <div className="absolute inset-0 z-50 flex items-center justify-center bg-[--bg-primary]/90 backdrop-blur-sm">
                        <div className="flex flex-col items-center gap-3">
                            <Loader className="animate-spin text-[--text-primary]" size={28} />
                            <p className="text-sm font-medium text-[--text-secondary]">Loading courses...</p>
                        </div>
                    </div>
                )}
                {/* Header */}
                <header className="h-14 bg-[--bg-primary] border-b border-[--border-primary] flex items-center justify-between px-4 md:px-6 z-20">
                    <div className="flex items-center gap-2.5">
                        <div className="p-1.5 rounded-md bg-[--text-primary] text-[--bg-primary]">
                            <Calendar size={20} />
                        </div>
                        <h1 className="text-base md:text-lg font-bold tracking-tight">
                            {TERM_LABEL}
                        </h1>
                    </div>
                    <div className="flex items-center gap-1">
                        {studentId && !isSharedPreview && (
                            <div
                                className={`hidden md:flex items-center gap-1.5 mr-1 px-2.5 py-1.5 rounded-full text-[11px] font-medium ${saveStatus === 'failed'
                                    ? 'bg-red-50 text-red-600 dark:bg-red-950/50 dark:text-red-300'
                                    : saveStatus === 'saving'
                                        ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                                        : 'bg-[--bg-tertiary] text-[--text-tertiary]'
                                    }`}
                                title={saveError || undefined}
                            >
                                {saveStatus === 'saving' && <Loader size={12} className="animate-spin" />}
                                {saveStatus === 'failed'
                                    ? 'Autosave failed'
                                    : saveStatus === 'saving'
                                        ? 'Saving…'
                                        : saveStatus === 'pending'
                                            ? 'Unsaved changes'
                                            : saveStatus === 'saved'
                                                ? lastSavedAt ? `Saved ${formatLastSaved(lastSavedAt)}` : 'Saved'
                                                : 'Autosave ready'}
                            </div>
                        )}
                        {studentId && (
                            <div className="hidden sm:flex items-center gap-2 mr-2 bg-[--bg-tertiary] px-3 py-1.5 rounded-full">
                                <span className="text-xs font-medium text-[--text-tertiary]">ID: {studentId}</span>
                                <button onClick={handleLogout} className="text-red-500 hover:bg-red-100 dark:hover:bg-red-900/30 p-1 rounded-full transition-colors" title="Logout / Switch ID">
                                    <LogOut size={14} />
                                </button>
                            </div>
                        )}
                        <Link
                            to="/friends"
                            className="p-2 text-[--text-tertiary] hover:text-[--text-primary] hover:bg-[--bg-tertiary] rounded-lg transition-colors"
                            title="Plan with a Friend"
                        >
                            <Users size={18} />
                        </Link>
                        <ThemeToggle />
                        <button
                            onClick={() => setIsShareModalOpen(true)}
                            className="p-2 text-[--text-tertiary] hover:text-[--text-primary] hover:bg-[--bg-tertiary] rounded-lg transition-colors disabled:opacity-40"
                            title="Share Schedule"
                            disabled={selections.length === 0}
                        >
                            <Share size={18} />
                        </button>
                        <button
                            onClick={handleSave}
                            className="p-2 text-[--text-tertiary] hover:text-[--text-primary] hover:bg-[--bg-tertiary] rounded-lg transition-colors"
                            title="Save / Load Schedules"
                        >
                            <Save size={18} />
                        </button>
                    </div>
                </header>

                {isSharedPreview && (
                    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
                        <span>Viewing a shared schedule. Nothing is saved until you save a copy.</span>
                        <button onClick={handleSave} className="font-bold underline">Save a copy</button>
                        {studentId && <button onClick={handleReturnToOwnSchedule} className="font-bold underline">Back to my schedule</button>}
                    </div>
                )}

                <div className="flex flex-1 overflow-hidden relative pb-16 md:pb-0">
                    {/* Sidebar - Show on desktop always, on mobile only when mobileTab === 'courses' */}
                    <div className={`w-full md:w-[360px] lg:w-[380px] bg-[--bg-primary] border-r border-[--border-primary] flex flex-col relative ${mobileTab === 'courses' ? 'flex' : 'hidden md:flex'}`}>
                        <div className="p-4 border-b border-[--border-primary] space-y-4">
                            {/* Mobile header with logout */}
                            <div className="flex md:hidden justify-between items-center">
                                <h2 className="font-bold text-base">Course Planning</h2>
                                {studentId && (
                                    <button onClick={handleLogout} className="text-xs text-[--text-tertiary] flex items-center gap-1 hover:text-red-500 transition-colors">
                                        <LogOut size={14} />
                                        <span>ID: {studentId}</span>
                                    </button>
                                )}
                            </div>

                            {/* Search */}
                            <div ref={searchContainerRef} className="relative">
                                <div className="relative">
                                    <Search className="absolute left-3 top-2.5 text-[--text-muted]" size={16} />
                                    <input
                                        type="text"
                                        placeholder="Search courses..."
                                        className="w-full pl-9 pr-4 py-2.5 bg-[--bg-tertiary] border border-[--border-primary] rounded-xl focus:ring-2 focus:ring-[--text-primary]/20 focus:border-[--text-secondary] outline-none text-[--text-primary] placeholder-[--text-muted] text-sm"
                                        value={searchTerm}
                                        onChange={(e) => {
                                            setSearchTerm(e.target.value);
                                            setIsDropdownOpen(true);
                                        }}
                                        onFocus={() => setIsDropdownOpen(true)}
                                    />
                                </div>

                                {/* Dropdown */}
                                {isDropdownOpen && availableCourses.length > 0 && (
                                    <div className="absolute top-full left-0 right-0 mt-1.5 bg-[--bg-primary] rounded-xl shadow-xl border border-[--border-primary] max-h-64 overflow-y-auto z-50">
                                        {availableCourses.slice(0, 8).map(course => (
                                            <button
                                                key={course.code}
                                                onClick={() => addCourse(course.code)}
                                                className="w-full text-left px-4 py-3 hover:bg-[--bg-tertiary] border-b border-[--border-primary] last:border-0 transition-colors"
                                            >
                                                <div className="font-semibold text-sm text-[--text-primary]">{course.code}</div>
                                                <div className="text-xs text-[--text-tertiary] truncate">{course.name}</div>
                                            </button>
                                        ))}
                                        {availableCourses.length > 8 && (
                                            <div className="px-4 py-2 text-xs text-[--text-muted] text-center border-t border-[--border-primary]">
                                                +{availableCourses.length - 8} more results
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* Preferences */}
                            <PreferencesPanel
                                preferences={preferences}
                                onChange={setPreferences}
                                isExpanded={isPreferencesExpanded}
                                onToggleExpand={() => setIsPreferencesExpanded(!isPreferencesExpanded)}
                            />

                            {/* Conflict Warning */}
                            {activeConflicts.length > 0 && (
                                <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-xl">
                                    <div className="flex items-center gap-2 text-red-600 dark:text-red-400 font-bold text-sm mb-2">
                                        <FileWarning size={16} />
                                        <span>{activeConflicts.length} {activeConflicts.length === 1 ? 'Conflict' : 'Conflicts'} Detected</span>
                                    </div>
                                    <div className="space-y-2 max-h-48 overflow-y-auto">
                                        {activeConflicts.map((c, i) => {
                                            const suggestions = getConflictAlternatives(c, selections, courses);

                                            const handleApplySuggestion = (suggestion: ConflictSuggestion) => {
                                                setSelections(prev => prev.map(sel => {
                                                    if (sel.course.code === suggestion.courseCode) {
                                                        const updated = { ...sel };
                                                        if (suggestion.action.type === 'mths_group') {
                                                            updated.selectedMthsGroup = suggestion.action.newGroup;
                                                        } else if (suggestion.action.type === 'section') {
                                                            if (suggestion.action.sectionType === SectionType.Lecture) {
                                                                updated.selectedLectureId = suggestion.action.newSectionId;
                                                            } else if (suggestion.action.sectionType === SectionType.Tutorial) {
                                                                updated.selectedTutorialId = suggestion.action.newSectionId;
                                                            } else if (suggestion.action.sectionType === SectionType.Lab) {
                                                                updated.selectedLabId = suggestion.action.newSectionId;
                                                            }
                                                        }
                                                        return updated;
                                                    }
                                                    return sel;
                                                }));
                                                markDirty();
                                            };

                                            return (
                                                <div key={i} className="flex flex-col gap-1">
                                                    <div className="text-xs text-slate-800 dark:text-slate-200 font-semibold flex items-start gap-1">
                                                        <span>•</span>
                                                        <span>{c.course1} ({c.section1Type}) conflicts with {c.course2} ({c.section2Type}) on {c.day}</span>
                                                    </div>
                                                    {suggestions.length > 0 && (
                                                        <div className="ml-3 pl-2 border-l-2 border-green-400">
                                                            {suggestions.map((s, si) => (
                                                                <button
                                                                    key={si}
                                                                    onClick={() => handleApplySuggestion(s)}
                                                                    className="text-xs text-green-700 dark:text-green-400 hover:text-green-900 dark:hover:text-green-300 cursor-pointer hover:underline block text-left w-full py-0.5"
                                                                >
                                                                    💡 {s.label}
                                                                </button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* Optimize Button */}
                            <button
                                onClick={handleOptimize}
                                className="w-full bg-[--text-primary] hover:opacity-90 text-[--bg-primary] py-3 px-4 rounded-xl font-semibold shadow-sm transition-all flex items-center justify-center gap-2 active:scale-[0.98]"
                            >
                                <Zap size={18} />
                                Optimize Schedule
                            </button>
                        </div>

                        {/* Course List */}
                        <div className="flex-1 overflow-y-auto p-4 space-y-3">
                            {selections.length === 0 ? (
                                <div className="text-center py-12 text-[--text-muted]">
                                    <div className="mb-3 flex justify-center">
                                        <PlusCircle size={40} className="opacity-40" />
                                    </div>
                                    <p className="text-sm font-medium">No courses added yet</p>
                                    <p className="text-xs mt-1">Search above to get started</p>
                                </div>
                            ) : (
                                selections.map(selection => (
                                    <CourseCard
                                        key={selection.course.code}
                                        selection={selection}
                                        allSelections={selections}
                                        onRemove={() => removeCourse(selection.course.code)}
                                        onUpdate={updateSelection}
                                    />
                                ))
                            )}
                        </div>

                        <div className="p-3 border-t border-[--border-primary] text-center text-[10px] text-[--text-muted]">
                            <span>Developed by Ahmed Osama</span>
                        </div>
                    </div>

                    {/* Main Schedule Grid - Show on desktop always, on mobile only when mobileTab === 'schedule' */}
                    <div className={`flex-1 relative bg-[--bg-secondary] p-3 md:p-4 overflow-hidden ${mobileTab === 'schedule' ? 'block' : 'hidden md:block'}`}>
                        <ScheduleGrid
                            selections={selections}
                            candidateSections={candidateSections}
                            draggable
                            onUpdateSelection={updateSelection}
                            onToggleLock={handleToggleLock}
                        />

                    </div>

                    {/* Mobile Bottom Tab Navigation */}
                    <div className="md:hidden fixed bottom-0 left-0 right-0 bg-[--bg-primary] border-t border-[--border-primary] z-30 safe-area-bottom">
                        <div className="grid grid-cols-2 h-14">
                            <button
                                onClick={() => setMobileTab('courses')}
                                className={`flex flex-col items-center justify-center gap-0.5 transition-colors ${mobileTab === 'courses'
                                    ? 'text-[--text-primary] bg-[--bg-tertiary]'
                                    : 'text-[--text-muted]'
                                    }`}
                            >
                                <BookOpen size={20} />
                                <span className="text-[10px] font-semibold">Courses</span>
                            </button>
                            <button
                                onClick={() => setMobileTab('schedule')}
                                className={`flex flex-col items-center justify-center gap-0.5 transition-colors ${mobileTab === 'schedule'
                                    ? 'text-[--text-primary] bg-[--bg-tertiary]'
                                    : 'text-[--text-muted]'
                                    }`}
                            >
                                <Grid3x3 size={20} />
                                <span className="text-[10px] font-semibold">Schedule</span>
                            </button>
                        </div>
                    </div>
                </div>

                {/* Optimizer Modal */}
                <OptimizerModal
                    isOpen={isOptimizerOpen}
                    options={optimizerResults}
                    onClose={() => setIsOptimizerOpen(false)}
                    onApply={handleApplyOptimization}
                />

                <WelcomeModal
                    isOpen={showWelcome}
                    onSubmit={handleLogin}
                    onClose={isSharedPreview ? () => setShowWelcome(false) : undefined}
                />
                <ShareModal
                    isOpen={isShareModalOpen}
                    onClose={() => setIsShareModalOpen(false)}
                    selections={selections}
                />
                {studentId && (
                    <SaveModal
                        isOpen={isSaveModalOpen}
                        studentId={studentId}
                        currentScheduleName={scheduleName}
                        onSave={handleManualSave}
                        onLoad={handleLoadSchedule}
                        onDeleted={handleScheduleDeleted}
                        onClose={() => setIsSaveModalOpen(false)}
                    />
                )}
            </div>
        </DndContext>
    );
};

export default SchedulerPage;
