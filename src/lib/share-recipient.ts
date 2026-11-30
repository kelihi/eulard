import { getUserByEmail, insertPendingRecipient } from "@/lib/db";
import { googleDomainAllowed, PENDING_INVITE } from "@/lib/sign-in-policy";
import { generateId } from "@/lib/utils";

export async function getShareRecipient(email: string) {
  let user = await getUserByEmail(email);
  let invited = false;
  if (!user) {
    invited = await insertPendingRecipient(generateId(), email);
    user = await getUserByEmail(email);
  }
  if (!user) throw new Error("Could not resolve share recipient");

  let signInHint: string | undefined;
  if (user.password_hash === PENDING_INVITE) {
    const googleAvailable = process.env.AUTH_GOOGLE_CLIENT_ID && process.env.AUTH_GOOGLE_CLIENT_SECRET && googleDomainAllowed(email);
    signInHint = googleAvailable
      ? `Ask ${email} to sign in with their Google account or contact an administrator to set up password access.`
      : `Ask ${email} to contact an administrator to set up password access.`;
  }
  return { recipientId: user.id, invited, signInHint };
}
