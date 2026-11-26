import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { GIS_VIEWPORT, readGisCamera, writeGisCamera } from '../../lib/gisCamera';

const TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;
const TOKEN_MISSING = !TOKEN || String(TOKEN).includes('YOUR_MAPBOX');

export const CITY_VIEW = {
  center: GIS_VIEWPORT.center,
  zoom: GIS_VIEWPORT.zoom,
};

const SOURCE_ID = 'aks-raster';
const LAYER_ID = 'aks-raster';

function firstLabelLayerId(map) {
  const layers = map.getStyle()?.layers ?? [];
  return layers.find((layer) => layer.type === 'symbol' && layer.layout?.['text-field'])?.id;
}

function paintFor(activeLayer, opacity, visible) {
  return {
    'raster-opacity': visible ? opacity : 0,
    'raster-resampling': activeLayer === 'ndvi' ? 'linear' : 'nearest',
    'raster-fade-duration': 0,
    'raster-saturation': activeLayer === 'green_cover' ? -0.25 : 0,
    'raster-brightness-max': activeLayer === 'green_cover' ? 0.85 : 1,
  };
}

function applyRasterPaint(map, activeLayer, opacity, visible) {
  if (!map.getLayer(LAYER_ID)) return;
  const value = Math.min(1, Math.max(0, Number(opacity) || 0));
  map.setLayoutProperty(LAYER_ID, 'visibility', visible ? 'visible' : 'none');
  map.setPaintProperty(LAYER_ID, 'raster-opacity', visible ? value : 0);
  map.setPaintProperty(LAYER_ID, 'raster-resampling', activeLayer === 'ndvi' ? 'linear' : 'nearest');
  map.setPaintProperty(LAYER_ID, 'raster-fade-duration', 0);
  if (activeLayer === 'green_cover') {
    map.setPaintProperty(LAYER_ID, 'raster-saturation', -0.25);
    map.setPaintProperty(LAYER_ID, 'raster-brightness-max', 0.85);
  } else {
    map.setPaintProperty(LAYER_ID, 'raster-saturation', 0);
    map.setPaintProperty(LAYER_ID, 'raster-brightness-max', 1);
  }
}

function syncRaster(map, tileUrl, activeLayer, opacity, visible) {
  if (!map.getStyle()) return;

  if (!tileUrl) {
    applyRasterPaint(map, activeLayer, 0, false);
    return;
  }

  const beforeId = firstLabelLayerId(map);
  const paint = paintFor(activeLayer, opacity, visible);

  if (!map.getSource(SOURCE_ID)) {
    map.addSource(SOURCE_ID, {
      type: 'raster',
      tiles: [tileUrl],
      tileSize: 256,
      minzoom: 11,
      maxzoom: 13,
      bounds: [66.6, 24.7, 67.7, 25.2],
    });
    map.getSource(SOURCE_ID)._aksTileUrl = tileUrl;
    map.addLayer(
      {
        id: LAYER_ID,
        type: 'raster',
        source: SOURCE_ID,
        paint,
      },
      beforeId,
    );
    applyRasterPaint(map, activeLayer, opacity, visible);
    return;
  }

  const source = map.getSource(SOURCE_ID);
  if (typeof source.setTiles === 'function' && source._aksTileUrl !== tileUrl) {
    source.setTiles([tileUrl]);
    source._aksTileUrl = tileUrl;
  }
  if (!map.getLayer(LAYER_ID)) {
    map.addLayer(
      {
        id: LAYER_ID,
        type: 'raster',
        source: SOURCE_ID,
        paint,
      },
      beforeId,
    );
  }
  applyRasterPaint(map, activeLayer, opacity, visible);
  if (beforeId && map.getLayer(LAYER_ID)) map.moveLayer(LAYER_ID, beforeId);
}

const MapViewer = forwardRef(function MapViewer(
  { tileUrl, activeLayer, opacity, visible, districtBounds, onViewChange },
  ref,
) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const styleReadyRef = useRef(false);
  const onViewChangeRef = useRef(onViewChange);
  const rasterRef = useRef({ tileUrl, activeLayer, opacity, visible });
  const skipInitialCityFly = useRef(true);

  onViewChangeRef.current = onViewChange;
  rasterRef.current = { tileUrl, activeLayer, opacity, visible };

  useImperativeHandle(ref, () => ({
    zoomIn: () => mapRef.current?.zoomIn({ duration: 250 }),
    zoomOut: () => mapRef.current?.zoomOut({ duration: 250 }),
    resetNorth: () => mapRef.current?.easeTo({ bearing: 0, pitch: 0, duration: 400 }),
    resize: () => mapRef.current?.resize(),
  }));

  useEffect(() => {
    if (TOKEN_MISSING || !containerRef.current) return undefined;

    mapboxgl.accessToken = TOKEN;
    const camera = readGisCamera() || GIS_VIEWPORT;
    const map = new mapboxgl.Map({
      container: containerRef.current,
      style: 'mapbox://styles/mapbox/dark-v11',
      center: camera.center,
      zoom: camera.zoom,
      pitch: camera.pitch,
      bearing: camera.bearing,
      minZoom: 9,
      maxZoom: 17,
      attributionControl: false,
      fadeDuration: 0,
    });
    mapRef.current = map;
    map.addControl(new mapboxgl.NavigationControl({ showCompass: true, showZoom: true, visualizePitch: false }), 'bottom-right');
    map.addControl(new mapboxgl.AttributionControl({ compact: false }), 'bottom-right');

    const emitCenter = () => {
      const center = map.getCenter();
      onViewChangeRef.current?.({
        lat: center.lat,
        lng: center.lng,
        zoom: map.getZoom(),
        source: 'center',
      });
    };

    map.on('load', () => {
      styleReadyRef.current = true;
      const raster = rasterRef.current;
      syncRaster(map, raster.tileUrl, raster.activeLayer, raster.opacity, raster.visible);
      emitCenter();
    });
    map.on('move', emitCenter);
    map.on('moveend', () => {
      const center = map.getCenter();
      writeGisCamera({
        center: [center.lng, center.lat],
        zoom: map.getZoom(),
        pitch: map.getPitch(),
        bearing: map.getBearing(),
      });
    });
    map.on('mousemove', (event) => {
      onViewChangeRef.current?.({
        lat: event.lngLat.lat,
        lng: event.lngLat.lng,
        zoom: map.getZoom(),
        source: 'cursor',
      });
    });

    const observer = new ResizeObserver(() => map.resize());
    observer.observe(containerRef.current);

    return () => {
      observer.disconnect();
      styleReadyRef.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    syncRaster(map, tileUrl, activeLayer, opacity, visible);
  }, [tileUrl, activeLayer, opacity, visible]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!districtBounds) {
      if (skipInitialCityFly.current) {
        skipInitialCityFly.current = false;
        return;
      }
      map.flyTo({
        center: GIS_VIEWPORT.center,
        zoom: GIS_VIEWPORT.zoom,
        pitch: GIS_VIEWPORT.pitch,
        bearing: GIS_VIEWPORT.bearing,
        duration: 900,
        essential: true,
      });
      return;
    }
    skipInitialCityFly.current = false;
    const [[lat1, lng1], [lat2, lng2]] = districtBounds;
    map.fitBounds(
      [
        [Math.min(lng1, lng2), Math.min(lat1, lat2)],
        [Math.max(lng1, lng2), Math.max(lat1, lat2)],
      ],
      { padding: 56, duration: 900, essential: true },
    );
  }, [districtBounds]);

  return (
    <div className="absolute inset-0 bg-[#0C0D0F]">
      <div ref={containerRef} className="h-full w-full" />
      {TOKEN_MISSING && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#0C0D0F]">
          <div className="max-w-sm border border-white/10 bg-[#141518] px-4 py-3 text-[12px] text-[#717680]">
            <p className="font-medium text-[#F3F4F6]">Mapbox token required</p>
            <p className="mt-1 leading-relaxed">
              Set <span className="font-mono text-[#F3F4F6]">VITE_MAPBOX_TOKEN</span> in{' '}
              <span className="font-mono text-[#F3F4F6]">.env</span> and restart the dev server.
            </p>
          </div>
        </div>
      )}
    </div>
  );
});

export default MapViewer;
