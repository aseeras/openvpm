export const AGENT_INSTRUCTION_MAX_LENGTH = 2000;

export function isAgentInstructionValid(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed.length > 0 && trimmed.length <= AGENT_INSTRUCTION_MAX_LENGTH
  );
}

/** About 1 MB of JPEG: a glasses photo shrunk to 1280 px is well under it. */
export const AGENT_PHOTO_MAX_BASE64 = 1_400_000;

/** Base64 text of a JPEG (starts with FF D8 FF, which encodes as "/9j/"). */
export function isBase64Jpeg(value: string): boolean {
  return value.startsWith("/9j/") && /^[A-Za-z0-9+/]+={0,2}$/.test(value);
}
