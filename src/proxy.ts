import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getSessionFromRequest } from "./lib/auth";

export async function proxy(request: NextRequest) {
    const { pathname } = request.nextUrl;

    // allow auth endpoints without an existing session
    if (pathname.startsWith("/api/auth/")) {
        return NextResponse.next();
    }

    const session = await getSessionFromRequest(request);

    // redirect authenticated users away from the login page
    if (pathname === "/login") {
        if (session) {
            return NextResponse.redirect(new URL("/", request.url));
        }
        return NextResponse.next();
    }

    // reject unauthenticated api calls with 401
    if (pathname.startsWith("/api/")) {
        if (!session) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        return NextResponse.next();
    }

    // redirect unauthenticated page visits to login
    if (!session) {
        return NextResponse.redirect(new URL("/login", request.url));
    }

    return NextResponse.next();
}

export const config = {
    matcher: [
        "/((?!_next/static|_next/image|favicon.ico).*)",
    ],
};
