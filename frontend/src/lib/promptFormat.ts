/**
 * Whether a prompt is a JSON object: a structured caption, as Ideogram 4 uses,
 * rather than plain text (S-181). Mirrors the backend's model.IsJSONPrompt.
 */
export function isJSONPrompt(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{')) return false
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
  } catch {
    return false
  }
}

/**
 * Prompt text for display: a JSON-object prompt is pretty-printed with
 * two-space indentation, keeping key order; plain text is returned unchanged.
 */
export function formatPromptForDisplay(text: string): string {
  if (!isJSONPrompt(text)) return text
  return JSON.stringify(JSON.parse(text.trim()), null, 2)
}
