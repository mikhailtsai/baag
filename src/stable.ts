// The compact store orders object fields differently from a fresh graph.
// Preserve array order and make object order irrelevant to the signed scope.
export function stableJson(value: unknown) {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((key) => [key, v[key]]),
        )
      : v,
  )
}
