import { jsonResponse } from "../../server/http";

interface Env {
    DB: D1Database;
}

// Popularity is computed from the most recently updated schedules only.
const SAMPLE_LIMIT = 2000;

const SECTION_FIELDS = [
    ["selectedLectureId", "Lecture"],
    ["selectedTutorialId", "Tutorial"],
    ["selectedLabId", "Lab"],
    ["selectedMthsGroup", "Group"],
] as const;

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
    try {
        const total = await env.DB.prepare("SELECT COUNT(*) AS count FROM schedules").first<{ count: number }>();
        const { results } = await env.DB.prepare(
            "SELECT student_id, schedule_json FROM schedules ORDER BY updated_at DESC LIMIT ?"
        ).bind(SAMPLE_LIMIT).all<{ student_id: string; schedule_json: string }>();

        const courseCounts = new Map<string, number>();
        // Keyed like "CS101 Lecture CS101-lec-1"; a student counts once however many copies they saved.
        const sectionStudents = new Map<string, Set<string>>();

        for (const row of results) {
            try {
                const schedule = JSON.parse(row.schedule_json);
                if (!Array.isArray(schedule)) continue;
                for (const item of schedule) {
                    if (!item?.courseCode) continue;
                    courseCounts.set(item.courseCode, (courseCounts.get(item.courseCode) || 0) + 1);
                    for (const [field, label] of SECTION_FIELDS) {
                        if (!item[field]) continue;
                        const key = `${item.courseCode} ${label} ${item[field]}`;
                        const students = sectionStudents.get(key) || new Set<string>();
                        sectionStudents.set(key, students.add(row.student_id));
                    }
                }
            } catch {
                // One corrupt row must not hide every other statistic.
            }
        }

        return jsonResponse({
            totalSchedules: total?.count || 0,
            courseStats: Array.from(courseCounts, ([code, count]) => ({ code, count }))
                .sort((a, b) => b.count - a.count),
            sectionStats: Array.from(sectionStudents, ([name, students]) => ({ name, count: students.size }))
                .sort((a, b) => b.count - a.count),
        });
    } catch (e) {
        console.error("Statistics failed", e);
        return jsonResponse({ error: "Failed to compute statistics" }, 500);
    }
};
