import { NextRequest, NextResponse } from "next/server";
import {
    createSessionToken,
    getSessionCookieOptions,
    verifyAdminCredentials,
} from "@/lib/auth";

export async function POST(request: NextRequest) {
    try {
        const body = await request.json();
        const username = typeof body.username === "string" ? body.username.trim() : "";
        const password = typeof body.password === "string" ? body.password : "";

        if (!username || !password) {
            return NextResponse.json(
                { error: "Username and password are required" },
                { status: 400 }
            );
        }

        if (!verifyAdminCredentials(username, password)) {
            return NextResponse.json(
                { error: "Invalid username or password" },
                { status: 401 }
            );
        }

        const token = await createSessionToken(username);
        const response = NextResponse.json({ ok: true });
        response.cookies.set(getSessionCookieOptions().name, token, getSessionCookieOptions());

        return response;
    } catch (error) {
        console.error("login error:", error);
        return NextResponse.json(
            { error: "Unable to process login" },
            { status: 500 }
        );
    }
}
