import { NextRequest, NextResponse } from "next/server";
import { getSessionFromCookies } from "@/lib/auth";
import { buildCronExpression, sanitizeCommand } from "@/lib/cron";
import { removeCrontabJob, upsertCrontabJob } from "@/lib/crontab";
import {
    ensureCronJobsTable,
    getDb,
    type CronJobRecord,
    type JobType,
    type RecurringOption,
} from "@/lib/db";
import {
    removeEmailJobPayload,
    validateEmailFields,
    writeEmailJobPayload,
} from "@/lib/email-jobs";

const VALID_RECURRING = new Set<RecurringOption>([
    "once",
    "hourly",
    "daily",
    "weekly",
    "monthly",
]);

const VALID_JOB_TYPES = new Set<JobType>(["command", "email"]);

export async function GET() {
    try {
        const session = await getSessionFromCookies();
        if (!session) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        await ensureCronJobsTable();
        const sql = getDb();

        const rows = (await sql`
            SELECT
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
            FROM cron_jobs
            ORDER BY created_at DESC, id DESC
        `) as CronJobRecord[];

        return NextResponse.json({ jobs: rows });
    } catch (error) {
        console.error("failed to list cron jobs:", error);
        return NextResponse.json(
            { error: "Failed to load cron jobs" },
            { status: 500 }
        );
    }
}

export async function POST(request: NextRequest) {
    let insertedId: number | null = null;

    try {
        const session = await getSessionFromCookies();
        if (!session) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const body = await request.json();

        const title = typeof body.title === "string" ? body.title.trim() : "";
        const jobType = typeof body.jobType === "string"
            ? (body.jobType.trim() as JobType)
            : "command";
        const rawCommand = typeof body.command === "string" ? body.command : "";
        const rawRecipient = typeof body.emailRecipient === "string" ? body.emailRecipient : "";
        const rawSubject = typeof body.emailSubject === "string" ? body.emailSubject : "";
        const rawBody = typeof body.emailBody === "string" ? body.emailBody : "";
        const scheduleDate = typeof body.scheduleDate === "string" ? body.scheduleDate.trim() : "";
        const scheduleTime = typeof body.scheduleTime === "string" ? body.scheduleTime.trim() : "";
        const recurringEvery = typeof body.recurringEvery === "string"
            ? (body.recurringEvery.trim() as RecurringOption)
            : "daily";
        const timezone = typeof body.timezone === "string" ? body.timezone.trim() : "";
        const reason = typeof body.reason === "string" ? body.reason.trim() : "";
        const description = typeof body.description === "string" ? body.description.trim() : "";

        if (!title || !scheduleDate || !scheduleTime || !timezone || !reason) {
            return NextResponse.json(
                { error: "Please fill in all required fields" },
                { status: 400 }
            );
        }

        if (!VALID_JOB_TYPES.has(jobType)) {
            return NextResponse.json(
                { error: "Invalid job type" },
                { status: 400 }
            );
        }

        if (!VALID_RECURRING.has(recurringEvery)) {
            return NextResponse.json(
                { error: "Invalid recurring option" },
                { status: 400 }
            );
        }

        let command = "";
        let emailRecipient = "";
        let emailSubject = "";
        let emailBody = "";

        if (jobType === "email") {
            const validated = validateEmailFields(rawRecipient, rawSubject, rawBody);
            emailRecipient = validated.recipient;
            emailSubject = validated.subject;
            emailBody = validated.body;
        } else {
            command = sanitizeCommand(rawCommand);
        }

        const cronExpression = buildCronExpression(
            scheduleDate,
            scheduleTime,
            recurringEvery,
            timezone
        );

        await ensureCronJobsTable();
        const sql = getDb();

        const inserted = (await sql`
            INSERT INTO cron_jobs (
                title,
                job_type,
                command,
                email_recipient,
                email_subject,
                email_body,
                schedule_date,
                schedule_time,
                recurring_every,
                cron_expression,
                timezone,
                reason,
                description,
                status
            )
            VALUES (
                ${title},
                ${jobType},
                ${command},
                ${emailRecipient},
                ${emailSubject},
                ${emailBody},
                ${scheduleDate},
                ${scheduleTime},
                ${recurringEvery},
                ${cronExpression},
                ${timezone},
                ${reason},
                ${description},
                'active'
            )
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

        let job = inserted[0];
        insertedId = job.id;

        if (jobType === "email") {
            // generate the local .eml payload and store the exact bash command
            command = await writeEmailJobPayload(
                job.id,
                emailRecipient,
                emailSubject,
                emailBody
            );

            const updated = (await sql`
                UPDATE cron_jobs
                SET command = ${command}, updated_at = NOW()
                WHERE id = ${job.id}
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

            job = updated[0];
        }

        // write to vps crontab after saving so we have the stable database id
        await upsertCrontabJob(job.id, job.cron_expression, job.command, "active");

        return NextResponse.json({ job }, { status: 201 });
    } catch (error) {
        // roll back database row and email payload if writing to vps crontab failed
        if (insertedId !== null) {
            try {
                const sql = getDb();
                await sql`DELETE FROM cron_jobs WHERE id = ${insertedId}`;
                await removeEmailJobPayload(insertedId);
                await removeCrontabJob(insertedId);
            } catch (rollbackError) {
                console.error("rollback failed:", rollbackError);
            }
        }

        const message = error instanceof Error ? error.message : "Failed to save cron job";
        const isValidation =
            message.includes("required") ||
            message.includes("Invalid") ||
            message.includes("valid recipient") ||
            message.includes("line breaks") ||
            message.includes("single line") ||
            message.includes("Unsupported");

        console.error("failed to create cron job:", error);
        return NextResponse.json(
            { error: message },
            { status: isValidation ? 400 : 500 }
        );
    }
}
