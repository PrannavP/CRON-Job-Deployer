"use client";

import { useEffect, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { useRouter } from "next/navigation";
import type {
    CronJobRecord,
    JobStatus,
    JobType,
    RecurringOption,
} from "@/lib/db";
import { RECURRING_OPTIONS, SUPPORTED_TIMEZONES } from "@/lib/cron";

interface CronFormState {
    title: string;
    jobType: JobType;
    command: string;
    emailRecipient: string;
    emailSubject: string;
    emailBody: string;
    scheduleDate: string;
    scheduleTime: string;
    recurringEvery: RecurringOption;
    timezone: string;
    reason: string;
    description: string;
}

const initialForm: CronFormState = {
    title: "",
    jobType: "email",
    command: "",
    emailRecipient: "",
    emailSubject: "",
    emailBody: "",
    scheduleDate: "",
    scheduleTime: "",
    recurringEvery: "daily",
    timezone: "Asia/Kathmandu",
    reason: "",
    description: "",
};

const RECURRING_LABELS: Record<RecurringOption, string> = {
    once: "Once",
    hourly: "Hourly",
    daily: "Daily",
    weekly: "Weekly",
    monthly: "Monthly",
};

export default function DashboardPage() {
    const router = useRouter();
    const [form, setForm] = useState<CronFormState>(initialForm);
    const [jobs, setJobs] = useState<CronJobRecord[]>([]);
    const [loadingJobs, setLoadingJobs] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [busyJobId, setBusyJobId] = useState<number | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
    const [feedback, setFeedback] = useState<{
        type: "success" | "error";
        message: string;
    } | null>(null);

    // load saved cron jobs on mount
    useEffect(() => {
        let active = true;

        async function loadJobs() {
            try {
                const response = await fetch("/api/cron-jobs", {
                    cache: "no-store",
                });

                if (response.status === 401) {
                    router.push("/login");
                    return;
                }

                const data = await response.json();

                if (!response.ok) {
                    throw new Error(data.error || "Failed to load cron jobs");
                }

                if (active) {
                    setJobs(data.jobs || []);
                }
            } catch (error) {
                if (active) {
                    setFeedback({
                        type: "error",
                        message:
                            error instanceof Error
                                ? error.message
                                : "Unable to load saved cron jobs",
                    });
                }
            } finally {
                if (active) {
                    setLoadingJobs(false);
                }
            }
        }

        loadJobs();

        return () => {
            active = false;
        };
    }, [router]);

    const handleChange = (
        e: ChangeEvent<
            HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
        >
    ) => {
        setForm((prev) => ({
            ...prev,
            [e.target.name]: e.target.value,
        }));
    };

    const handleClear = () => {
        setForm(initialForm);
        setFeedback(null);
    };

    // save new cron job to neondb and vps crontab
    const handleSave = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        setSubmitting(true);
        setFeedback(null);

        try {
            const response = await fetch("/api/cron-jobs", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify(form),
            });

            if (response.status === 401) {
                router.push("/login");
                return;
            }

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || "Failed to save cron job");
            }

            setJobs((prev) => [data.job, ...prev]);
            setForm(initialForm);
            setFeedback({
                type: "success",
                message: `Saved "${data.job.title}" and updated VPS crontab.`,
            });
        } catch (error) {
            setFeedback({
                type: "error",
                message:
                    error instanceof Error
                        ? error.message
                        : "Something went wrong while saving",
            });
        } finally {
            setSubmitting(false);
        }
    };

    // stop or continue an existing cron job
    const handleToggleStatus = async (job: CronJobRecord) => {
        const nextStatus: JobStatus =
            job.status === "active" ? "paused" : "active";
        setBusyJobId(job.id);
        setFeedback(null);

        try {
            const response = await fetch(`/api/cron-jobs/${job.id}`, {
                method: "PATCH",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({ status: nextStatus }),
            });

            if (response.status === 401) {
                router.push("/login");
                return;
            }

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || "Failed to update job status");
            }

            setJobs((prev) =>
                prev.map((item) => (item.id === job.id ? data.job : item))
            );
            setFeedback({
                type: "success",
                message:
                    nextStatus === "paused"
                        ? `Stopped "${job.title}" in VPS crontab.`
                        : `Resumed "${job.title}" in VPS crontab.`,
            });
        } catch (error) {
            setFeedback({
                type: "error",
                message:
                    error instanceof Error
                        ? error.message
                        : "Unable to update job status",
            });
        } finally {
            setBusyJobId(null);
        }
    };

    // remove job from vps crontab and neondb
    const handleDelete = async (job: CronJobRecord) => {
        setBusyJobId(job.id);
        setFeedback(null);

        try {
            const response = await fetch(`/api/cron-jobs/${job.id}`, {
                method: "DELETE",
            });

            if (response.status === 401) {
                router.push("/login");
                return;
            }

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || "Failed to delete cron job");
            }

            setJobs((prev) => prev.filter((item) => item.id !== job.id));
            setConfirmDeleteId(null);
            setFeedback({
                type: "success",
                message: `Deleted "${job.title}" from database and VPS crontab.`,
            });
        } catch (error) {
            setFeedback({
                type: "error",
                message:
                    error instanceof Error
                        ? error.message
                        : "Unable to delete cron job",
            });
        } finally {
            setBusyJobId(null);
        }
    };

    const handleLogout = async () => {
        await fetch("/api/auth/logout", { method: "POST" });
        router.push("/login");
        router.refresh();
    };

    const inputClass =
        "w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-slate-900 focus:ring-2 focus:ring-slate-200";

    const labelClass = "mb-1.5 block text-sm font-medium text-slate-700";

    return (
        <main className="min-h-screen px-4 py-8 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-6xl">
                {/* header */}
                <header className="mb-8 flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
                            Cron Job Deployer
                        </h1>
                        <p className="mt-1 text-sm text-slate-500">
                            VPS timezone: Asia/Kathmandu (GMT+5:45)
                        </p>
                    </div>

                    <button
                        type="button"
                        onClick={handleLogout}
                        className="self-start rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 sm:self-auto"
                    >
                        Sign out
                    </button>
                </header>

                {feedback && (
                    <div
                        className={`mb-6 rounded-lg border px-4 py-3 text-sm ${
                            feedback.type === "success"
                                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                                : "border-red-200 bg-red-50 text-red-700"
                        }`}
                    >
                        {feedback.message}
                    </div>
                )}

                <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
                    {/* create form */}
                    <section className="lg:col-span-5">
                        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                            <h2 className="text-base font-semibold text-slate-900">
                                New Cron Job
                            </h2>
                            <p className="mt-1 mb-5 text-sm text-slate-500">
                                Save to NeonDB and deploy to VPS crontab.
                            </p>

                            <form onSubmit={handleSave} className="space-y-4">
                                <div>
                                    <label htmlFor="title" className={labelClass}>
                                        Title *
                                    </label>
                                    <input
                                        id="title"
                                        type="text"
                                        name="title"
                                        value={form.title}
                                        onChange={handleChange}
                                        placeholder="Daily database backup"
                                        className={inputClass}
                                        required
                                    />
                                </div>

                                <div>
                                    <span className={labelClass}>Job Type *</span>
                                    <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-1">
                                        <button
                                            type="button"
                                            onClick={() =>
                                                setForm((prev) => ({
                                                    ...prev,
                                                    jobType: "email",
                                                }))
                                            }
                                            className={`rounded-md px-3 py-2 text-xs font-medium transition ${
                                                form.jobType === "email"
                                                    ? "bg-white text-slate-900 shadow-xs"
                                                    : "text-slate-600 hover:text-slate-900"
                                            }`}
                                        >
                                            Reminder Email
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() =>
                                                setForm((prev) => ({
                                                    ...prev,
                                                    jobType: "command",
                                                }))
                                            }
                                            className={`rounded-md px-3 py-2 text-xs font-medium transition ${
                                                form.jobType === "command"
                                                    ? "bg-white text-slate-900 shadow-xs"
                                                    : "text-slate-600 hover:text-slate-900"
                                            }`}
                                        >
                                            Custom Command
                                        </button>
                                    </div>
                                </div>

                                {form.jobType === "email" ? (
                                    <div className="space-y-4 rounded-lg border border-slate-200 bg-slate-50/60 p-3.5">
                                        <div>
                                            <label
                                                htmlFor="emailRecipient"
                                                className={labelClass}
                                            >
                                                Recipient Email *
                                            </label>
                                            <input
                                                id="emailRecipient"
                                                type="email"
                                                name="emailRecipient"
                                                value={form.emailRecipient}
                                                onChange={handleChange}
                                                placeholder="you@gmail.com"
                                                className={inputClass}
                                                required
                                            />
                                        </div>

                                        <div>
                                            <label
                                                htmlFor="emailSubject"
                                                className={labelClass}
                                            >
                                                Email Subject *
                                            </label>
                                            <input
                                                id="emailSubject"
                                                type="text"
                                                name="emailSubject"
                                                value={form.emailSubject}
                                                onChange={handleChange}
                                                placeholder="Reminder: Pay server bill"
                                                className={inputClass}
                                                required
                                            />
                                        </div>

                                        <div>
                                            <label
                                                htmlFor="emailBody"
                                                className={labelClass}
                                            >
                                                Email Body *
                                            </label>
                                            <textarea
                                                id="emailBody"
                                                name="emailBody"
                                                value={form.emailBody}
                                                onChange={handleChange}
                                                placeholder="Write your reminder message..."
                                                rows={3}
                                                className={inputClass}
                                                required
                                            />
                                        </div>
                                    </div>
                                ) : (
                                    <div>
                                        <label htmlFor="command" className={labelClass}>
                                            Command / Script *
                                        </label>
                                        <input
                                            id="command"
                                            type="text"
                                            name="command"
                                            value={form.command}
                                            onChange={handleChange}
                                            placeholder="/usr/bin/node /var/www/backup.js"
                                            className={`${inputClass} font-mono text-xs`}
                                            required
                                        />
                                    </div>
                                )}

                                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                    <div>
                                        <label
                                            htmlFor="scheduleDate"
                                            className={labelClass}
                                        >
                                            Schedule Date *
                                        </label>
                                        <input
                                            id="scheduleDate"
                                            type="date"
                                            name="scheduleDate"
                                            value={form.scheduleDate}
                                            onChange={handleChange}
                                            className={inputClass}
                                            required
                                        />
                                    </div>

                                    <div>
                                        <label
                                            htmlFor="scheduleTime"
                                            className={labelClass}
                                        >
                                            Schedule Time *
                                        </label>
                                        <input
                                            id="scheduleTime"
                                            type="time"
                                            name="scheduleTime"
                                            value={form.scheduleTime}
                                            onChange={handleChange}
                                            className={inputClass}
                                            required
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                    <div>
                                        <label
                                            htmlFor="recurringEvery"
                                            className={labelClass}
                                        >
                                            Recurring Every *
                                        </label>
                                        <select
                                            id="recurringEvery"
                                            name="recurringEvery"
                                            value={form.recurringEvery}
                                            onChange={handleChange}
                                            className={inputClass}
                                            required
                                        >
                                            {RECURRING_OPTIONS.map((option) => (
                                                <option
                                                    key={option.value}
                                                    value={option.value}
                                                >
                                                    {option.label}
                                                </option>
                                            ))}
                                        </select>
                                    </div>

                                    <div>
                                        <label
                                            htmlFor="timezone"
                                            className={labelClass}
                                        >
                                            Timezone *
                                        </label>
                                        <select
                                            id="timezone"
                                            name="timezone"
                                            value={form.timezone}
                                            onChange={handleChange}
                                            className={inputClass}
                                            required
                                        >
                                            {SUPPORTED_TIMEZONES.map((tz) => (
                                                <option key={tz} value={tz}>
                                                    {tz}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                </div>

                                <div>
                                    <label htmlFor="reason" className={labelClass}>
                                        Reason *
                                    </label>
                                    <input
                                        id="reason"
                                        type="text"
                                        name="reason"
                                        value={form.reason}
                                        onChange={handleChange}
                                        placeholder="Why is this job needed?"
                                        className={inputClass}
                                        required
                                    />
                                </div>

                                <div>
                                    <label
                                        htmlFor="description"
                                        className={labelClass}
                                    >
                                        Description
                                    </label>
                                    <textarea
                                        id="description"
                                        name="description"
                                        value={form.description}
                                        onChange={handleChange}
                                        placeholder="Notes about what this script does..."
                                        rows={3}
                                        className={inputClass}
                                    />
                                </div>

                                <div className="flex flex-col-reverse gap-2.5 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
                                    <button
                                        type="button"
                                        onClick={handleClear}
                                        disabled={submitting}
                                        className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
                                    >
                                        Clear
                                    </button>

                                    <button
                                        type="submit"
                                        disabled={submitting}
                                        className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800 disabled:opacity-50"
                                    >
                                        {submitting ? "Saving..." : "Save & Deploy"}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </section>

                    {/* saved cron jobs list */}
                    <section className="lg:col-span-7">
                        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                            <div className="mb-5 flex items-center justify-between">
                                <div>
                                    <h2 className="text-base font-semibold text-slate-900">
                                        Saved Cron Jobs
                                    </h2>
                                    <p className="mt-0.5 text-sm text-slate-500">
                                        {jobs.length}{" "}
                                        {jobs.length === 1 ? "job" : "jobs"} stored in
                                        database
                                    </p>
                                </div>
                            </div>

                            {loadingJobs ? (
                                <p className="py-10 text-center text-sm text-slate-500">
                                    Loading cron jobs...
                                </p>
                            ) : jobs.length === 0 ? (
                                <div className="rounded-lg border border-dashed border-slate-200 py-10 text-center">
                                    <p className="text-sm text-slate-500">
                                        No cron jobs created yet.
                                    </p>
                                </div>
                            ) : (
                                <div className="space-y-4">
                                    {jobs.map((job) => {
                                        const isBusy = busyJobId === job.id;
                                        const isPaused = job.status === "paused";
                                        const isConfirmingDelete =
                                            confirmDeleteId === job.id;

                                        return (
                                            <article
                                                key={job.id}
                                                className="rounded-lg border border-slate-200 p-4 transition hover:border-slate-300"
                                            >
                                                <div className="flex flex-wrap items-start justify-between gap-2">
                                                    <div>
                                                        <div className="flex items-center gap-2.5">
                                                            <h3 className="font-medium text-slate-900">
                                                                {job.title}
                                                            </h3>
                                                            <span
                                                                className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                                                                    isPaused
                                                                        ? "bg-amber-100 text-amber-800"
                                                                        : "bg-emerald-100 text-emerald-800"
                                                                }`}
                                                            >
                                                                {isPaused
                                                                    ? "Stopped"
                                                                    : "Active"}
                                                            </span>
                                                        </div>
                                                        <p className="mt-1 text-xs text-slate-500">
                                                            {
                                                                RECURRING_LABELS[
                                                                    job.recurring_every
                                                                ]
                                                            }{" "}
                                                            · {job.schedule_date} at{" "}
                                                            {job.schedule_time.slice(
                                                                0,
                                                                5
                                                            )}{" "}
                                                            ({job.timezone})
                                                        </p>
                                                    </div>

                                                    <code className="rounded bg-slate-100 px-2 py-1 font-mono text-xs text-slate-700">
                                                        {job.cron_expression}
                                                    </code>
                                                </div>

                                                {job.job_type === "email" ? (
                                                    <div className="mt-3 space-y-1.5 rounded bg-slate-50 px-3 py-2.5 text-xs text-slate-700">
                                                        <p>
                                                            <span className="font-medium text-slate-900">
                                                                To:
                                                            </span>{" "}
                                                            {job.email_recipient}
                                                        </p>
                                                        <p>
                                                            <span className="font-medium text-slate-900">
                                                                Subject:
                                                            </span>{" "}
                                                            {job.email_subject}
                                                        </p>
                                                        <p className="whitespace-pre-line text-slate-600">
                                                            {job.email_body}
                                                        </p>
                                                    </div>
                                                ) : (
                                                    <div className="mt-3 rounded bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700 break-all">
                                                        {job.command}
                                                    </div>
                                                )}

                                                <p className="mt-3 text-sm text-slate-700">
                                                    <span className="font-medium text-slate-900">
                                                        Reason:
                                                    </span>{" "}
                                                    {job.reason}
                                                </p>

                                                {job.description && (
                                                    <p className="mt-1 text-sm text-slate-500">
                                                        {job.description}
                                                    </p>
                                                )}

                                                <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
                                                    <button
                                                        type="button"
                                                        disabled={isBusy}
                                                        onClick={() =>
                                                            handleToggleStatus(
                                                                job
                                                            )
                                                        }
                                                        className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
                                                    >
                                                        {isPaused
                                                            ? "Continue"
                                                            : "Stop"}
                                                    </button>

                                                    {isConfirmingDelete ? (
                                                        <>
                                                            <button
                                                                type="button"
                                                                disabled={isBusy}
                                                                onClick={() =>
                                                                    handleDelete(
                                                                        job
                                                                    )
                                                                }
                                                                className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-red-700 disabled:opacity-50"
                                                            >
                                                                Confirm Delete
                                                            </button>
                                                            <button
                                                                type="button"
                                                                disabled={isBusy}
                                                                onClick={() =>
                                                                    setConfirmDeleteId(
                                                                        null
                                                                    )
                                                                }
                                                                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100"
                                                            >
                                                                Cancel
                                                            </button>
                                                        </>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            disabled={isBusy}
                                                            onClick={() =>
                                                                setConfirmDeleteId(
                                                                    job.id
                                                                )
                                                            }
                                                            className="rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-600 transition hover:bg-red-50 disabled:opacity-50"
                                                        >
                                                            Delete
                                                        </button>
                                                    )}
                                                </div>
                                            </article>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </section>
                </div>
            </div>
        </main>
    );
}
