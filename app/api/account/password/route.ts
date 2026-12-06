import { failure, hashPassword, validLogin } from "@/lib/server";
import { db, query } from "@/lib/local-db.mjs";
import { initializeDefaults } from "@/lib/env-settings.mjs";
export async function POST(request: Request) {
  try {
    await initializeDefaults();
    const body = await request.json();
    const currentPassword = body?.currentPassword;
    const newPassword = body?.newPassword;
    if (typeof currentPassword !== "string" || !currentPassword)
      throw Error("Enter your current password.");
    if (typeof newPassword !== "string" || newPassword.length < 8)
      throw Error("Choose a new password with at least 8 characters.");
    const users = query("users");
    const user = users.find((user) => validLogin(user.email, currentPassword));
    if (!user) throw Error("Your current password is incorrect.");
    db.prepare("UPDATE users SET password=? WHERE id=?").run(
      hashPassword(newPassword),
      user.id,
    );
    return Response.json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
