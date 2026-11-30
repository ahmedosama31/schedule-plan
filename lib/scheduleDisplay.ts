import { DayOfWeek } from '../types';

export const WEEK_DAYS: DayOfWeek[] = [
    DayOfWeek.Saturday,
    DayOfWeek.Sunday,
    DayOfWeek.Monday,
    DayOfWeek.Tuesday,
    DayOfWeek.Wednesday,
    DayOfWeek.Thursday,
];

export const FIRST_GRID_HOUR = 8;
/** Hour rows shown on timetable grids, 8:00 through 20:00. */
export const GRID_HOURS = Array.from({ length: 13 }, (_, i) => i + FIRST_GRID_HOUR);

/** 15.5 -> "3:30 PM" */
export const formatTime = (decimalHour: number) => {
    const totalMinutes = Math.round(decimalHour * 60);
    const hour = Math.floor(totalMinutes / 60);
    const minute = totalMinutes % 60;
    return `${hour % 12 || 12}:${minute.toString().padStart(2, '0')} ${hour >= 12 ? 'PM' : 'AM'}`;
};

/** 1.5 -> "1h 30m"; zero -> "" */
export const formatDuration = (hours: number) => {
    const totalMinutes = Math.round(hours * 60);
    const wholeHours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return [wholeHours ? `${wholeHours}h` : '', minutes ? `${minutes}m` : ''].filter(Boolean).join(' ');
};

const COURSE_COLORS = [
    'bg-blue-100 border-blue-500 text-blue-800',
    'bg-emerald-100 border-emerald-500 text-emerald-800',
    'bg-purple-100 border-purple-500 text-purple-800',
    'bg-amber-100 border-amber-500 text-amber-800',
    'bg-rose-100 border-rose-500 text-rose-800',
    'bg-indigo-100 border-indigo-500 text-indigo-800',
    'bg-cyan-100 border-cyan-500 text-cyan-800',
    'bg-lime-100 border-lime-500 text-lime-800',
];

/** A course keeps the same colour on every grid. */
export const getCourseColor = (code: string) => {
    let hash = 0;
    for (let i = 0; i < code.length; i++) {
        hash = code.charCodeAt(i) + ((hash << 5) - hash);
    }
    return COURSE_COLORS[Math.abs(hash) % COURSE_COLORS.length];
};

interface TimeSpan {
    start: number;
    end: number;
}

/**
 * Places events in side-by-side columns. Every group of transitively overlapping
 * events shares one column count, so no tile can cover another.
 */
export const tileEvents = <T extends TimeSpan>(items: T[]): Array<T & { column: number; totalColumns: number }> => {
    const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
    const tiled: Array<T & { column: number; totalColumns: number }> = [];
    let cluster: typeof tiled = [];
    let columnEnds: number[] = [];
    let clusterEnd = -Infinity;

    const closeCluster = () => {
        for (const item of cluster) item.totalColumns = columnEnds.length;
        cluster = [];
        columnEnds = [];
    };

    for (const item of sorted) {
        if (item.start >= clusterEnd) closeCluster();
        let column = columnEnds.findIndex(end => end <= item.start);
        if (column === -1) column = columnEnds.length;
        columnEnds[column] = item.end;
        clusterEnd = Math.max(clusterEnd, item.end);
        const placed = { ...item, column, totalColumns: 1 };
        cluster.push(placed);
        tiled.push(placed);
    }
    closeCluster();
    return tiled;
};
