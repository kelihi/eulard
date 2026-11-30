import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getUserByEmail, insertPendingRecipient, type UserRow } from "@/lib/db";
import { getShareRecipient } from "@/lib/share-recipient";
import { isOrganizationEmail, PENDING_INVITE, verifiedGoogleEmail } from "@/lib/sign-in-policy";

vi.mock("@/lib/db", () => ({ getUserByEmail: vi.fn(), insertPendingRecipient: vi.fn() }));

const email = "recipient@workspace.invalid";
const pending: UserRow = {
  id: "recipient", email, name: "Recipient", role: "user", password_hash: PENDING_INVITE,
  created_at: "", updated_at: "",
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("AUTH_GOOGLE_ALLOWED_DOMAINS", "workspace.invalid");
  vi.stubEnv("AUTH_GOOGLE_CLIENT_ID", "local-client");
  vi.stubEnv("AUTH_GOOGLE_CLIENT_SECRET", "local-fixture");
});
afterEach(() => vi.unstubAllEnvs());

describe("recipient access", () => {
  it("saves a new invitation and returns only sign-in directions", async () => {
    vi.mocked(getUserByEmail).mockResolvedValueOnce(null).mockResolvedValueOnce(pending);
    vi.mocked(insertPendingRecipient).mockResolvedValueOnce(true);
    expect(await getShareRecipient(email)).toEqual({
      recipientId: pending.id, invited: true, signInHint: expect.stringContaining("Google"),
    });
  });

  it("gives a pending external recipient the administrator path on repeat shares", async () => {
    vi.mocked(getUserByEmail).mockResolvedValueOnce(pending);
    const result = await getShareRecipient("recipient@external.invalid");
    expect(result.signInHint).toContain("administrator");
    expect(result.signInHint).not.toContain("Google");
    expect(insertPendingRecipient).not.toHaveBeenCalled();
  });

  it("leaves existing sign-in methods alone", async () => {
    vi.mocked(getUserByEmail).mockResolvedValueOnce({ ...pending, password_hash: "existing-hash" });
    expect(await getShareRecipient(email)).toEqual({ recipientId: pending.id, invited: false, signInHint: undefined });
    expect(insertPendingRecipient).not.toHaveBeenCalled();
  });
});

describe("Google sign-in", () => {
  const profile = { email, email_verified: true, hd: "workspace.invalid" };
  it("accepts a verified Workspace identity in an allowed domain", () => {
    expect(verifiedGoogleEmail(email, profile)).toBe(true);
  });
  it("uses the same case-insensitive domain membership for sharing and sign-in", () => {
    vi.stubEnv("AUTH_GOOGLE_ALLOWED_DOMAINS", "Other.invalid, Workspace.INVALID ");
    expect(verifiedGoogleEmail(email, profile)).toBe(true);
    expect(isOrganizationEmail("recipient@WORKSPACE.invalid")).toBe(true);
    expect(isOrganizationEmail("recipient@external.invalid")).toBe(false);
  });
  it("requires verified email, a matching address and an authoritative Google identity", () => {
    expect(verifiedGoogleEmail(email, { ...profile, email_verified: false })).toBe(false);
    expect(verifiedGoogleEmail(email, { ...profile, email: "other@workspace.invalid" })).toBe(false);
    expect(verifiedGoogleEmail(email, { ...profile, hd: undefined })).toBe(false);
  });
  it("respects the configured domain policy for personal Gmail accounts", () => {
    const gmail = { email: "recipient@gmail.com", email_verified: true };
    expect(verifiedGoogleEmail(gmail.email, gmail)).toBe(false);
    vi.stubEnv("AUTH_GOOGLE_ALLOWED_DOMAINS", "");
    expect(verifiedGoogleEmail(gmail.email, gmail)).toBe(true);
    expect(isOrganizationEmail(gmail.email)).toBe(false);
  });
});
