// A picture on the map laid down by three of its corners. Grid north and true north differ in most coordinate systems,
// so a rectangle in mine coordinates is slightly turned on the map; Leaflet's own picture layer would leave it square and out of place.
import L from 'leaflet';

type Internals = { _image: HTMLImageElement; _map: L.Map & { _latLngToNewLayerPoint(p: L.LatLng, zoom: number, center: L.LatLng): L.Point } };

export class GroundImage extends L.ImageOverlay {
  /** Corners: north-west, north-east, south-west. */
  constructor(url: string, private readonly at3: [L.LatLng, L.LatLng, L.LatLng], options: L.ImageOverlayOptions) {
    super(url, L.latLngBounds(at3), options);
  }

  private lay(at: (p: L.LatLng) => L.Point) {
    const image = (this as unknown as Internals)._image, [o, e, s] = this.at3.map(at), w = Math.max(1e-6, o.distanceTo(e)), q = Math.max(1e-6, o.distanceTo(s));
    image.style.width = `${w}px`; image.style.height = `${q}px`;
    image.style.transformOrigin = '0 0';
    image.style.transform = `matrix(${(e.x - o.x) / w},${(e.y - o.y) / w},${(s.x - o.x) / q},${(s.y - o.y) / q},${o.x},${o.y})`;
  }

  _reset() { const m = (this as unknown as Internals)._map; this.lay((p) => m.latLngToLayerPoint(p)); }

  _animateZoom(e: L.ZoomAnimEvent) {
    const { _map: m, _image: image } = this as unknown as Internals, now = [image.style.width, image.style.height];
    // Keep the size and scale through the transform, which is what the map animates.
    const w = parseFloat(now[0]), q = parseFloat(now[1]), [o, a, s] = this.at3.map((p) => m._latLngToNewLayerPoint(p, e.zoom, e.center));
    image.style.transform = `matrix(${(a.x - o.x) / w},${(a.y - o.y) / w},${(s.x - o.x) / q},${(s.y - o.y) / q},${o.x},${o.y})`;
  }
}
