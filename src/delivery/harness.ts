// Shared with the web interface, so nothing here may load server modules.
//
// 'agent' and 'checker' are programs that the machine's operator chose. The
// studio knows what it asked for and what came back, never how they work.
export const engines = ['pi', 'claude', 'local', 'agent'] as const
export type Engine = (typeof engines)[number]
export const verifiers = ['browser', 'checker'] as const
export type Harness = Engine | (typeof verifiers)[number]
export const isEngine = (h: Harness): h is Engine => h !== 'browser' && h !== 'checker'
export const verifierOf = (engine: Engine) => (engine === 'agent' ? 'checker' : 'browser')
