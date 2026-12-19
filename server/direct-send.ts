// What a one-to-one send carries into acceptDirectSend (server/index.ts), and the receipt it answers with.
import type { AddressingIntent } from "../shared/addressing-intent.ts";
import type { FollowUp } from "../shared/follow-up.ts";
import type { ResolvedSender, SteerQueueReason } from "../shared/wire.ts";
import type { DataContext } from "./data-context.ts";
import type { PersonAuthority } from "./host/person-authority.ts";
import type { Message } from "./store.ts";
import type { UsageTrigger } from "./usage-ledger.ts";

/** One admitted recipient, as the 202 receipt reports it. `ok` is false when that bot was refused or its answer did not finish. */
export interface AddressedTarget {
  botId: string;
  ok: boolean;
  error?: string;
  threadId?: string;
}

export interface DirectSendInput {
  botId: string;
  threadId: string;
  text: string;
  sendId?: string;
  replyTo?: Message;
  sender?: ResolvedSender;
  trigger: UsageTrigger;
  via?: "call";
  callId?: string;
  dataContext?: DataContext;
  personPresent: boolean;
  app?: { context?: string; fromApp?: Message["fromApp"]; pointed?: Message["pointed"] };
  /** Sent while the bot works: steer into the running turn, queue after it, or restart it (shared/follow-up.ts). */
  followUp?: FollowUp;
  /** Bot ids the person picked from the @ list. */
  mentions?: string[];
  /** Explicit personal recipients. Absent on older clients, which keep mention picks. */
  addressing?: AddressingIntent;
  /** Verified person. An owner or user usage trigger is not this. */
  authority?: PersonAuthority;
  /** The sender is the team's Owner or an Admin, so a typed stop may end someone else's run. */
  admin?: boolean;
}

export type DirectSendReceipt =
  | { ok: true; threadId: string; message: Message; steered?: true; addressed?: AddressedTarget[] }
  | { ok: true; queued: true; queueId: string; threadId: string; reason?: SteerQueueReason; why?: string };
