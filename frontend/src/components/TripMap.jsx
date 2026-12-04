// components/TripMap.jsx
// Small Leaflet map used by the agency ride page and the driver trip panel.
// It uses circle markers instead of image markers, so there is no bundler
// icon-path problem and no extra asset to ship.

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

export default function TripMap({
  pickup = null,
  destination = null,
  latest = null,
  trail = [],
  height = 320
}) {
  const container = useRef(null);
  const map = useRef(null);
  const group = useRef(null);

  useEffect(() => {
    if (!container.current || map.current) return undefined;

    const instance = L.map(container.current, {
      zoomControl: true,
      attributionControl: true
    }).setView([12.9716, 77.5946], 11);

    L.tileLayer(TILE_URL, {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(instance);

    group.current = L.layerGroup().addTo(instance);
    map.current = instance;

    // The panel may be measured before layout settles.
    const timer = setTimeout(() => instance.invalidateSize(), 150);

    return () => {
      clearTimeout(timer);
      instance.remove();
      map.current = null;
      group.current = null;
    };
  }, []);

  useEffect(() => {
    const instance = map.current;
    const layer = group.current;
    if (!instance || !layer) return;

    layer.clearLayers();
    const bounds = [];

    if (trail.length > 1) {
      const line = trail.map((point) => [point.lat, point.lng]);
      L.polyline(line, { color: '#2563eb', weight: 4, opacity: 0.65 }).addTo(layer);
      line.forEach((point) => bounds.push(point));
    }

    if (pickup) {
      L.circleMarker([pickup.lat, pickup.lng], {
        radius: 9,
        color: '#0f766e',
        weight: 3,
        fillColor: '#14b8a6',
        fillOpacity: 0.9
      })
        .bindTooltip('Pickup', { direction: 'top' })
        .addTo(layer);
      bounds.push([pickup.lat, pickup.lng]);
    }

    if (destination) {
      L.circleMarker([destination.lat, destination.lng], {
        radius: 9,
        color: '#6d28d9',
        weight: 3,
        fillColor: '#8b5cf6',
        fillOpacity: 0.9
      })
        .bindTooltip('Destination', { direction: 'top' })
        .addTo(layer);
      bounds.push([destination.lat, destination.lng]);
    }

    if (latest) {
      L.circleMarker([latest.lat, latest.lng], {
        radius: 8,
        color: '#b91c1c',
        weight: 3,
        fillColor: '#ef4444',
        fillOpacity: 1
      })
        .bindTooltip('Driver', { direction: 'top' })
        .addTo(layer);
      bounds.push([latest.lat, latest.lng]);
    }

    if (bounds.length === 1) {
      instance.setView(bounds[0], 14);
    } else if (bounds.length > 1) {
      instance.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
    }

    instance.invalidateSize();
  }, [
    pickup?.lat,
    pickup?.lng,
    destination?.lat,
    destination?.lng,
    latest?.lat,
    latest?.lng,
    trail.length
  ]);

  const hasPoints = Boolean(pickup || destination || latest);

  return (
    <div className="relative overflow-hidden rounded-xl border border-slate-200">
      <div ref={container} style={{ height }} className="z-0 w-full" />
      {!hasPoints && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center bg-slate-50/80 px-6 text-center">
          <div>
            <p className="text-sm font-medium text-slate-600">Map coordinates not available</p>
            <p className="mt-1 text-xs text-slate-500">
              Add a known pickup area (for example Koramangala) or check the internet connection.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
