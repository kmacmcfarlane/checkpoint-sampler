import { describe, it, expect } from 'vitest'
import { parseModifiedAt, sortNewestFirst, maxModifiedAt } from '../recency'

describe('recency helpers (S-190)', () => {
  it('parses RFC3339 and rejects missing/invalid values', () => {
    expect(parseModifiedAt('2026-03-01T12:00:00Z')).toBe(Date.parse('2026-03-01T12:00:00Z'))
    expect(parseModifiedAt(undefined)).toBeNull()
    expect(parseModifiedAt('')).toBeNull()
    expect(parseModifiedAt('garbage')).toBeNull()
  })

  it('maxModifiedAt returns the newest timestamp or null', () => {
    expect(maxModifiedAt(['2026-01-01T00:00:00Z', undefined, '2026-02-01T00:00:00Z'])).toBe(
      Date.parse('2026-02-01T00:00:00Z'),
    )
    expect(maxModifiedAt([undefined])).toBeNull()
  })

  it('sorts newest first, nulls last, ties stable', () => {
    const items = [
      { n: 'none1', t: null },
      { n: 'old', t: 1 },
      { n: 'tieA', t: 5 },
      { n: 'new', t: 9 },
      { n: 'tieB', t: 5 },
      { n: 'none2', t: null },
    ]
    expect(sortNewestFirst(items, (i) => i.t).map((i) => i.n)).toEqual([
      'new', 'tieA', 'tieB', 'old', 'none1', 'none2',
    ])
  })
})
