import { ACTIVE_SEMESTER_ID } from "../../constants";
import { jsonResponse } from "../../server/http";

interface Env {
    DB: D1Database;
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
    const url = new URL(request.url);
    const includeRevisions = url.searchParams.get("include_revisions") === "true";
    const active = await env.DB.prepare(
        "SELECT active_semester_id FROM semester_settings WHERE id = 1"
    ).first<{ active_semester_id: string }>();

    // One row per semester, taken from its newest revision.
    const latest = await env.DB.prepare(
        `SELECT semester_id, semester_label, revision AS latest_revision, updated_at
         FROM course_data AS current
         WHERE revision = (SELECT MAX(revision) FROM course_data WHERE semester_id = current.semester_id)
         ORDER BY updated_at DESC, id DESC`
    ).all();

    let revisions: unknown[] | undefined;
    if (includeRevisions) {
        const result = await env.DB.prepare(
            `SELECT id, semester_id, semester_label, revision, source_summary, change_note, updated_at
             FROM course_data
             ORDER BY updated_at DESC, id DESC`
        ).all();
        revisions = result.results;
    }

    return jsonResponse({
        active_semester_id: active?.active_semester_id || ACTIVE_SEMESTER_ID,
        semesters: latest.results,
        ...(revisions ? { revisions } : {}),
    });
};
