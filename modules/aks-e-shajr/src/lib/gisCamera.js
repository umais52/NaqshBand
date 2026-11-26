/** Shared Karachi camera. Keep in sync with urban-sprawl/frontend/src/lib/gisCamera.js */
export const GIS_VIEWPORT = {
  center: [67.05, 24.88],
  zoom: 10.3,
  pitch: 0,
  bearing: 0,
};

const KEY = 'naqshband.gis.camera';

function parseCamera(raw) {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    const center = data.center;
    const zoom = Number(data.zoom);
    const pitch = Number(data.pitch);
    const bearing = Number(data.bearing);
    if (!Array.isArray(center) || center.length !== 2) return null;
    const lng = Number(center[0]);
    const lat = Number(center[1]);
    if (![lng, lat, zoom].every(Number.isFinite)) return null;
    return {
      center: [lng, lat],
      zoom,
      pitch: Number.isFinite(pitch) ? pitch : 0,
      bearing: Number.isFinite(bearing) ? bearing : 0,
    };
  } catch {
    return null;
  }
}

function readCookie() {
  const parts = document.cookie ? document.cookie.split('; ') : [];
  const prefix = `${KEY}=`;
  for (const part of parts) {
    if (part.startsWith(prefix)) return decodeURIComponent(part.slice(prefix.length));
  }
  return null;
}

export function readGisCamera() {
  const fromCookie = parseCamera(readCookie());
  if (fromCookie) return fromCookie;
  try {
    return parseCamera(window.sessionStorage.getItem(KEY));
  } catch {
    return null;
  }
}

export function writeGisCamera(camera) {
  const payload = JSON.stringify({
    center: [Number(camera.center[0]), Number(camera.center[1])],
    zoom: Number(camera.zoom),
    pitch: Number(camera.pitch) || 0,
    bearing: Number(camera.bearing) || 0,
  });
  try {
    window.sessionStorage.setItem(KEY, payload);
  } catch {
    /* private mode / quota */
  }
  document.cookie = `${KEY}=${encodeURIComponent(payload)}; path=/; SameSite=Lax`;
}
