import type { AntigravitySettings } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";

import { makeUnavailableUsageLimits } from "@t3tools/provider-core/server/usageLimits";

import type { AntigravityInstallationError } from "./AntigravityInstallation.ts";

// Self-use build: the usage probe is disabled so T3 never copies the
// instance's Antigravity OAuth token or runs `agy usage` for a quota display.
export const makeAntigravityUsageProbe = Effect.fn("makeAntigravityUsageProbe")(function* (input: {
  readonly profileDirectory: string;
  readonly authMethod: AntigravitySettings["authMethod"];
  readonly environment: NodeJS.ProcessEnv;
  /** The executable sessions use, held for the duration of the read. */
  readonly executable: Effect.Effect<
    { readonly executablePath: string; readonly version: string | null },
    AntigravityInstallationError,
    Scope.Scope
  >;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const usageTokenPath = path.join(
    input.profileDirectory,
    "usage-home",
    ".gemini",
    "antigravity-cli",
    "antigravity-oauth-token",
  );

  return {
    probe: Effect.map(DateTime.now, (now) =>
      makeUnavailableUsageLimits({
        checkedAt: DateTime.formatIso(now),
        reason: "unsupported",
      }),
    ),
    // Never read the token file for the account email either.
    accountEmail: Effect.undefined,
    // Sign-out removes any credential an earlier build copied for usage reads.
    clear: fs.remove(usageTokenPath, { force: true }).pipe(Effect.ignore),
  };
});
