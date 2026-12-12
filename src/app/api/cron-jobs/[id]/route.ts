import { NextRequest, NextResponse } from "next/server";
import { getSessionFromCookies } from "@/lib/auth";
import { removeCrontabJob, setCrontabJobStatus } from "@/lib/crontab";
import {
    ensureCronJobsTable,
    getDb,
    type CronJobRecord,
    type JobStatus,
} from "@/lib/db";
import { removeEmailJobPayload } from "@/lib/email-jobs";

interface RouteContext {
    params: Promise<{ id: string }>;
}

function parseJobId(rawId: string): number | null {
    const parsed = Number(rawId);
    if (!Number.isInteger(parsed) || parsed <= 0) {
        return null;
    }
    return parsed;
}

export async function PATCH(request: NextRequest, context: RouteContext) {
    try {
        const session = await getSessionFromCookies();
        if (!session) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const { id } = await context.params;
        const jobId = parseJobId(id);

        if (!jobId) {
            return NextResponse.json({ error: "Invalid job id" }, { status: 400 });
        }

        const body = await request.json();
        const nextStatus = body.status as JobStatus;

        if (nextStatus !== "active" && nextStatus !== "paused") {
            return NextResponse.json(
                { error: "Status must be 'active' or 'paused'" },
                { status: 400 }
            );
        }

        await ensureCronJobsTable();
        const sql = getDb();

        const existingRows = (await sql`
            SELECT
                id,
                command,
                cron_expression,
                status
            FROM cron_jobs
            WHERE id = ${jobId}
        `) as Pick<CronJobRecord, "id" | "command" | "cron_expression" | "status">[];

        if (existingRows.length === 0) {
            return NextResponse.json({ error: "Cron job not found" }, { status: 404 });
        }

        const existing = existingRows[0];

        // update vps crontab first so database state reflects actual system state
        await setCrontabJobStatus(
            existing.id,
            existing.cron_expression,
            existing.command,
            nextStatus
        );

        const updatedRows = (await sql`
            UPDATE cron_jobs
            SET status = ${nextStatus}, updated_at = NOW()
            WHERE id = ${jobId}
            RETURNING
                id,
                title,
                job_type,
                command,
                email_recipient,
                email_subject,
                email_body,
                schedule_date::text AS schedule_date,
                schedule_time::text AS schedule_time,
                recurring_every,
                cron_expression,
                timezone,
                reason,
                description,
                status,
                created_at,
                updated_at
        `) as CronJobRecord[];

        return NextResponse.json({ job: updatedRows[0] });
    } catch (error) {
        console.error("failed to update cron job:", error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Failed to update cron job" },
            { status: 500 }
        );
    }
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
    try {
        const session = await getSessionFromCookies();
        if (!session) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const { id } = await context.params;
        const jobId = parseJobId(id);

        if (!jobId) {
            return NextResponse.json({ error: "Invalid job id" }, { status: 400 });
        }

        await ensureCronJobsTable();
        const sql = getDb();

        const existingRows = (await sql`
            SELECT id FROM cron_jobs WHERE id = ${jobId}
        `) as { id: number }[];

        if (existingRows.length === 0) {
            return NextResponse.json({ error: "Cron job not found" }, { status: 404 });
        }

        // remove from vps crontab and local payload before deleting the database record
        await removeCrontabJob(jobId);
        await removeEmailJobPayload(jobId);
        await sql`DELETE FROM cron_jobs WHERE id = ${jobId}`;

        return NextResponse.json({ deletedId: jobId });
    } catch (error) {
        console.error("failed to delete cron job:", error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Failed to delete cron job" },
            { status: 500 }
        );
    }
}
