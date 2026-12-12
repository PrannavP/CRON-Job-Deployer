import { cookies } from "next/headers";
import type { NextRequest } from "next/server";

export const SESSION_COOKIE_NAME = "cron_deployer_session";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

interface SessionPayload {
    username: string;
    exp: number;
}

// encode utf-8 text into a uint8array backed by ArrayBuffer for web crypto
function encodeText(value: string): Uint8Array<ArrayBuffer> {
    const encoded = new TextEncoder().encode(value);
    const buffer = new ArrayBuffer(encoded.byteLength);
    const copy = new Uint8Array(buffer);
    copy.set(encoded);
    return copy;
}

// convert raw bytes into url-safe base64 without padding
function toBase64Url(bytes: Uint8Array): string {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// decode url-safe base64 back into raw bytes backed by ArrayBuffer
function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
    const binary = atob(padded);
    const buffer = new ArrayBuffer(binary.length);
    const bytes = new Uint8Array(buffer);

    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }

    return bytes;
}

// import the hmac signing key from AUTH_SECRET
async function getSigningKey(): Promise<CryptoKey> {
    const secret = process.env.AUTH_SECRET;

    if (!secret || secret.length < 16) {
        throw new Error("AUTH_SECRET must be set and at least 16 characters long");
    }

    return crypto.subtle.importKey(
        "raw",
        encodeText(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign", "verify"]
    );
}

// constant-time string comparison to avoid timing leaks on credentials
function safeStringEqual(a: string, b: string): boolean {
    const aBytes = encodeText(a);
    const bBytes = encodeText(b);

    if (aBytes.length !== bBytes.length) {
        return false;
    }

    let diff = 0;
    for (let i = 0; i < aBytes.length; i += 1) {
        diff |= aBytes[i] ^ bBytes[i];
    }

    return diff === 0;
}

// verify username and password against configured admin credentials
export function verifyAdminCredentials(username: string, password: string): boolean {
    const expectedUsername = process.env.ADMIN_USERNAME;
    const expectedPassword = process.env.ADMIN_PASSWORD;

    if (!expectedUsername || !expectedPassword) {
        throw new Error("ADMIN_USERNAME and ADMIN_PASSWORD must be configured");
    }

    const userMatch = safeStringEqual(username, expectedUsername);
    const passMatch = safeStringEqual(password, expectedPassword);

    return userMatch && passMatch;
}

// create a signed session token for the authenticated user
export async function createSessionToken(username: string): Promise<string> {
    const payload: SessionPayload = {
        username,
        exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS,
    };

    const encodedPayload = toBase64Url(encodeText(JSON.stringify(payload)));
    const key = await getSigningKey();
    const signature = await crypto.subtle.sign("HMAC", key, encodeText(encodedPayload));

    return `${encodedPayload}.${toBase64Url(new Uint8Array(signature))}`;
}

// validate signature and expiration of a session token
export async function verifySessionToken(token: string | undefined): Promise<SessionPayload | null> {
    if (!token) {
        return null;
    }

    const parts = token.split(".");
    if (parts.length !== 2) {
        return null;
    }

    const [encodedPayload, encodedSignature] = parts;

    try {
        const key = await getSigningKey();
        const isValid = await crypto.subtle.verify(
            "HMAC",
            key,
            fromBase64Url(encodedSignature),
            encodeText(encodedPayload)
        );

        if (!isValid) {
            return null;
        }

        const payloadJson = new TextDecoder().decode(fromBase64Url(encodedPayload));
        const payload = JSON.parse(payloadJson) as SessionPayload;

        if (!payload.username || typeof payload.exp !== "number") {
            return null;
        }

        if (payload.exp < Math.floor(Date.now() / 1000)) {
            return null;
        }

        return payload;
    } catch {
        return null;
    }
}

// read and verify the session from an incoming request
export async function getSessionFromRequest(request: NextRequest): Promise<SessionPayload | null> {
    const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    return verifySessionToken(token);
}

// read and verify the session from next/headers cookies in server handlers
export async function getSessionFromCookies(): Promise<SessionPayload | null> {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    return verifySessionToken(token);
}

export function getSessionCookieOptions() {
    return {
        name: SESSION_COOKIE_NAME,
        httpOnly: true,
        sameSite: "lax" as const,
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: SESSION_MAX_AGE_SECONDS,
    };
}
