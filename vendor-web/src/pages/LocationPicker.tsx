import { useEffect, useRef, useState } from 'react';
import type { CircleMarker, Map as LeafletMap } from 'leaflet';
import 'leaflet/dist/leaflet.css';

export type Coordinates = [longitude: number, latitude: number];

export function LocationPicker({ value, onChange }: { value: Coordinates | null; onChange: (point: Coordinates) => void }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [locating, setLocating] = useState(false);
  const [mapVersion, setMapVersion] = useState(0);
  const element = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const library = useRef<typeof import('leaflet') | null>(null);
  const pin = useRef<CircleMarker | null>(null);
  const locationRevision = useRef(0);
  const update = useRef(onChange);
  update.current = onChange;

  useEffect(() => {
    if (!open || !element.current) return;
    let active = true;
    void import('leaflet').then(leaflet => {
      if (!active || !element.current) return;
      const view = value ? [value[1], value[0]] as [number, number] : [20.59, 78.96] as [number, number];
      const picker = leaflet.map(element.current, { scrollWheelZoom: false, preferCanvas: true }).setView(view, value ? 13 : 5);
      library.current = leaflet;
      mapRef.current = picker;
      leaflet.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      }).addTo(picker);
      picker.on('click', event => select([event.latlng.lng, event.latlng.lat]));
      setMapVersion(version => version + 1);
    }).catch(() => { if (active) setMessage('Map could not load. Try reopening it or use your current location.'); });
    return () => { active = false; mapRef.current?.remove(); mapRef.current = null; pin.current = null; };
  }, [open]);

  useEffect(() => {
    const picker = mapRef.current;
    const leaflet = library.current;
    if (!picker || !leaflet) return;
    if (!value) {
      pin.current?.remove(); pin.current = null;
      return;
    }
    const point: [number, number] = [value[1], value[0]];
    if (pin.current) pin.current.setLatLng(point);
    else pin.current = leaflet.circleMarker(point, { radius: 7, color: '#fff', fillColor: '#1d6244', fillOpacity: 1, weight: 2 }).addTo(picker);
    if (!picker.getBounds().contains(point) || picker.getZoom() < 10) picker.setView(point, 13);
  }, [open, value, mapVersion]);

  function select(point: Coordinates) {
    locationRevision.current++;
    setLocating(false);
    setMessage('');
    update.current(point);
  }

  function locate() {
    if (!navigator.geolocation) { setMessage('Your browser cannot detect a location. Choose a point on the map.'); return; }
    const revision = ++locationRevision.current;
    setLocating(true);
    setMessage('');
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (locationRevision.current !== revision) return;
      select([coords.longitude, coords.latitude]);
      setOpen(true);
    }, () => {
      if (locationRevision.current !== revision) return;
      setLocating(false);
      setMessage('Location unavailable. Choose a point on the map.');
      setOpen(true);
    }, { timeout: 12000 });
  }

  return <div>
    <strong>Shop location</strong>
    <div className="vendor-tools">
      <button className="btn btn-secondary" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide map' : 'Choose on map'}</button>
      <button className="btn btn-secondary" type="button" disabled={locating} onClick={locate}>{locating ? 'Finding location…' : 'Use my location'}</button>
      {value && <span className="text-muted" role="status">Location selected</span>}
    </div>
    {message && <p className="text-muted" role="status">{message}</p>}
    {open && <>
      <p className="text-muted">Zoom to your shop and tap the map, or use the map center.</p>
      <div ref={element} aria-label="Shop location map" style={{ height: 280, width: '100%', borderRadius: 10, isolation: 'isolate' }} />
      <button className="btn btn-secondary" type="button" disabled={!mapRef.current} onClick={() => {
        const point = mapRef.current?.getCenter();
        if (point) select([point.lng, point.lat]);
      }}>Use map center</button>
    </>}
  </div>;
}
