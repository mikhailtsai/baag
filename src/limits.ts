// Bytes protect the studio's memory: a project is read and written as a whole.
// Nothing limits the number of items or links.
export const maxProjectMiB = 256
export const maxProjectBytes = maxProjectMiB * 1024 * 1024
// What tasks, findings, the scheme and the runs of a release can take beyond that, so that it can still be built.
export const reservedBytes = 8 * 1024 * 1024
// A full project can usually be moved too, and it can have grown beyond the limit by its work and
// the decisions of its owner. A request with it also carries a name and a digest.
export const maxTransferBytes = maxProjectBytes + reservedBytes
export const maxUploadBytes = maxTransferBytes + 1024 * 1024
// One request of an agent, or of a person who does not import anything.
export const maxRequestBytes = 3 * 1024 * 1024
// What one connection for preparing adds to a project in an hour.
export const maxHourlyBytes = 32 * 1024 * 1024
// No agent can use more at once, and an answer stays in memory until it was read.
export const maxAnswerBytes = 8 * 2 ** 20
