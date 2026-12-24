// A specification of a whole business is large: one snapshot holds every area at once.
export const maxItems = 5000
// A role or a team goal links every step or process it takes part in.
export const maxLinks = 500
// One browser runner checks a whole release in a single attempt.
export const maxChecks = 500
export const buildable = (checks: number) => checks > 0 && checks <= maxChecks
