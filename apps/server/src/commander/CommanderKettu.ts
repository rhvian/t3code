// Kettu-borrowed commander mechanisms, reimplemented. Pure logic; callers supply live state.

export interface HeldWorkState {
  /** Uncommitted changes in the worktree. */
  readonly dirty: boolean;
  /** Commits ahead of upstream / not merged into the default branch. */
  readonly unpushedOrUnmerged: boolean;
  /** State could not be determined (repo unreachable, git error, unlisted). */
  readonly unknown: boolean;
}

export interface HeldWorkDecision {
  readonly keep: boolean;
  readonly reasons: ReadonlyArray<string>;
}

/** Delete a worktree only when all three checks come back clean. */
export function heldWorkDecision(state: HeldWorkState): HeldWorkDecision {
  const reasons: string[] = [];
  if (state.dirty) reasons.push("uncommitted changes");
  if (state.unpushedOrUnmerged) reasons.push("unpushed or unmerged commits");
  if (state.unknown) reasons.push("worktree state unknown");
  return { keep: reasons.length > 0, reasons };
}

export interface QuotaWindow {
  readonly usedPercent: number;
  readonly resetsAt: string | null;
  /** When the quota reading was taken (ISO). Stale readings do not pause. */
  readonly readAt: string;
}

export interface QuotaPauseDecision {
  readonly pause: boolean;
  readonly reason: string | null;
  readonly resumeAt: string | null;
}

export const QUOTA_PAUSE_THRESHOLD_PERCENT = 90;
export const QUOTA_READING_MAX_AGE_MS = 10 * 60 * 1000;

/**
 * Pause scheduled work for a model whose plan window is nearly exhausted;
 * resume at the window reset. A stale reading never pauses on its own —
 * the caller refreshes first, matching Kettu's refresh-before-deciding rule.
 */
export function quotaPauseDecision(
  window: QuotaWindow | null,
  nowMs: number,
  thresholdPercent: number = QUOTA_PAUSE_THRESHOLD_PERCENT,
): QuotaPauseDecision {
  if (window === null) return { pause: false, reason: null, resumeAt: null };
  const readMs = Date.parse(window.readAt);
  if (!Number.isFinite(readMs) || nowMs - readMs > QUOTA_READING_MAX_AGE_MS) {
    return { pause: false, reason: "quota reading stale; refresh before deciding", resumeAt: null };
  }
  if (window.usedPercent < thresholdPercent) {
    return { pause: false, reason: null, resumeAt: null };
  }
  const resetMs = window.resetsAt === null ? NaN : Date.parse(window.resetsAt);
  if (Number.isFinite(resetMs) && resetMs <= nowMs) {
    return { pause: false, reason: null, resumeAt: null };
  }
  return {
    pause: true,
    reason: `plan quota ${Math.round(window.usedPercent)}% used (threshold ${thresholdPercent}%)`,
    resumeAt: window.resetsAt,
  };
}

export type InboxStatus = "pending" | "answered" | "archived";

export interface InboxMessage {
  readonly id: string;
  readonly from: string;
  readonly kind: "report" | "question";
  readonly text: string;
  readonly status: InboxStatus;
  readonly repeats: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export const INBOX_MAX_MESSAGES = 200;

/**
 * Post to the inbox without interrupting anyone. An identical pending
 * message from the same sender collapses into a repeat count instead of
 * stacking duplicates; history is bounded, oldest archived drop first.
 */
export function inboxPost(
  messages: ReadonlyArray<InboxMessage>,
  incoming: Omit<InboxMessage, "status" | "repeats" | "updatedAt">,
): ReadonlyArray<InboxMessage> {
  const existing = messages.find(
    (message) =>
      message.status === "pending" &&
      message.from === incoming.from &&
      message.kind === incoming.kind &&
      message.text === incoming.text,
  );
  const next =
    existing === undefined
      ? [
          ...messages,
          { ...incoming, status: "pending" as const, repeats: 1, updatedAt: incoming.createdAt },
        ]
      : messages.map((message) =>
          message.id === existing.id
            ? { ...message, repeats: message.repeats + 1, updatedAt: incoming.createdAt }
            : message,
        );
  if (next.length <= INBOX_MAX_MESSAGES) return next;
  const overflow = next.length - INBOX_MAX_MESSAGES;
  let dropped = 0;
  const kept = next.filter((message) => {
    if (dropped < overflow && message.status === "archived") {
      dropped += 1;
      return false;
    }
    return true;
  });
  return kept.length <= INBOX_MAX_MESSAGES ? kept : kept.slice(kept.length - INBOX_MAX_MESSAGES);
}

export function inboxTransition(
  messages: ReadonlyArray<InboxMessage>,
  id: string,
  status: Exclude<InboxStatus, "pending">,
  nowIso: string,
): ReadonlyArray<InboxMessage> {
  return messages.map((message) =>
    message.id === id && message.status === "pending"
      ? { ...message, status, updatedAt: nowIso }
      : message,
  );
}

const READ_PATH_KEYS = ["path", "file_path", "filePath", "filename", "notebook_path"] as const;
const WRITE_TOOLS = /write|edit|create|delete|remove|move|rename|patch|apply/i;
const READ_TOOLS = /read|view|cat|open|get|list|search|grep|glob/i;

/**
 * The files a tool call will touch, split read/write, for display on the
 * approval card before the user answers. Unknown shapes yield empty lists
 * rather than guesses; shell commands are scanned for obvious path tokens.
 */
export function approvalFileList(
  toolName: string,
  input: unknown,
): { readonly reads: ReadonlyArray<string>; readonly writes: ReadonlyArray<string> } {
  const reads = new Set<string>();
  const writes = new Set<string>();
  const isWrite = WRITE_TOOLS.test(toolName);
  const isRead = !isWrite && READ_TOOLS.test(toolName);
  const record = (path: string) => {
    if (isWrite) writes.add(path);
    else if (isRead) reads.add(path);
    else reads.add(path);
  };
  const visit = (value: unknown, depth: number): void => {
    if (depth > 4 || value === null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (
        (READ_PATH_KEYS as ReadonlyArray<string>).includes(key) &&
        typeof entry === "string" &&
        entry.length > 0
      ) {
        record(entry);
      } else if (key === "command" && typeof entry === "string") {
        for (const token of entry.split(/\s+/)) {
          if (/^(\/|\.\/|\.\.\/|~\/|[A-Za-z]:\\)/.test(token)) record(token.replace(/["';]$/u, ""));
        }
      } else {
        visit(entry, depth + 1);
      }
    }
  };
  visit(input, 0);
  return { reads: [...reads], writes: [...writes] };
}

/**
 * Theme CSS must not forge trust UI (approval/login): generated text via
 * `content` can paint a fake "Allow" over a real "Deny". Strip it wherever
 * theme declarations are cleaned.
 */
export function isTrustForgingThemeProperty(property: string): boolean {
  return property.toLowerCase() === "content";
}
