// One browser runner checks a whole release in a single attempt.
export const maxChecks = 500
export const buildable = (checks: number) => checks > 0 && checks <= maxChecks
