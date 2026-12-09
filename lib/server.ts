import { cookies } from "next/headers";
import { createHash, randomBytes, randomUUID, scryptSync } from "node:crypto";
import {
  db,
  query,
  get,
  insert,
  update,
  remove,
  enqueue,
  enqueueComparison,
  retryRender,
  deleteQueuedJob,
  claim,
  followup,
} from "./local-db.mjs";
const secret = () => process.env.STUDIO_PASSWORD || "";
export function hashPassword(password: string) {
  return scryptSync(
    password,
    process.env.STUDIO_AUTH_SALT || secret(),
    32,
  ).toString("hex");
}
export async function context(request?: Request) {
  const jar = await cookies();
  const token = jar.get("studio_session")?.value;
  if (!token) throw Error("Unauthorized");
  const digest = createHash("sha256").update(token).digest("hex");
  const session = db
    .prepare(
      "SELECT user_id FROM sessions WHERE token_hash=? AND expires_at>? LIMIT 1",
    )
    .get(digest, Date.now()) as { user_id: string } | undefined;
  // Accept existing user-id cookies once so currently signed-in users survive
  // the session migration. New sign-ins receive opaque, revocable tokens.
  const user = session
    ? get("users", { id: session.user_id })
    : get("users", { id: token });
  if (!user) throw Error("Unauthorized");
  return {
    db: {
      query,
      get,
      insert,
      update,
      remove,
      enqueue,
      enqueueComparison,
      retryRender,
      deleteQueuedJob,
      claim,
      followup,
    },
    user,
  };
}
export function failure(e: unknown) {
  const message = e instanceof Error ? e.message : "Request failed";
  return Response.json(
    { error: message },
    { status: message === "Unauthorized" ? 401 : 400 },
  );
}
export function validLogin(email: string, password: string) {
  return (
    !!secret() &&
    !!get("users", {
      email: email.toLowerCase(),
      password: hashPassword(password),
    })
  );
}
export function createUser(email: string) {
  const id = randomUUID();
  insert("users", {
    id,
    email: email.toLowerCase(),
    password: hashPassword(secret()),
  });
  return id;
}
export function createSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000;
  db.prepare("DELETE FROM sessions WHERE expires_at<=?").run(Date.now());
  db.prepare(
    "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)",
  ).run(createHash("sha256").update(token).digest("hex"), userId, expiresAt);
  return token;
}
export function revokeSession(token: string) {
  db.prepare("DELETE FROM sessions WHERE token_hash=?").run(
    createHash("sha256").update(token).digest("hex"),
  );
}
export function sessionCookie(token: string, request?: Request) {
  const forwarded = request?.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim();
  const secure = forwarded
    ? forwarded === "https"
    : request?.url.startsWith("https://");
  return `studio_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${secure ? "; Secure" : ""}`;
}
