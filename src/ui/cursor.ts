// Where the pointer is, in project coordinates. Views write it, the bottom bar shows it.
type P = { x: number; y: number; z: number | null; /** Elevation the blocks are read at, where that is not z itself. */ at?: number } | null;
let fn: (p: P) => void = () => {};
export const cursor = { set: (p: P) => fn(p), listen: (f: (p: P) => void) => { fn = f; } };
