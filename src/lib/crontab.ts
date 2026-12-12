import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import type { JobStatus } from "./db";
import { sanitizeCommand } from "./cron";

const execFileAsync = promisify(execFile);

// serialize crontab reads and writes so concurrent requests never overwrite each other
let crontabQueue: Promise<void> = Promise.resolve();

function runQueued<T>(task: () => Promise<T>): Promise<T> {
    const next = crontabQueue.then(task, task);
    crontabQueue = next.then(
        () => undefined,
        () => undefined
    );
    return next;
}

function getJobMarker(id: number): string {
    return `# cron-deployer:${id}`;
}

function buildLineRegex(id: number): RegExp {
    return new RegExp(`^\\s*(?:#\\s*PAUSED\\s*#\\s*)?.*#\\s*cron-deployer:${id}\\s*$`);
}

function formatCrontabLine(
    id: number,
    cronExpression: string,
    command: string,
    status: JobStatus
): string {
    const cleanCommand = sanitizeCommand(command);
    const baseLine = `${cronExpression.trim()} ${cleanCommand} ${getJobMarker(id)}`;

    if (status === "paused") {
        return `# PAUSED # ${baseLine}`;
    }

    return baseLine;
}

// read the current user's crontab without failing if none exists yet
async function readCurrentCrontab(): Promise<string> {
    if (process.env.CRONTAB_DRY_RUN === "true") {
        return "";
    }

    try {
        const { stdout } = await execFileAsync("crontab", ["-l"]);
        return stdout;
    } catch (error) {
        const err = error as { code?: number; stderr?: string; message?: string };
        const stderr = (err.stderr || err.message || "").toLowerCase();

        // fresh linux accounts return exit code 1 with "no crontab for <user>"
        if (stderr.includes("no crontab for")) {
            return "";
        }

        throw new Error(`Failed to read VPS crontab: ${err.stderr || err.message || "unknown error"}`);
    }
}

// replace the current user's crontab atomically via stdin
async function writeCrontabContent(content: string): Promise<void> {
    if (process.env.CRONTAB_DRY_RUN === "true") {
        console.info("[CRONTAB_DRY_RUN] crontab content:\n" + content);
        return;
    }

    await new Promise<void>((resolve, reject) => {
        const child = spawn("crontab", ["-"]);
        let stderr = "";

        child.stderr.on("data", (chunk: Buffer) => {
            stderr += chunk.toString();
        });

        child.on("error", (err) => {
            reject(new Error(`Failed to run crontab: ${err.message}`));
        });

        child.on("close", (code) => {
            if (code === 0) {
                resolve();
            } else {
                reject(new Error(`crontab exited with code ${code}: ${stderr.trim()}`));
            }
        });

        child.stdin.write(content);
        child.stdin.end();
    });
}

function normalizeLines(raw: string): string[] {
    const lines = raw.replace(/\r\n/g, "\n").split("\n");

    // drop trailing empty lines so we only emit one clean newline at the end
    while (lines.length > 0 && lines[lines.length - 1] === "") {
        lines.pop();
    }

    return lines;
}

function serializeLines(lines: string[]): string {
    if (lines.length === 0) {
        return "";
    }

    return `${lines.join("\n")}\n`;
}

// add or replace a managed cron job line in the vps crontab
export async function upsertCrontabJob(
    id: number,
    cronExpression: string,
    command: string,
    status: JobStatus
): Promise<void> {
    return runQueued(async () => {
        const existing = await readCurrentCrontab();
        const lines = normalizeLines(existing);
        const matcher = buildLineRegex(id);
        const newLine = formatCrontabLine(id, cronExpression, command, status);

        const filtered = lines.filter((line) => !matcher.test(line));
        filtered.push(newLine);

        await writeCrontabContent(serializeLines(filtered));
    });
}

// pause or resume an existing managed cron job line in the vps crontab
export async function setCrontabJobStatus(
    id: number,
    cronExpression: string,
    command: string,
    status: JobStatus
): Promise<void> {
    return upsertCrontabJob(id, cronExpression, command, status);
}

// remove a managed cron job line from the vps crontab
export async function removeCrontabJob(id: number): Promise<void> {
    return runQueued(async () => {
        const existing = await readCurrentCrontab();
        const lines = normalizeLines(existing);
        const matcher = buildLineRegex(id);
        const filtered = lines.filter((line) => !matcher.test(line));

        if (filtered.length !== lines.length) {
            await writeCrontabContent(serializeLines(filtered));
        }
    });
}
