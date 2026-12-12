import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getEmailJobsDir(): string {
    return path.join(process.cwd(), "data", "email-jobs");
}

function getEmailJobFilePath(id: number): string {
    return path.join(getEmailJobsDir(), `${id}.eml`);
}

export function getSendReminderScriptPath(): string {
    const customDir = process.env.VPS_SCRIPTS_DIR?.trim();
    if (customDir) {
        return path.posix.join(customDir.replace(/\/+$/, ""), "send-reminder.sh");
    }

    return path.join(process.cwd(), "scripts", "send-reminder.sh");
}

// validate recipient, subject, and body to prevent email header injection
export function validateEmailFields(
    rawRecipient: string,
    rawSubject: string,
    rawBody: string
): { recipient: string; subject: string; body: string } {
    const recipient = rawRecipient.trim();
    const subject = rawSubject.trim();
    const body = rawBody.trim();

    if (!recipient || /[\r\n]/.test(recipient) || !EMAIL_REGEX.test(recipient)) {
        throw new Error("Please enter a valid recipient email address");
    }

    if (!subject || /[\r\n]/.test(subject)) {
        throw new Error("Email subject is required and must be a single line");
    }

    if (!body) {
        throw new Error("Email body is required");
    }

    return { recipient, subject, body };
}

// build the crontab command that invokes the reminder bash script for this job
export function buildEmailCronCommand(id: number): string {
    const scriptPath = getSendReminderScriptPath();
    const emlPath = getEmailJobFilePath(id);
    return `/bin/bash "${scriptPath}" "${emlPath}"`;
}

// write the rfc-2822 email payload file read by scripts/send-reminder.sh
export async function writeEmailJobPayload(
    id: number,
    recipient: string,
    subject: string,
    body: string
): Promise<string> {
    const dir = getEmailJobsDir();
    await mkdir(dir, { recursive: true });

    const emlPath = getEmailJobFilePath(id);
    const normalizedBody = body.replace(/\r\n/g, "\n");
    const content = [
        `To: ${recipient}`,
        `Subject: ${subject}`,
        "Content-Type: text/plain; charset=UTF-8",
        "",
        normalizedBody,
        "",
    ].join("\n");

    await writeFile(emlPath, content, { encoding: "utf8" });

    return buildEmailCronCommand(id);
}

// remove the email payload file when a job is deleted or rolled back
export async function removeEmailJobPayload(id: number): Promise<void> {
    try {
        await unlink(getEmailJobFilePath(id));
    } catch (error) {
        const err = error as { code?: string };
        if (err.code !== "ENOENT") {
            throw error;
        }
    }
}
