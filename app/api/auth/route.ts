import {
  createUser,
  createSession,
  validLogin,
  sessionCookie,
  revokeSession,
  failure,
} from "@/lib/server";
import { get, query } from "@/lib/local-db.mjs";
import { initializeDefaults } from "@/lib/env-settings.mjs";
import { cookies } from "next/headers";
export async function POST(request: Request) {
  try {
    await initializeDefaults();
    const { email, password } = await request.json();
    if (
      typeof email !== "string" ||
      typeof password !== "string" ||
      password.length < 8
    )
      throw Error("Enter email and password (at least 8 characters).");
    let row = get("users", { email: email.toLowerCase() });
    if (!row) {
      if (query("users").length || password !== process.env.STUDIO_PASSWORD)
        throw Error("Invalid email or password");
      createUser(email);
      row = get("users", { email: email.toLowerCase() });
    }
    if (!validLogin(email, password)) throw Error("Invalid email or password");
    return Response.json(
      { user: { id: row.id, email: row.email } },
      {
        headers: {
          "Set-Cookie": sessionCookie(createSession(row.id), request),
          "Cache-Control": "no-store",
        },
      },
    );
  } catch (e) {
    return failure(e);
  }
}
export async function DELETE() {
  const jar = await cookies();
  const token = jar.get("studio_session")?.value;
  if (token) revokeSession(token);
  return new Response(null, {
    status: 204,
    headers: {
      "Set-Cookie":
        "studio_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
    },
  });
}
