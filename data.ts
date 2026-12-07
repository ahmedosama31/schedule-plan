import { Course } from './types';
import { ACTIVE_SEMESTER_ID } from './constants';

// Offline fallbacks for when the API is unavailable. Each catalog is large, so it is only
// downloaded when needed. Add new semesters here without removing older ones.
const CATALOG_LOADERS: Record<string, () => Promise<{ default: unknown }>> = {
  'spring-2027': () => import('./data/semesters/spring-2027.json'),
  'fall-2026-27': () => import('./data/semesters/fall-2026-27.json'),
  'summer-2026': () => import('./data/semesters/summer-2026.json'),
};

export const loadFallbackCatalog = async (semesterId: string = ACTIVE_SEMESTER_ID): Promise<Course[]> => {
  const load = CATALOG_LOADERS[semesterId] || CATALOG_LOADERS[ACTIVE_SEMESTER_ID];
  return (await load()).default as Course[];
};
