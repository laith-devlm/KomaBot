import { z } from "zod";

export interface TransactionalEmailSender {
  send(message: {
    to: string;
    from: { email: string; name: string };
    subject: string;
    html: string;
    text: string;
  }): Promise<void>;
}

export interface OTPEmailInput {
  email: string;
  otp: string;
  type: "sign-in" | "email-verification" | "forget-password" | "change-email";
}

export type ResendEmailOutcome =
  | { type: "accepted" }
  | { type: "definite-refusal"; status: number }
  | { type: "throttled" }
  | { type: "ambiguous"; reason: "redirect" | "server-error" | "network-error" };

export type ResendEmailMessage = ReturnType<typeof buildOTPEmail>;

const RESEND_EMAILS_URL = "https://api.resend.com/emails";
const RESEND_TIMEOUT_MS = 10_000;

const resendRecipient = z.email().max(254);

export async function sendWithResend(
  apiKey: string,
  message: ResendEmailMessage,
  fetcher: typeof fetch = fetch,
): Promise<ResendEmailOutcome> {
  if (!apiKey.trim()) throw new Error("Resend API key is required");
  if (!resendRecipient.safeParse(message.to).success) return { type: "definite-refusal", status: 400 };

  let response: Response;
  try {
    response = await fetcher(RESEND_EMAILS_URL, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: `${message.from.name} <${message.from.email}>`,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
      }),
    });
  } catch {
    return { type: "ambiguous", reason: "network-error" };
  }

  if (response.status >= 200 && response.status < 300) return { type: "accepted" };
  if (response.status === 429) return { type: "throttled" };
  if (response.status >= 300 && response.status < 400) {
    return { type: "ambiguous", reason: "redirect" };
  }
  if (response.status >= 500) return { type: "ambiguous", reason: "server-error" };
  return { type: "definite-refusal", status: response.status };
}

const SUBJECTS = {
  "sign-in": "Your KomaBot sign-in code",
  "email-verification": "Verify your KomaBot email",
  "forget-password": "Reset your KomaBot password",
  "change-email": "Confirm your KomaBot email change",
} as const satisfies Record<OTPEmailInput["type"], string>;

export function buildOTPEmail(from: string, input: OTPEmailInput) {
  const subject = SUBJECTS[input.type];
  const text = `${subject}\n\nYour one-time code is: ${input.otp}\n\nIt expires in 10 minutes. If you did not request this code, you can ignore this email.`;
  const html = `<!doctype html><html><body><h1>${subject}</h1><p>Your one-time code is:</p><p style="font-size:32px;font-weight:700;letter-spacing:0.15em">${input.otp}</p><p>It expires in 10 minutes. If you did not request this code, you can ignore this email.</p></body></html>`;
  return {
    to: input.email,
    from: { email: from, name: "KomaBot" },
    subject,
    html,
    text,
  };
}

export async function sendOTPEmail(
  sender: TransactionalEmailSender,
  from: string,
  input: OTPEmailInput,
  requestId: string,
): Promise<void> {
  try {
    await sender.send(buildOTPEmail(from, input));
  } catch {
    // Authentication responses stay enumeration-safe. Do not log the address,
    // code, provider error, message object, or any other credential material.
    console.error(JSON.stringify({ message: "transactional email send failed", requestId }));
  }
}
