// The picture on the home screen: a block of ground with a pit, its rock layers and drill cores, drawn from numbers.
type P3 = [number, number, number];
const S = 23, N = 10, DEEP = 7.2;
const at = ([x, y, z]: P3) => `${(270 + (x - y) * 0.866 * S).toFixed(1)} ${(92 + (x + y) * 0.5 * S - z * S).toFixed(1)}`;
const path = (pts: P3[], close = false) => `M${pts.map(at).join('L')}${close ? 'z' : ''}`;
const steps = (n: number) => Array.from({ length: n + 1 }, (_, i) => i / n);

/** Rolling ground, and rock contacts that follow it less and less with depth. */
const ground = (x: number, y: number) => 0.32 * Math.sin(x * 0.62 + 0.6) + 0.26 * Math.cos(y * 0.7 + 0.4);
const contact = (k: number, x: number, y: number) => (k === 0 ? ground(x, y) : k === 4 ? -DEEP : -[0, 1.2, 3.1, 5.2][k] + ground(x, y) * 0.5 + 0.35 * Math.sin(x * 0.5 - y * 0.42 + k));

const FACES: ((t: number) => [number, number])[] = [(t) => [t * N, N], (t) => [N, N - t * N]];
/** Centre of the ore on a face: a lens dipping to one side. */
const ORE = { x: 5.2, y: 5.2, dip: -0.42 };

const RAMP = ['#3567d6', '#2fa3dc', '#3fc48a', '#f2cf3e', '#ee7d33', '#d63a4a'];
const HOLES: { x: number; y: number; dx: number; len: number; hot: number }[] = [
  { x: 2.6, y: 3.2, dx: 0.12, len: 6.4, hot: 0.78 }, { x: 5, y: 2.2, dx: 0.1, len: 7.4, hot: 0.62 }, { x: 7.6, y: 3, dx: 0.1, len: 6, hot: 0.5 },
  { x: 2.4, y: 6.4, dx: 0.12, len: 6.8, hot: 0.7 }, { x: 5.4, y: 7.6, dx: 0.1, len: 6.2, hot: 0.55 }, { x: 8.2, y: 6.6, dx: 0.1, len: 5.4, hot: 0.4 },
];

export function heroArt(): SVGSVGElement {
  let o = '';
  FACES.forEach((f, side) => {
    for (let k = 0; k < 4; k++) {
      const top = steps(28).map((t): P3 => { const [x, y] = f(t); return [x, y, contact(k, x, y)]; }), low = steps(28).map((t): P3 => { const [x, y] = f(t); return [x, y, contact(k + 1, x, y)]; }).reverse();
      o += `<path d="${path([...top, ...low], true)}" style="fill:var(--hero-${k + 1})"/>`;
      if (side) o += `<path d="${path([...top, ...low], true)}" fill="#000" opacity=".16"/>`;
      if (k) o += `<path d="${path(top)}" fill="none" style="stroke:var(--hero-edge)" stroke-width="1" opacity=".55"/>`;
    }
  });
  // Ore where it meets the two faces
  const lens = (w: number, side: number) => steps(36).map((t): P3 => { const a = t * Math.PI * 2, u = Math.cos(a) * w * 3.1, v = Math.sin(a) * w * 0.75; return side ? [N, ORE.y + u, -3.6 + u * -ORE.dip + v] : [ORE.x + u, N, -3.6 + u * ORE.dip + v]; });
  for (const side of [0, 1]) for (const [w, c] of [[1, '#3f9ad6'], [0.68, '#f0b83c'], [0.36, '#dc4b3e']] as const) o += `<path d="${path(lens(w, side), true)}" fill="${c}" opacity="${side ? 0.8 : 0.95}"/>`;
  const rim = [...steps(20).map((t): P3 => [t * N, 0, ground(t * N, 0)]), ...steps(20).map((t): P3 => [N, t * N, ground(N, t * N)]), ...steps(20).map((t): P3 => [N - t * N, N, ground(N - t * N, N)]), ...steps(20).map((t): P3 => [0, N - t * N, ground(0, N - t * N)])];
  o += `<path d="${path(rim, true)}" style="fill:var(--hero-top)"/>`;
  // Pit benches
  for (let i = 0; i < 6; i++) o += `<path class="bench" opacity="${0.95 - i * 0.1}" d="${path(steps(60).map((t): P3 => { const a = t * Math.PI * 2, r = 3.7 - i * 0.55; return [5 + Math.cos(a) * r * 1.05, 5 + Math.sin(a) * r * 0.82, 0.05 - i * 0.2]; }), true)}"/>`;
  // Cores: each short length coloured by its grade
  HOLES.forEach((q, n) => {
    const z0 = ground(q.x, q.y), p = (t: number): P3 => [q.x + q.dx * t * q.len, q.y + q.dx * t * q.len, z0 + 1.5 - t * q.len];
    let g = `<path class="ghost" d="${path([p(0), p(1)])}"/>`;
    const m = 18;
    for (let i = 0; i < m; i++) {
      const t = i / m, near = Math.exp(-(((t - q.hot) / 0.15) ** 2)), v = Math.min(5, Math.floor(near * 5.4 + ((i * 7 + n * 5) % 5) * 0.22));
      g += `<path class="core" stroke="${RAMP[v]}" d="${path([p(t), p((i + 0.93) / m)])}"/>`;
    }
    const [cx, cy] = at(p(0)).split(' ');
    o += `<g class="hole" style="animation-delay:${n * 70}ms">${g}<circle class="collar" cx="${cx}" cy="${cy}" r="5"/></g>`;
  });
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '58 40 424 460'); s.setAttribute('class', 'hero-art'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = o;
  return s;
}
