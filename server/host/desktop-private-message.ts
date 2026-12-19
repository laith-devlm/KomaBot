import type { BrowserCleanupWireRequest } from "../browser-lifecycle-cleanup.ts";
import type { LoginHandoffResult } from "../login-handoff.ts";

export type DesktopPrivateMessage<WireBot> = BrowserCleanupWireRequest | LoginHandoffResult | {
  type: "komabot:browser-control";
  botId: string;
  held: true;
} | {
  type: "komabot:phone-secret-save";
  requestId: string;
  target: string;
  value: string;
} | {
  type: "approval-trusted-mode-result" | "approval-trusted-mode-commit-result";
  requestId: string;
  ok: boolean;
  bot?: WireBot;
  error?: string;
} | {
  type: "approval-trusted-mode-confirm-result";
  requestId: string;
  ok: boolean;
  error?: string;
} | {
  type: "approval-trusted-mode-activate-result" | "approval-trusted-mode-finalize-result";
  requestId: string;
  ok: boolean;
  error?: string;
};
