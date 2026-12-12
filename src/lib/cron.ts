import type { RecurringOption } from "./db";

export const SUPPORTED_TIMEZONES = [
    "Asia/Kathmandu",
    "Asia/Kolkata",
    "Asia/Dubai",
    "Asia/Singapore",
    "Europe/London",
    "America/New_York",
    "America/Los_Angeles",
    "UTC",
] as const;

export const RECURRING_OPTIONS: { value: RecurringOption; label: string }[] = [
    { value: "once", label: "Once (specific date)" },
    { value: "hourly", label: "Every Hour" },
    { value: "daily", label: "Every Day" },
    { value: "weekly", label: "Every Week" },
    { value: "monthly", label: "Every Month" },
];

interface ZonedDateParts {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    weekday: number;
}

const WEEKDAY_MAP: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
};

// extract calendar and clock fields for a utc timestamp in a given iana timezone
function getPartsInTimezone(utcMs: number, timeZone: string): ZonedDateParts {
    const formatter = new Intl.DateTimeFormat("en-US", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        weekday: "short",
        hourCycle: "h23",
    });

    const parts = formatter.formatToParts(new Date(utcMs));
    const values: Record<string, string> = {};

    for (const part of parts) {
        if (part.type !== "literal") {
            values[part.type] = part.value;
        }
    }

    const hour = Number(values.hour) === 24 ? 0 : Number(values.hour);

    return {
        year: Number(values.year),
        month: Number(values.month),
        day: Number(values.day),
        hour,
        minute: Number(values.minute),
        weekday: WEEKDAY_MAP[values.weekday] ?? 0,
    };
}

// convert a wall-clock date and time in sourceTimezone into the vps timezone
function convertToVpsTimezone(
    scheduleDate: string,
    scheduleTime: string,
    sourceTimezone: string,
    vpsTimezone: string
): ZonedDateParts {
    const [yearStr, monthStr, dayStr] = scheduleDate.split("-");
    const [hourStr, minuteStr] = scheduleTime.split(":");

    const targetUtcGuess = Date.UTC(
        Number(yearStr),
        Number(monthStr) - 1,
        Number(dayStr),
        Number(hourStr),
        Number(minuteStr),
        0
    );

    // refine the utc instant twice to handle dst transitions accurately
    let utcMs = targetUtcGuess;
    for (let i = 0; i < 2; i += 1) {
        const observed = getPartsInTimezone(utcMs, sourceTimezone);
        const observedMs = Date.UTC(
            observed.year,
            observed.month - 1,
            observed.day,
            observed.hour,
            observed.minute,
            0
        );
        utcMs += targetUtcGuess - observedMs;
    }

    return getPartsInTimezone(utcMs, vpsTimezone);
}

// validate shell command so it cannot inject extra lines into crontab
export function sanitizeCommand(rawCommand: string): string {
    const trimmed = rawCommand.trim();

    if (!trimmed) {
        throw new Error("Command is required");
    }

    if (/[\r\n\0]/.test(trimmed)) {
        throw new Error("Command must be a single line without line breaks");
    }

    return trimmed;
}

// validate iana timezone string using intl
export function isValidTimezone(timeZone: string): boolean {
    try {
        Intl.DateTimeFormat(undefined, { timeZone });
        return true;
    } catch {
        return false;
    }
}

// build a 5-field linux cron expression in the vps timezone
export function buildCronExpression(
    scheduleDate: string,
    scheduleTime: string,
    recurringEvery: RecurringOption,
    sourceTimezone: string
): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(scheduleDate)) {
        throw new Error("Invalid schedule date");
    }

    if (!/^\d{2}:\d{2}(:\d{2})?$/.test(scheduleTime)) {
        throw new Error("Invalid schedule time");
    }

    if (!isValidTimezone(sourceTimezone)) {
        throw new Error("Invalid timezone");
    }

    const vpsTimezone = process.env.VPS_TIMEZONE || "Asia/Kathmandu";
    const vpsParts = convertToVpsTimezone(
        scheduleDate,
        scheduleTime,
        sourceTimezone,
        vpsTimezone
    );

    const { minute, hour, day, month, weekday } = vpsParts;

    switch (recurringEvery) {
        case "once":
            return `${minute} ${hour} ${day} ${month} *`;
        case "hourly":
            return `${minute} * * * *`;
        case "daily":
            return `${minute} ${hour} * * *`;
        case "weekly":
            return `${minute} ${hour} * * ${weekday}`;
        case "monthly":
            return `${minute} ${hour} ${day} * *`;
        default:
            throw new Error("Unsupported recurring option");
    }
}
