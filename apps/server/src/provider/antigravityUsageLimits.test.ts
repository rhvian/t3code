import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { makeAntigravityUsageProbe } from "./antigravityUsageLimits.ts";

describe("Antigravity usage limits", () => {
  it.layer(NodeServices.layer)((it) => {
    it.effect("never copies the OAuth token or runs `agy usage` in the self-use build", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-agy-usage-" });
        const profileDirectory = path.join(root, "profile");
        yield* fs.makeDirectory(path.join(profileDirectory, "antigravity-acp"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          path.join(profileDirectory, "antigravity-acp", "antigravity-oauth-token"),
          "instance-token",
        );

        const usage = yield* makeAntigravityUsageProbe({
          profileDirectory,
          authMethod: "oauth-personal",
          environment: { PATH: "/usr/bin:/bin" },
          executable: Effect.die("usage probing is disabled"),
        });
        const limits = yield* usage.probe;

        expect(limits.unavailable?.reason).toBe("unsupported");
        expect(yield* usage.accountEmail).toBeUndefined();
        expect(
          yield* fs.exists(
            path.join(
              profileDirectory,
              "usage-home",
              ".gemini",
              "antigravity-cli",
              "antigravity-oauth-token",
            ),
          ),
        ).toBe(false);
      }),
    );
  });
});
