import { useEffect, useRef, useState } from 'react';
import type { Circle, CircleMarker, Map as LeafletMap } from 'leaflet';
import 'leaflet/dist/leaflet.css';

export type Coordinates = [longitude: number, latitude: number];

export function LocationPicker({ value, onChange, radius, label = 'Shop location' }: {
  value: Coordinates | null;
  onChange?: (point: Coordinates) => void;
  radius?: number;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [locating, setLocating] = useState(false);
  const [mapVersion, setMapVersion] = useState(0);
  const element = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const library = useRef<typeof import('leaflet') | null>(null);
  const pin = useRef<CircleMarker | null>(null);
  const coverage = useRef<Circle | null>(null);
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
      picker.on('click', event => update.current?.([event.latlng.lng, event.latlng.lat]));
      setMapVersion(version => version + 1);
    }).catch(() => { if (active) setMessage('Map could not load. Try reopening it or use your current location.'); });
    return () => { active = false; mapRef.current?.remove(); mapRef.current = null; pin.current = null; coverage.current = null; };
  }, [open]);

  useEffect(() => {
    const picker = mapRef.current;
    const leaflet = library.current;
    if (!picker || !leaflet) return;
    if (!value) {
      pin.current?.remove(); coverage.current?.remove(); pin.current = null; coverage.current = null;
      return;
    }
    const point: [number, number] = [value[1], value[0]];
    if (pin.current) pin.current.setLatLng(point);
    else pin.current = leaflet.circleMarker(point, { radius: 7, color: '#fff', fillColor: '#1d6244', fillOpacity: 1, weight: 2 }).addTo(picker);
    if (radius) {
      if (coverage.current) coverage.current.setLatLng(point).setRadius(radius);
      else coverage.current = leaflet.circle(point, { radius, color: '#1d6244', fillOpacity: 0.16 }).addTo(picker);
    } else if (coverage.current) { coverage.current.remove(); coverage.current = null; }
    if (!picker.getBounds().contains(point) || picker.getZoom() < 10) picker.setView(point, 13);
  }, [open, value, radius, mapVersion]);

  function locate() {
    if (!navigator.geolocation) { setMessage('Your browser cannot detect a location. Choose a point on the map.'); return; }
    setLocating(true);
    setMessage('');
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      update.current?.([coords.longitude, coords.latitude]);
      setLocating(false); setOpen(true);
    }, () => { setLocating(false); setMessage('Location unavailable. Choose a point on the map.'); }, { timeout: 12000 });
  }

  return <div className="field" style={{ gridColumn: '1 / -1' }}>
    <strong>{label}</strong>
    <div className="row gap-sm" style={{ flexWrap: 'wrap' }}>
      <button className="btn btn-secondary" type="button" onClick={() => setOpen(!open)}>{open ? 'Hide map' : onChange ? 'Choose on map' : 'View on map'}</button>
      {onChange && <button className="btn btn-secondary" type="button" disabled={locating} onClick={locate}>{locating ? 'Finding location…' : 'Use my location'}</button>}
      {value && <span className="muted" role="status">Location selected{radius ? ` · ${(radius / 1000).toFixed(1)} km radius` : ''}</span>}
    </div>
    {message && <span className="muted" role="status">{message}</span>}
    {open && <><p className="muted">{onChange ? 'Click the map, or pan it with the arrow keys and use its center.' : 'Shows the saved location and coverage radius.'}</p>
      <div ref={element} aria-label={label} style={{ height: 280, width: '100%', borderRadius: 10, isolation: 'isolate' }} />
      {onChange && <button className="btn btn-secondary" type="button" onClick={() => {
        const point = mapRef.current?.getCenter();
        if (point) onChange([point.lng, point.lat]);
      }}>Use map center</button>}
    </>}
  </div>;
}
