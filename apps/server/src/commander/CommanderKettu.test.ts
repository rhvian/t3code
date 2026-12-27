import { describe, expect, it, vi } from "vite-plus/test";

import { redactCommanderText } from "./CommanderSecrets.ts";

import {
  approvalFileList,
  heldWorkDecision,
  inboxPost,
  inboxTransition,
  isTrustForgingThemeProperty,
  quotaPauseDecision,
  type InboxMessage,
} from "./CommanderKettu.ts";

describe("heldWorkDecision", () => {
  it("removes only when all three checks are clean", () => {
    expect(heldWorkDecision({ dirty: false, unpushedOrUnmerged: false, unknown: false })).toEqual({
      keep: false,
      reasons: [],
    });
  });
  it("keeps on any held state", () => {
    expect(heldWorkDecision({ dirty: true, unpushedOrUnmerged: false, unknown: false }).keep).toBe(
      true,
    );
    expect(heldWorkDecision({ dirty: false, unpushedOrUnmerged: true, unknown: false }).keep).toBe(
      true,
    );
    expect(heldWorkDecision({ dirty: false, unpushedOrUnmerged: false, unknown: true }).keep).toBe(
      true,
    );
  });
});

describe("quotaPauseDecision", () => {
  const now = Date.parse("2026-12-25T12:00:00Z");
  it("pauses near the limit until reset", () => {
    const decision = quotaPauseDecision(
      { usedPercent: 95, resetsAt: "2026-12-25T17:00:00Z", readAt: "2026-12-25T11:59:00Z" },
      now,
    );
    expect(decision.pause).toBe(true);
    expect(decision.resumeAt).toBe("2026-12-25T17:00:00Z");
  });
  it("does not pause below threshold, after reset, or on stale readings", () => {
    expect(
      quotaPauseDecision({ usedPercent: 50, resetsAt: null, readAt: "2026-12-25T11:59:00Z" }, now)
        .pause,
    ).toBe(false);
    expect(
      quotaPauseDecision(
        { usedPercent: 99, resetsAt: "2026-12-25T11:00:00Z", readAt: "2026-12-25T11:59:00Z" },
        now,
      ).pause,
    ).toBe(false);
    expect(
      quotaPauseDecision({ usedPercent: 99, resetsAt: null, readAt: "2026-12-25T11:00:00Z" }, now)
        .pause,
    ).toBe(false);
    expect(quotaPauseDecision(null, now).pause).toBe(false);
  });
});

describe("agent inbox", () => {
  const base: Omit<InboxMessage, "status" | "repeats" | "updatedAt"> = {
    id: "m1",
    from: "worker-1",
    kind: "question",
    text: "Which branch?",
    createdAt: "2026-12-25T12:00:00Z",
  };
  it("collapses repeats and transitions pending only", () => {
    let messages = inboxPost([], base);
    messages = inboxPost(messages, { ...base, id: "m2", createdAt: "2026-12-25T12:01:00Z" });
    expect(messages).toHaveLength(1);
    expect(messages[0]?.repeats).toBe(2);
    messages = inboxTransition(messages, "m1", "answered", "2026-12-25T12:02:00Z");
    expect(messages[0]?.status).toBe("answered");
    messages = inboxTransition(messages, "m1", "archived", "2026-12-25T12:03:00Z");
    expect(messages[0]?.status).toBe("answered");
  });
});

describe("approvalFileList", () => {
  it("splits reads and writes by tool", () => {
    expect(approvalFileList("Read", { file_path: "/a/b.ts" })).toEqual({
      reads: ["/a/b.ts"],
      writes: [],
    });
    expect(approvalFileList("Write", { file_path: "/a/c.ts", content: "x" })).toEqual({
      reads: [],
      writes: ["/a/c.ts"],
    });
    expect(approvalFileList("Bash", { command: "cat /etc/hosts && ls ./src" }).reads).toEqual([
      "/etc/hosts",
      "./src",
    ]);
  });
});

describe("theme trust boundary", () => {
  it("flags content as trust-forging", () => {
    expect(isTrustForgingThemeProperty("content")).toBe(true);
    expect(isTrustForgingThemeProperty("color")).toBe(false);
  });
});

it("masks configured words at Unicode word boundaries and treats punctuation literally", () => {
  vi.stubEnv("T3CODE_COMMANDER_MASKED_WORDS", " cat, a.b, 密钥, ");
  try {
    expect(
      redactCommanderText("CAT, cat! cats bobcat _cat cat2 caféCat 猫密钥 密钥。 (a.b) axb"),
    ).toBe(
      "[redacted], [redacted]! cats bobcat _cat cat2 caféCat 猫密钥 [redacted]。 ([redacted]) axb",
    );
  } finally {
    vi.unstubAllEnvs();
  }
});
