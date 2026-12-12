import { neon } from "@neondatabase/serverless";

export type JobStatus = "active" | "paused";
export type JobType = "command" | "email";
export type RecurringOption = "once" | "hourly" | "daily" | "weekly" | "monthly";

export interface CronJobRecord {
    id: number;
    title: string;
    job_type: JobType;
    command: string;
    email_recipient: string;
    email_subject: string;
    email_body: string;
    schedule_date: string;
    schedule_time: string;
    recurring_every: RecurringOption;
    cron_expression: string;
    timezone: string;
    reason: string;
    description: string;
    status: JobStatus;
    created_at: string;
    updated_at: string;
}

let tableInitialized = false;

// return a neon sql client using the configured database url
export function getDb() {
    const databaseUrl = process.env.DATABASE_URL;

    if (!databaseUrl) {
        throw new Error("DATABASE_URL is not configured");
    }

    return neon(databaseUrl);
}

// create or migrate the cron_jobs table on first run
export async function ensureCronJobsTable() {
    if (tableInitialized) {
        return;
    }

    const sql = getDb();

    await sql`
        CREATE TABLE IF NOT EXISTS cron_jobs (
            id SERIAL PRIMARY KEY,
            title TEXT NOT NULL,
            job_type TEXT NOT NULL DEFAULT 'command',
            command TEXT NOT NULL,
            email_recipient TEXT NOT NULL DEFAULT '',
            email_subject TEXT NOT NULL DEFAULT '',
            email_body TEXT NOT NULL DEFAULT '',
            schedule_date DATE NOT NULL,
            schedule_time TIME NOT NULL,
            recurring_every TEXT NOT NULL,
            cron_expression TEXT NOT NULL,
            timezone TEXT NOT NULL,
            reason TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'active',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    `;

    // add email columns safely if the table was created before this update
    await sql`ALTER TABLE cron_jobs ADD COLUMN IF NOT EXISTS job_type TEXT NOT NULL DEFAULT 'command'`;
    await sql`ALTER TABLE cron_jobs ADD COLUMN IF NOT EXISTS email_recipient TEXT NOT NULL DEFAULT ''`;
    await sql`ALTER TABLE cron_jobs ADD COLUMN IF NOT EXISTS email_subject TEXT NOT NULL DEFAULT ''`;
    await sql`ALTER TABLE cron_jobs ADD COLUMN IF NOT EXISTS email_body TEXT NOT NULL DEFAULT ''`;

    tableInitialized = true;
}
