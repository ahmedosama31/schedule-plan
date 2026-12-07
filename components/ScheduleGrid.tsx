import { AlertCircle, Clock, Lock, Unlock } from 'lucide-react';
import React from 'react';
import { useDroppable, useDraggable, useDndContext, DragOverlay, Modifier } from '@dnd-kit/core';
import { CourseSelection, DayOfWeek, Section, SectionType, CandidateItem } from '../types';
import { selectionsToChoices } from '../optimizer';
import { FIRST_GRID_HOUR, formatTime, getCourseColor, GRID_HOURS as HOURS, tileEvents, WEEK_DAYS as DAYS } from '../lib/scheduleDisplay';

interface Props {
  selections: CourseSelection[];
  candidateSections?: CandidateItem[];
  /** Only for pages that handle drops; otherwise dragging would swallow clicks and do nothing. */
  draggable?: boolean;
  onUpdateSelection?: (updated: CourseSelection) => void;
  onToggleLock?: (courseCode: string, sectionType: SectionType) => void;
}

interface RenderItem {
  id: string;
  name: string;
  courseName: string;
  type: SectionType;
  day: DayOfWeek;
  start: number;
  end: number;
  color: string;
  isMTHS: boolean;
  isLocked: boolean;
  // Tiling properties
  column: number;
  totalColumns: number;
  location?: string;
}

const SELECTED_ID_FIELD = {
  [SectionType.Lecture]: 'selectedLectureId',
  [SectionType.Tutorial]: 'selectedTutorialId',
  [SectionType.Lab]: 'selectedLabId',
} as const;

const TILE_CLASS = 'rounded-md p-1.5 text-xs shadow-sm border-l-4 overflow-hidden';

const TileContent: React.FC<{ item: RenderItem; onToggleLock?: () => void }> = ({ item, onToggleLock }) => {
  // Detect overlap if the item is sharing space with others
  const isOverlapping = item.totalColumns > 1;

  return (
    <>
      <div className="font-bold truncate pointer-events-none flex items-center gap-1">
        {isOverlapping && <AlertCircle size={12} className="text-red-500 fill-white" />}
        <span>{item.name}</span>
        {/* Lock icon button */}
        {onToggleLock && (
          <button
            onClick={(e) => { e.stopPropagation(); onToggleLock(); }}
            className={`ml-auto pointer-events-auto p-0.5 rounded transition-colors ${item.isLocked ? 'text-yellow-600 bg-yellow-100' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-100'}`}
            title={item.isLocked ? 'Click to unlock from optimization' : 'Click to lock (keep during optimization)'}
          >
            {item.isLocked ? <Lock size={12} /> : <Unlock size={12} />}
          </button>
        )}
      </div>
      <div className="text-[10px] opacity-80 truncate pointer-events-none">{item.courseName}</div>
      <div className="opacity-90 truncate text-[10px] pointer-events-none">{item.type.substring(0, 3)}</div>
      <div className="opacity-75 text-[10px] pointer-events-none">{formatTime(item.start)} - {formatTime(item.end)}</div>
      {item.location && (item.location.includes('الشيخ زايد') || item.location.includes('Sheikh Zayed')) && (
        <div className="mt-0.5 text-[9px] font-bold text-red-600 bg-red-100 rounded px-1 w-fit pointer-events-none">
          Sheikh Zayed
        </div>
      )}
    </>
  );
};

// The block under the cursor lives outside the scrolling grid: a block moved inside it
// grows the scroll area, so dragging near an edge scrolls on into blank space.
// Its own component, so pointer moves do not re-render the whole grid.
const DragPreview: React.FC<{ items: RenderItem[] }> = ({ items }) => {
  const { active } = useDndContext();
  const item = items.find(i => i.id === active?.id);
  const motion = React.useRef<Animation | null>(null);
  const frame = React.useRef<Keyframe>({});

  // Ad blockers watch the page for changes, so rewriting `style` on every pointer move can
  // make dragging stutter. An animation moves the block without touching the DOM.
  const moveBlock = () => (motion.current?.effect as KeyframeEffect | undefined)?.setKeyframes([frame.current, frame.current]);

  const followPointer: Modifier = ({ transform }) => {
    frame.current = { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` };
    moveBlock();
    return { ...transform, x: 0, y: 0 };
  };

  const startMotion = React.useCallback((node: HTMLDivElement | null) => {
    motion.current = node?.animate([], { duration: 1, fill: 'forwards' }) ?? null;
    moveBlock();
  }, []);

  return (
    // No drop animation: it would glide the block back to its old slot.
    <DragOverlay dropAnimation={null} modifiers={[followPointer]}>
      {item && (
        // dnd-kit measures this wrapper for drop targets, so only its child moves.
        <div className="h-full">
          <div ref={startMotion} className={`h-full cursor-grabbing ring-2 ring-black shadow-xl ${TILE_CLASS} ${item.color}`}>
            <TileContent item={item} />
          </div>
        </div>
      )}
    </DragOverlay>
  );
};

const DraggableEvent: React.FC<{
  item: RenderItem;
  className: string;
  style: React.CSSProperties;
  draggable: boolean;
  onMobileTap?: () => void;
  onToggleLock?: () => void;
}> = ({ item, className, style, draggable, onMobileTap, onToggleLock }) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: item.id,
    data: { sectionId: item.id, name: item.name, courseCode: item.name, type: item.type, isMTHS: item.isMTHS },
    disabled: !draggable
  });

  const isOverlapping = item.totalColumns > 1;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`${className} ${isDragging ? 'opacity-40' : ''} ${isOverlapping ? 'border-red-400 border-2' : ''} ${item.isLocked ? 'ring-2 ring-yellow-500' : ''}`}
      {...(draggable ? listeners : {})}
      onClick={onMobileTap}
      {...(draggable ? attributes : {})}
      title={`${item.name} ${item.type}${item.isMTHS ? ' (Linked Group)' : ''}${isOverlapping ? ' - OVERLAPPING' : ''}${item.isLocked ? ' - LOCKED' : ''}`}
    >
      <TileContent item={item} onToggleLock={onToggleLock} />
    </div>
  );
};

const DroppableCandidate: React.FC<{ item: CandidateItem, style: React.CSSProperties }> = ({ item, style }) => {
  // Unique droppable ID. 
  // Since candidateItems are session-based, let's use a unique key if id is shared.
  // However, dnd-kit requires unique IDs. We'll rely on item.id which we will make unique in App.tsx
  const { setNodeRef, isOver } = useDroppable({
    id: item.id,
    data: { isCandidate: true, ...item }
  });

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`absolute rounded-md p-1.5 text-xs border-2 border-dashed transition-all z-40 flex flex-col justify-center items-center font-semibold 
                ${isOver ? 'bg-emerald-100 border-emerald-500 text-emerald-800 scale-105 shadow-lg opacity-100' : 'bg-white/90 border-slate-400 text-slate-500 hover:bg-slate-50 opacity-90'}`}
    >
      <div className="pointer-events-none">{item.label}</div>
      <div className="text-[10px] pointer-events-none">{formatTime(item.start)} - {formatTime(item.end)}</div>
      {isOver && <div className="text-[10px] font-bold mt-1 pointer-events-none">Drop Here</div>}
    </div>
  );
};


const ScheduleGrid: React.FC<Props> = ({ selections, candidateSections = [], draggable = false, onUpdateSelection, onToggleLock }) => {
  const [mobileRescheduleItem, setMobileRescheduleItem] = React.useState<RenderItem | null>(null);
  const [isMobile, setIsMobile] = React.useState(false);

  // Detect mobile
  React.useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth < 768);
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Find the course selection for mobile reschedule
  const mobileRescheduleSelection = React.useMemo(() => {
    if (!mobileRescheduleItem) return null;
    return selections.find(s => s.course.code === mobileRescheduleItem.name);
  }, [mobileRescheduleItem, selections]);

  // Flatten all selected sections into renderable items
  const renderItems: RenderItem[] = React.useMemo(() => {
    const rawItems: Omit<RenderItem, 'column' | 'totalColumns'>[] = [];

    for (const selection of selections) {
      const { course } = selection;
      const sectionsToRender: Section[] = selectionsToChoices([selection])[0].sections;

      for (const section of sectionsToRender) {
        // Determine if this section is locked
        const isLocked = !!(course.isMTHS ? selection.lockedMthsGroup : {
          [SectionType.Lecture]: selection.lockedLecture,
          [SectionType.Tutorial]: selection.lockedTutorial,
          [SectionType.Lab]: selection.lockedLab,
        }[section.type]);

        for (const session of section.sessions) {
          rawItems.push({
            // Unique per tile: a section can meet several times, and dnd-kit needs distinct ids.
            id: `${section.id}|${session.day}|${session.startHour}`,
            name: course.code,
            courseName: course.name,
            type: section.type,
            day: session.day,
            start: session.startHour,
            end: session.endHour,
            color: getCourseColor(course.code),
            isMTHS: course.isMTHS,
            isLocked,
            location: session.location
          });
        }
      }
    }

    // Group by day and apply tiling
    return DAYS.flatMap(day => tileEvents(rawItems.filter(item => item.day === day)));
  }, [selections]);

  return (
    <div
      className="bg-[--bg-primary] rounded-xl shadow-sm border overflow-hidden flex flex-col h-full transition-colors border-[--border-primary]"
    >
      <div className="flex-1 overflow-y-auto overflow-x-auto schedule-scroll relative">
        <div className="min-w-[800px]">
          {/* Days Header - sticky at top */}
          <div className="grid grid-cols-[50px_1fr_1fr_1fr_1fr_1fr_1fr] border-b border-[--border-primary] bg-[--bg-secondary] sticky top-0 z-20">
            <div className="p-3 text-xs font-medium text-[--text-muted] text-center border-r border-[--border-primary]">Time</div>
            {DAYS.map(day => (
              <div key={day} className="p-3 text-sm font-semibold text-[--text-primary] text-center border-r border-[--border-primary] last:border-0">
                {day.substring(0, 3)}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-[50px_1fr_1fr_1fr_1fr_1fr_1fr] min-h-[800px]">
            {/* Time Labels */}
            <div className="border-r border-neutral-200 dark:border-neutral-800 bg-[--bg-secondary]">
              {HOURS.map(hour => (
                <div key={hour} className="h-16 border-b border-neutral-100 dark:border-neutral-800/50 text-xs text-[--text-muted] p-1 text-center relative">
                  {/* The first label sits inside its row so the sticky header cannot cover it. */}
                  <span className={`absolute ${hour === FIRST_GRID_HOUR ? 'top-1' : '-top-2'} left-0 right-0 font-medium`}>{hour}:00</span>
                </div>
              ))}
            </div>

            {/* Day Columns */}
            {DAYS.map(day => (
              <div key={day} className="relative border-r border-neutral-200 dark:border-neutral-800 last:border-0">
                {/* Grid lines */}
                {HOURS.map(hour => (
                  <div key={hour} className="h-16 border-b border-neutral-100 dark:border-neutral-800/40"></div>
                ))}

                {/* Render User Events */}
                {renderItems.filter((item) => item.day === day).map((item) => {
                  const top = (item.start - FIRST_GRID_HOUR) * 64;
                  const height = (item.end - item.start) * 64;
                  const widthPercent = 100 / item.totalColumns;
                  const leftPercent = widthPercent * item.column;
                  const padding = 2;

                  return (
                    <DraggableEvent
                      key={item.id}
                      item={item}
                      draggable={draggable}
                      className={`absolute ${TILE_CLASS} hover:z-30 transition-[box-shadow,background-color,border-color] hover:shadow-md ${draggable ? 'select-none [-webkit-touch-callout:none]' : ''} ${item.color}`}
                      style={{
                        top: `${top}px`,
                        height: `${height}px`,
                        left: `calc(${leftPercent}% + ${padding}px)`,
                        width: `calc(${widthPercent}% - ${padding * 2}px)`
                      }}
                      onMobileTap={isMobile && !item.isMTHS ? () => setMobileRescheduleItem(item) : undefined}
                      onToggleLock={onToggleLock ? () => onToggleLock(item.name, item.type) : undefined}
                    />
                  );
                })}

                {/* Render Candidate Slots (Overlays) - Grouped to avoid overlap */}
                {(() => {
                  // Group candidates for this day by time slot
                  const dayCandidates = candidateSections.filter(c => c.day === day);
                  const slotMap: Map<string, CandidateItem[]> = new Map();

                  dayCandidates.forEach(c => {
                    const key = `${c.start}-${c.end}`;
                    if (!slotMap.has(key)) {
                      slotMap.set(key, []);
                    }
                    slotMap.get(key)!.push(c);
                  });

                  // Render each slot with proper width distribution
                  const elements: React.ReactElement[] = [];
                  slotMap.forEach((items) => {
                    const itemCount = items.length;
                    items.forEach((c, idx) => {
                      const top = (c.start - FIRST_GRID_HOUR) * 64;
                      const height = (c.end - c.start) * 64;
                      const widthPercent = 100 / itemCount;
                      const leftPercent = widthPercent * idx;

                      elements.push(
                        <DroppableCandidate
                          key={c.id}
                          item={c}
                          style={{
                            top: `${top}px`,
                            height: `${height}px`,
                            left: `${leftPercent}%`,
                            width: `${widthPercent}%`
                          }}
                        />
                      );
                    });
                  });
                  return elements;
                })()}
              </div>
            ))}
          </div>
        </div>

        {draggable && <DragPreview items={renderItems} />}

        {/* Mobile: Tap to reschedule hint */}
        {isMobile && selections.length > 0 && (
          <div className="md:hidden mt-2 p-2.5 bg-[--bg-tertiary] rounded-xl border border-[--border-primary] text-xs text-[--text-secondary] flex items-center gap-2">
            <Clock size={14} />
            <span>Press and hold a course to drag it to a new time</span>
          </div>
        )}

        {/* Mobile Reschedule Modal */}
        {mobileRescheduleItem && mobileRescheduleSelection && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="bg-[--bg-primary] rounded-2xl shadow-2xl w-full max-w-sm border border-[--border-primary]">
              <div className="p-4 border-b border-[--border-primary]">
                <h3 className="font-bold text-lg text-[--text-primary]">{mobileRescheduleItem.name}</h3>
                <p className="text-sm text-[--text-tertiary]">{mobileRescheduleItem.courseName}</p>
              </div>
              <div className="p-4 space-y-3">
                <p className="text-sm text-[--text-secondary]">
                  Change {mobileRescheduleItem.type.toLowerCase()} time:
                </p>

                {/* Section selector dropdown */}
                <select
                  value={mobileRescheduleSelection[SELECTED_ID_FIELD[mobileRescheduleItem.type]] || ''}
                  onChange={(e) => {
                    if (onUpdateSelection) {
                      onUpdateSelection({ ...mobileRescheduleSelection, [SELECTED_ID_FIELD[mobileRescheduleItem.type]]: e.target.value });
                      setMobileRescheduleItem(null);
                    }
                  }}
                  className="w-full p-3 border border-[--border-secondary] rounded-xl bg-[--bg-primary] text-[--text-primary] text-sm focus:ring-2 focus:ring-[--text-primary]/20 outline-none"
                >
                  {mobileRescheduleSelection.course.sections
                    .filter(s => s.type === mobileRescheduleItem.type)
                    .map(section => (
                      <option key={section.id} value={section.id}>
                        Group {section.group}: {section.sessions.map(s => `${s.day.substring(0, 3)} ${s.startString}-${s.endString}`).join(', ')}
                      </option>
                    ))}
                </select>

                <button
                  onClick={() => setMobileRescheduleItem(null)}
                  className="w-full bg-[--bg-tertiary] hover:bg-[--border-secondary] text-[--text-primary] py-2.5 px-4 rounded-xl font-semibold mt-2 transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default ScheduleGrid;

