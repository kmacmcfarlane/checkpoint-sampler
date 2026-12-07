import { describe, it, expect } from 'vitest'
import { formatPromptForDisplay, isJSONPrompt } from '../promptFormat'

describe('isJSONPrompt', () => {
  it.each([
    ['a minified object', '{"high_level_description":"a cat"}', true],
    ['an object with surrounding whitespace', '  {"a":1}\n', true],
    ['plain text', 'a cat on a mat', false],
    ['text starting with a brace', '{not json', false],
    ['a JSON array', '["a"]', false],
    ['empty text', '', false],
  ])('recognizes %s', (_label, text, expected) => {
    expect(isJSONPrompt(text)).toBe(expected)
  })
})

describe('formatPromptForDisplay', () => {
  it('pretty-prints a JSON prompt, keeping key order', () => {
    const text = '{"high_level_description":"psai4rt. A cat.","style_description":{"aesthetics":"surreal"}}'
    expect(formatPromptForDisplay(text)).toBe(
      '{\n  "high_level_description": "psai4rt. A cat.",\n  "style_description": {\n    "aesthetics": "surreal"\n  }\n}',
    )
  })

  it('returns plain text unchanged', () => {
    expect(formatPromptForDisplay('A misty forest.')).toBe('A misty forest.')
  })
})
