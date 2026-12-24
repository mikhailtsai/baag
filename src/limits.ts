// Bytes protect the studio's memory: a project is read and written as a whole.
// Nothing limits the number of items or links.
export const maxProjectMiB = 256
export const maxProjectBytes = maxProjectMiB * 1024 * 1024
// A request with a whole project also carries a name and a digest.
export const maxTransferBytes = maxProjectBytes - 1024 * 1024
// One browser runner checks a whole release in a single attempt. It opens a clean
// page for every check at two widths, and the page itself grows with the checks.
// Allow about twice the time measured on one core: ten minutes for 500 checks,
// fifty for 1500. At the maximum this is 2 hours 40 minutes.
export const maxChecks = 3000
const pagesMs = (checks: number) => 2 * checks * (400 + 0.4 * checks)
export const browserMs = (checks: number) => Math.max(600_000, pagesMs(checks))
// An installation can need a second check, to restore the previous copy.
export const installationMs = (checks: number) => Math.max(300_000, 2 * pagesMs(checks))
// A page with that many checks, in characters. A runner sends it in one request.
export const outputLimit = 2_500_000
// The text files of a repository build, and the same with the built site.
export const maxSourceBytes = 1_500_000
export const maxPackageBytes = 2_000_000
export const maxRunnerBytes = 8 * 1024 * 1024
export const buildable = (checks: number) => checks > 0 && checks <= maxChecks
