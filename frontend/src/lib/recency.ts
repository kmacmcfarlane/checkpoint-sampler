/**
 * S-190: recency helpers for sorting training-run dropdowns newest first.
 */

/** Parse an RFC3339 timestamp to epoch ms; undefined/invalid yields NaN-free null. */
export function parseModifiedAt(value: string | undefined | null): number | null {
  if (!value) return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

/**
 * Return a new array sorted newest first by the given time accessor (epoch ms or
 * null). Items with a null time sort last. The sort is stable: ties (including
 * all-null) keep their input order.
 */
export function sortNewestFirst<T>(items: readonly T[], getTime: (item: T) => number | null): T[] {
  return items
    .map((item, index) => ({ item, index, time: getTime(item) }))
    .sort((a, b) => {
      if (a.time === null && b.time === null) return a.index - b.index
      if (a.time === null) return 1
      if (b.time === null) return -1
      if (a.time !== b.time) return b.time - a.time
      return a.index - b.index
    })
    .map((e) => e.item)
}

/** Newest (max) parsed time among the given timestamps, or null when none parse. */
export function maxModifiedAt(values: ReadonlyArray<string | undefined | null>): number | null {
  let max: number | null = null
  for (const v of values) {
    const ms = parseModifiedAt(v)
    if (ms !== null && (max === null || ms > max)) max = ms
  }
  return max
}
