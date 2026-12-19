import { describe, expect, it, vi } from "vitest";

import { buildOTPEmail, sendWithResend } from "../src/email";

const message = buildOTPEmail("noreply@example.com", {
  email: "person@example.net",
  otp: "12345678",
  type: "sign-in",
});

describe("Resend email transport", () => {
  it("sends the existing KomaBot message to the fixed endpoint with one recipient", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 202 }));

    const result = await sendWithResend("test-resend-key", message, fetcher);

    expect(result).toEqual({ type: "accepted" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("manual");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-resend-key");
    expect(JSON.parse(String(init?.body))).toEqual({
      from: "KomaBot <noreply@example.com>",
      to: ["person@example.net"],
      subject: "Your KomaBot sign-in code",
      html: message.html,
      text: message.text,
    });
  });

  it("classifies provider responses without exposing their bodies", async () => {
    const cases: Array<[number, unknown]> = [
      [200, { type: "accepted" }],
      [429, { type: "throttled" }],
      [422, { type: "definite-refusal", status: 422 }],
      [302, { type: "ambiguous", reason: "redirect" }],
      [503, { type: "ambiguous", reason: "server-error" }],
    ];

    for (const [status, expected] of cases) {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("private provider detail", { status }));
      await expect(sendWithResend("test-resend-key", message, fetcher)).resolves.toEqual(expected);
    }
  });

  it("treats fetch failures as ambiguous and rejects invalid recipients before sending", async () => {
    const failedFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error("private network detail"));
    await expect(sendWithResend("test-resend-key", message, failedFetch)).resolves.toEqual({
      type: "ambiguous",
      reason: "network-error",
    });

    const invalidFetch = vi.fn<typeof fetch>();
    await expect(sendWithResend("test-resend-key", { ...message, to: "bad recipient" }, invalidFetch))
      .resolves.toEqual({ type: "definite-refusal", status: 400 });
    expect(invalidFetch).not.toHaveBeenCalled();
  });
});
