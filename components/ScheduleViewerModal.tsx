import React from 'react';
import { X } from 'lucide-react';
import { CourseSelection } from '../types';
import { selectionsToChoices } from '../optimizer';
import { FIRST_GRID_HOUR, getCourseColor, GRID_HOURS as HOURS, tileEvents, WEEK_DAYS as DAYS } from '../lib/scheduleDisplay';

interface Props {
    isOpen: boolean;
    onClose: () => void;
    scheduleData: CourseSelection[];
}

const ScheduleViewerModal: React.FC<Props> = ({ isOpen, onClose, scheduleData }) => {
    if (!isOpen) return null;

    const courses = Array.from(
        new Map(scheduleData.map(({ course }) => [course.code, course])).values()
    );

    // Flatten schedule data into renderable items
    const items = selectionsToChoices(scheduleData).flatMap(({ course, sections }) =>
        sections.flatMap(section => section.sessions.map(session => ({
            name: course.code,
            courseName: course.name,
            type: section.type,
            day: session.day,
            start: session.startHour,
            end: session.endHour,
            color: getCourseColor(course.code)
        }))));

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
            <div className="bg-white dark:bg-slate-800 rounded-xl shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-hidden border border-slate-200 dark:border-slate-700 flex flex-col">
                {/* Header */}
                <div className="flex items-center justify-between p-4 border-b border-slate-200 dark:border-slate-700">
                    <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">Schedule Preview</h2>
                    <button
                        onClick={onClose}
                        className="p-1 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-md transition-colors"
                    >
                        <X size={20} className="text-slate-500 dark:text-slate-400" />
                    </button>
                </div>

                {/* Schedule Grid */}
                <div className="flex-1 overflow-auto p-4">
                    <div className="bg-slate-50 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
                        <div className="grid grid-cols-[60px_repeat(6,1fr)] border-b border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
                            <div className="p-2 text-xs font-semibold text-slate-400 text-center">Time</div>
                            {DAYS.map(day => (
                                <div key={day} className="p-2 text-xs font-semibold text-slate-700 dark:text-slate-300 text-center border-l border-slate-200 dark:border-slate-700">
                                    {day.substring(0, 3)}
                                </div>
                            ))}
                        </div>

                        <div className="grid grid-cols-[60px_repeat(6,1fr)] relative" style={{ minHeight: '600px' }}>
                            {/* Time labels */}
                            <div className="border-r border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">
                                {HOURS.map(hour => (
                                    <div key={hour} className="h-12 border-b border-slate-100 dark:border-slate-700 text-[10px] text-slate-400 p-1 text-center">
                                        {hour % 12 || 12}{hour >= 12 ? 'PM' : 'AM'}
                                    </div>
                                ))}
                            </div>

                            {/* Day columns */}
                            {DAYS.map(day => (
                                <div key={day} className="relative border-r border-slate-100 dark:border-slate-700 last:border-0">
                                    {/* Grid lines */}
                                    {HOURS.map(hour => (
                                        <div key={hour} className="h-12 border-b border-slate-50 dark:border-slate-700/50"></div>
                                    ))}

                                    {/* Render events */}
                                    {tileEvents(items.filter(item => item.day === day)).map((item, idx) => {
                                        const top = (item.start - FIRST_GRID_HOUR) * 48;
                                        const height = (item.end - item.start) * 48;

                                        return (
                                            <div
                                                key={idx}
                                                className={`absolute rounded p-1 text-[9px] border-l-2 ${item.color}`}
                                                title={`${item.name} — ${item.courseName} (${item.type})`}
                                                style={{
                                                    top: `${top}px`,
                                                    height: `${height}px`,
                                                    left: `calc(${(item.column / item.totalColumns) * 100}% + 2px)`,
                                                    width: `calc(${100 / item.totalColumns}% - 4px)`
                                                }}
                                            >
                                                <div className="font-bold truncate">{item.name}</div>
                                                <div className="font-medium truncate">{item.courseName}</div>
                                                <div className="opacity-75 truncate">{item.type.substring(0, 3)}</div>
                                            </div>
                                        );
                                    })}
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                        <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            Courses
                        </h3>
                        <div className="grid gap-2 sm:grid-cols-2">
                            {courses.map(course => (
                                <div key={course.code} className="flex min-w-0 items-start gap-2 text-sm">
                                    <span className={`mt-1 h-3 w-3 shrink-0 rounded-sm border-l-2 ${getCourseColor(course.code)}`} />
                                    <span className="font-semibold text-slate-800 dark:text-slate-100">{course.code}</span>
                                    <span className="min-w-0 text-slate-600 dark:text-slate-300">{course.name}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default ScheduleViewerModal;
