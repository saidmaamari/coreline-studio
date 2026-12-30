// The most valuable set of blocks that can be dug out, when a block needs others above it to go first.
// Solved exactly with Hochbaum's pseudoflow method (Operations Research 56(4), 2008), written for this app: ore blocks pay
// for the waste above them along trees, and only the trees are kept, so memory follows the blocks and not the slope rules.

export interface Rules {
  /** Fills `out` with the blocks that must go before block `v`, and gives how many there are. */
  before(v: number, out: Int32Array): number;
  /** Most that one block can need. */
  most: number;
}

/**
 * `value` holds whole numbers (see `whole`), so sums are exact. Returns 1 for each block to dig.
 * Of several answers with the same total it gives the smallest.
 */
export function maxClosure(value: Float64Array, rules: Rules, tell?: (share: number) => void): Uint8Array {
  const n = value.length, NONE = -1, DONE = n + 1;
  const parent = new Int32Array(n).fill(NONE), child = new Int32Array(n).fill(NONE), next = new Int32Array(n).fill(NONE), prev = new Int32Array(n).fill(NONE), scan = new Int32Array(n);
  /** Money on the branch to the parent, and whether it goes up: true when the block itself needs its parent. */
  const flow = new Float64Array(n), up = new Uint8Array(n), excess = Float64Array.from(value);
  const label = new Int32Array(n), count = new Int32Array(n + 2), arc = new Uint16Array(n), head = new Int32Array(n + 2).fill(NONE), queue = new Int32Array(n).fill(NONE);
  const need = new Int32Array(rules.most);
  let high = 1, rich = 0, done = 0;
  const wait = (r: number) => { const l = label[r]; queue[r] = head[l]; head[l] = r; if (l > high) high = l; };
  const cut = (v: number) => { const p = parent[v], a = prev[v], b = next[v]; if (a === NONE) child[p] = b; else next[a] = b; if (b !== NONE) prev[b] = a; parent[v] = prev[v] = next[v] = NONE; };
  const hang = (v: number, p: number) => { const c = child[p]; parent[v] = p; prev[v] = NONE; next[v] = c; if (c !== NONE) prev[c] = v; child[p] = v; };
  for (let v = n - 1; v >= 0; v--) if (value[v] > 0) { label[v] = 1; rich++; wait(v); }
  count[0] = n - rich; count[1] = rich;

  /** A tree that nothing can take money from any more: all of it is dug. */
  const finish = (r: number) => {
    let v = r;
    for (;;) {
      count[label[v]]--; label[v] = DONE; done++;
      if (child[v] !== NONE) { v = child[v]; continue; }
      while (v !== r && next[v] === NONE) v = parent[v];
      if (v === r) return;
      v = next[v];
    }
  };
  const raise = (v: number) => { count[label[v]]--; label[v]++; count[label[v]]++; arc[v] = 0; };
  /** A block that `v` needs and that is one step nearer to the waste. */
  const poorer = (v: number): number => {
    const m = rules.before(v, need), l = label[v] - 1;
    for (let i = arc[v]; i < m; i++) if (label[need[i]] === l) { arc[v] = i; return need[i]; }
    arc[v] = m;
    return NONE;
  };
  /** Hang the tree of root `r` on `w` by its block `s`, and send its money to the root there. */
  const join = (r: number, s: number, w: number) => {
    // Turn the way from s to r round.
    let v = s, to = w, f = 0, u = 1;
    for (;;) {
      const p = parent[v], f0 = flow[v], u0 = up[v];
      if (p !== NONE) cut(v);
      hang(v, to); flow[v] = f; up[v] = u;
      if (p === NONE) break;
      f = f0; u = u0 ? 0 : 1; to = v; v = p;
    }
    let e = excess[r], at = r;
    excess[r] = 0;
    while (parent[at] !== NONE && e > 0) {
      const p = parent[at];
      if (up[at]) flow[at] += e;
      else if (flow[at] >= e) flow[at] -= e;
      else { const got = flow[at]; flow[at] = 0; cut(at); excess[at] = e - got; wait(at); e = got; } // what the branch cannot carry stays behind
      at = p;
    }
    if (e > 0) { const had = excess[at]; excess[at] += e; if (had <= 0 && excess[at] > 0) wait(at); }
  };

  for (let turn = 0; ; turn++) {
    if (tell && (turn & 65535) === 0) tell(done / Math.max(1, rich));
    while (high > 0 && head[high] === NONE) high--;
    if (high === 0) {
      if (head[0] === NONE) break;
      // Waste that has become rich starts at the first step.
      let r = head[0]; head[0] = NONE;
      while (r !== NONE) { const q = queue[r]; raise(r); wait(r); r = q; }
      high = 1;
      continue;
    }
    const r = head[high]; head[high] = queue[r]; queue[r] = NONE;
    if (!count[high - 1]) { finish(r); continue; }
    // Look through the part of the tree on the same step for a block to join to.
    let v = r, w = NONE;
    const top = label[r];
    scan[r] = child[r];
    w = poorer(r);
    while (w === NONE) {
      const c = scan[v];
      if (c !== NONE) {
        scan[v] = next[c];
        if (label[c] === top) { v = c; scan[v] = child[v]; w = poorer(v); }
        continue;
      }
      // Nothing here or below: this block goes a step up.
      raise(v);
      if (v === r) break;
      v = parent[v];
    }
    if (w === NONE) wait(r); else join(r, v, w);
  }
  const out = new Uint8Array(n);
  for (let v = 0; v < n; v++) if (label[v] === DONE) out[v] = 1;
  return out;
}

/** Values as whole numbers small enough that any sum of them is exact. */
export function whole(v: Float64Array): Float64Array {
  let s = 0;
  for (const q of v) s += Math.abs(q);
  const k = s > 0 ? Math.min(100, 2 ** 51 / s) : 1;
  return v.map((q) => Math.round(q * k));
}
