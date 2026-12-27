let maskedWordsSetting: string | undefined;
let maskedWordsPattern: RegExp | undefined;

const secretPatterns: ReadonlyArray<RegExp> = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:sk|rk|pk)-[A-Za-z0-9_-]{16,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/gi,
  /\b(api[_-]?key|access[_-]?token|auth[_-]?token|password|passwd|secret|token)\s*[:=]\s*[^\s,;]+/gi,
];

export function hasSecretShape(text: string): boolean {
  return secretPatterns.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(text);
  });
}

export function redactCommanderText(text: string): string {
  let redacted = text;
  for (const pattern of secretPatterns) {
    pattern.lastIndex = 0;
    redacted = redacted.replace(pattern, (match, label: string | undefined) =>
      label === undefined ? "[redacted]" : `${label}=[redacted]`,
    );
  }
  const setting = process.env.T3CODE_COMMANDER_MASKED_WORDS;
  if (setting !== maskedWordsSetting) {
    maskedWordsSetting = setting;
    const words = (setting ?? "")
      .split(",")
      .map((word) => word.trim())
      .filter(Boolean)
      .sort((left, right) => right.length - left.length)
      .map((word) => RegExp.escape(word));
    const wordCharacter = "[\\p{L}\\p{N}\\p{M}_]";
    maskedWordsPattern =
      words.length === 0
        ? undefined
        : new RegExp(
            `\\[redacted\\]|(?<!${wordCharacter})(?:${words.join("|")})(?!${wordCharacter})`,
            "giu",
          );
  }
  return maskedWordsPattern === undefined
    ? redacted
    : redacted.replace(maskedWordsPattern, "[redacted]");
}

export function redactCommanderStrings(
  values: ReadonlyArray<string> | undefined,
): ReadonlyArray<string> {
  return (values ?? []).map(redactCommanderText);
}
