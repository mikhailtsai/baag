// Bytes protect the studio's memory: a project is read and written as a whole.
// Nothing limits the number of items or links.
export const maxProjectMiB = 256
export const maxProjectBytes = maxProjectMiB * 1024 * 1024
// A request with a whole project also carries a name and a digest.
export const maxTransferBytes = maxProjectBytes - 1024 * 1024
