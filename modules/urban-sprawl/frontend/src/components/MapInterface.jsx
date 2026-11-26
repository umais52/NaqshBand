/**
 * MapInterface — Sprawl Vision analytical workspace
 * ==================================================
 * Refined GIS interface:
 *   - Strict Carbon/Zinc neutral palette (#0C0C0E / #141417 / #26262B)
 *   - Unified analytical Amber (#D97706 / #F59E0B) matching urban raster
 *   - Bottom timeline is single source of truth for scrubbing & playback
 *   - Repurposed sidebar History tab: Temporal Summary Card + opacity/visibility
 *   - Centered floating bottom timeline dock (unobstructed Mapbox controls)
 *   - Context-aware cartographic legend with uniform 12x12 raster swatches
 *   - Drawing tools scoped to Simulate workflow
 *   - Precision GIS coordinate readout footer
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Map, {
  Layer,
  NavigationControl,
  Popup,
  Source,
} from "react-map-gl/mapbox";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import DrawControl from "./DrawControl";
import { GIS_VIEWPORT, readGisCamera, writeGisCamera } from "../lib/gisCamera";

import {
  AlertTriangle,
  Clock,
  Eye,
  EyeOff,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  RotateCcw,
  Route,
  Sliders,
  TrendingUp,
} from "lucide-react";

import { getForecastLayer, getHealth, getHistory, postSimulateRoad } from "../services/api";

// ---------------------------------------------------------------------------
// Mapbox token from .env (VITE_ prefix required by Vite)
// ---------------------------------------------------------------------------
const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;
const IS_TOKEN_PLACEHOLDER =
  !MAPBOX_TOKEN || MAPBOX_TOKEN.includes("YOUR_MAPBOX_TOKEN");

// Free public dark-matter vector basemap fallback when no personal Mapbox token is configured
const ACTIVE_MAP_STYLE = IS_TOKEN_PLACEHOLDER
  ? "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json"
  : "mapbox://styles/mapbox/dark-v11";

// ---------------------------------------------------------------------------
// Karachi centre — analytical 2D view, 0° pitch
// ---------------------------------------------------------------------------
const KARACHI = {
  longitude: GIS_VIEWPORT.center[0],
  latitude: GIS_VIEWPORT.center[1],
  zoom: GIS_VIEWPORT.zoom,
  pitch: GIS_VIEWPORT.pitch,
  bearing: GIS_VIEWPORT.bearing,
};

function initialViewState() {
  const saved = readGisCamera();
  if (!saved) return KARACHI;
  return {
    longitude: saved.center[0],
    latitude: saved.center[1],
    zoom: saved.zoom,
    pitch: saved.pitch,
    bearing: saved.bearing,
  };
}

// ---------------------------------------------------------------------------
// Helper: Generate polygon buffer ring around road coordinates for delta
// ---------------------------------------------------------------------------
function bufferLineCoordinates(coords, bufferDeg = 0.012) {
  if (!coords || coords.length < 2) return [];
  const left = [];
  const right = [];

  for (let i = 0; i < coords.length; i++) {
    let dx = 0;
    let dy = 0;

    if (i === 0) {
      dx = coords[1][0] - coords[0][0];
      dy = coords[1][1] - coords[0][1];
    } else if (i === coords.length - 1) {
      dx = coords[i][0] - coords[i - 1][0];
      dy = coords[i][1] - coords[i - 1][1];
    } else {
      dx = coords[i + 1][0] - coords[i - 1][0];
      dy = coords[i + 1][1] - coords[i - 1][1];
    }

    const len = Math.sqrt(dx * dx + dy * dy) || 1e-6;
    const nx = -dy / len;
    const ny = dx / len;

    left.push([coords[i][0] + nx * bufferDeg, coords[i][1] + ny * bufferDeg]);
    right.push([coords[i][0] - nx * bufferDeg, coords[i][1] - ny * bufferDeg]);
  }

  const ring = [...left, ...right.reverse()];
  ring.push(ring[0]);
  return ring;
}

// ---------------------------------------------------------------------------
// Available timeline years
// ---------------------------------------------------------------------------
const TIMELINE_YEARS = [1995, 2000, 2005, 2010, 2015, 2020, 2025];

const HISTORY_SWATCH_FALLBACK = "#D97706";

function formatKm2(value) {
  return Number(value).toLocaleString("en-US", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

function formatCount(value) {
  return Number(value).toLocaleString("en-US");
}

function polylineLengthKm(coords) {
  if (!coords || coords.length < 2) return 0;
  const earthKm = 6371;
  let total = 0;
  for (let index = 1; index < coords.length; index += 1) {
    const [lng1, lat1] = coords[index - 1];
    const [lng2, lat2] = coords[index];
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLng / 2) ** 2;
    total += 2 * earthKm * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  return total;
}

// ---------------------------------------------------------------------------
// Workflow tabs
// ---------------------------------------------------------------------------
const WORKFLOWS = {
  HISTORY: "history",
  FORECAST: "forecast",
  SIMULATE: "simulate",
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
export default function MapInterface() {
  // Map viewport state
  const [viewState, setViewState] = useState(initialViewState);
  const mapRef = useRef(null);

  // UI state
  const [panelOpen, setPanelOpen] = useState(true);
  const [activeWorkflow, setActiveWorkflow] = useState(WORKFLOWS.HISTORY);
  const [backendStatus, setBackendStatus] = useState(null); // null | "online" | "offline"
  const [forecasting, setForecasting] = useState(false);
  const [forecastResult, setForecastResult] = useState(null);

  // Forecast raster overlay
  const [forecastData, setForecastData] = useState(null);
  const [forecastOpacity, setForecastOpacity] = useState(0.85);
  const [popupInfo, setPopupInfo] = useState(null);

  // Temporal Time-Lapse state
  const [currentYear, setCurrentYear] = useState(2020);
  const [historyData, setHistoryData] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [historyOpacity, setHistoryOpacity] = useState(0.5);
  const [historyVisible, setHistoryVisible] = useState(true);
  const [labelLayerId, setLabelLayerId] = useState(null);
  // `Map` is the react-map-gl component, so the year cache uses the global constructor.
  const historyCacheRef = useRef(new globalThis.Map());
  const historyInflightRef = useRef(new globalThis.Map());

  // What-If Sandbox (Drawn Road) state
  const [drawnRoad, setDrawnRoad] = useState(null);
  const [simulating, setSimulating] = useState(false);
  const [simulationResult, setSimulationResult] = useState(null);
  const [simulationData, setSimulationData] = useState(null);
  const [simulateBaseline, setSimulateBaseline] = useState(null);

  // ── Health ping on mount ────────────────────────────────────────────────
  useEffect(() => {
    getHealth()
      .then(() => setBackendStatus("online"))
      .catch(() => setBackendStatus("offline"));
  }, []);

  // ── Fetch Temporal History overlay, then prefetch the other years ────────
  const loadHistoryYear = useCallback((year) => {
    const cached = historyCacheRef.current.get(year);
    if (cached) return Promise.resolve(cached);
    const pending = historyInflightRef.current.get(year);
    if (pending) return pending;

    const request = getHistory(year)
      .then(({ data }) => {
        historyCacheRef.current.set(year, data);
        return data;
      })
      .finally(() => {
        historyInflightRef.current.delete(year);
      });
    historyInflightRef.current.set(year, request);
    return request;
  }, []);

  useEffect(() => {
    let isSubscribed = true;
    const cached = historyCacheRef.current.get(currentYear);
    if (cached) setHistoryData(cached);

    loadHistoryYear(currentYear)
      .then((data) => {
        if (isSubscribed) setHistoryData(data);
        for (const year of TIMELINE_YEARS) {
          if (year === currentYear) continue;
          loadHistoryYear(year).catch((err) => {
            console.error(`[History ${year}]`, err);
          });
        }
      })
      .catch((err) => {
        console.error(`[History ${currentYear}]`, err);
      });

    return () => {
      isSubscribed = false;
    };
  }, [currentYear, loadHistoryYear]);

  const handleMapLoad = useCallback((evt) => {
    const map = evt?.target || mapRef.current?.getMap?.();
    if (!map) return;
    if (!map.getContainer()?.querySelector(".mapboxgl-ctrl-attrib")) {
      map.addControl(new mapboxgl.AttributionControl({ compact: false }), "bottom-right");
    }
    const firstSymbol = map
      ?.getStyle()
      ?.layers?.find((layer) => layer.type === "symbol");
    if (firstSymbol) setLabelLayerId(firstSymbol.id);
  }, []);

  const skipMountResize = useRef(true);
  useEffect(() => {
    if (skipMountResize.current) {
      skipMountResize.current = false;
      return undefined;
    }
    const frame = window.requestAnimationFrame(() => mapRef.current?.getMap?.()?.resize());
    return () => window.cancelAnimationFrame(frame);
  }, [panelOpen]);

  // ── Auto-play time-lapse playback loop ───────────────────────────────────
  useEffect(() => {
    if (!isPlaying) return;
    const interval = setInterval(() => {
      setCurrentYear((prev) => (prev >= 2025 ? 1995 : prev + 5));
    }, 1500);
    return () => clearInterval(interval);
  }, [isPlaying]);

  // History playback stays on the History tab.
  useEffect(() => {
    if (activeWorkflow !== WORKFLOWS.HISTORY) setIsPlaying(false);
  }, [activeWorkflow]);

  // Soft 2025 context for drawing a road. Uses the cached History overlay.
  useEffect(() => {
    if (activeWorkflow !== WORKFLOWS.SIMULATE) return undefined;
    let active = true;
    loadHistoryYear(2025)
      .then((data) => {
        if (active) setSimulateBaseline(data);
      })
      .catch((err) => console.error("[Simulate baseline]", err));
    return () => {
      active = false;
    };
  }, [activeWorkflow, loadHistoryYear]);

  // ── Forecast handler ─────────────────────────────────────────────────────
  const fetchForecast = useCallback(async () => {
    setForecasting(true);
    setForecastResult(null);
    setPopupInfo(null);
    try {
      const { data } = await getForecastLayer();
      setForecastData(data);
      setForecastResult({
        p_urban: data.mean_p_urban,
        urban_class: data.classification || "Urban",
        predicted_area_km2: data.predicted_area_km2,
        new_expansion_km2: data.new_expansion_km2,
        baseline_area_km2: data.baseline_area_km2,
        patches: data.patches,
        expansion_patches: data.expansion_patches,
        target_year: data.year || 2030,
        logs: Array.isArray(data.logs) ? data.logs : [],
      });

      const corners = data.coordinates;
      if (mapRef.current && corners?.length === 4) {
        const lng = (corners[0][0] + corners[1][0]) / 2;
        const lat = (corners[0][1] + corners[2][1]) / 2;
        mapRef.current.flyTo({
          center: [lng, lat],
          zoom: 10.2,
          pitch: 0,
          duration: 1600,
        });
      }
    } catch (err) {
      console.error("[Forecast Layer]", err);
      setForecastResult({ error: err.message });
    } finally {
      setForecasting(false);
    }
  }, []);

  // ── MapboxDraw event listeners ──────────────────────────────────────────
  const handleDrawCreate = useCallback((e) => {
    const feature = e.features && e.features.length > 0 ? e.features[0] : null;
    setDrawnRoad(feature);
    setSimulationResult(null);
    setSimulationData(null);
  }, []);

  const handleDrawUpdate = useCallback((e) => {
    const feature = e.features && e.features.length > 0 ? e.features[0] : null;
    setDrawnRoad(feature);
    setSimulationResult(null);
    setSimulationData(null);
  }, []);

  const handleDrawDelete = useCallback(() => {
    setDrawnRoad(null);
    setSimulationResult(null);
    setSimulationData(null);
  }, []);

  // ── What-If Sandbox: Simulate Road Infrastructure ───────────────────────
  const handleSimulateRoad = useCallback(async () => {
    if (!drawnRoad) {
      alert(
        "No road line drawn yet.\n\nUse the line tool in the top-right corner of the map to trace a proposed road corridor."
      );
      return;
    }

    setSimulating(true);
    try {
      const { data } = await postSimulateRoad({ geojson: drawnRoad });
      setSimulationResult(data);
      setSimulationData(data);
    } catch (err) {
      console.error("[Simulate Road]", err);
      setSimulationResult({ error: err.message });
    } finally {
      setSimulating(false);
    }
  }, [drawnRoad]);

  // ── Map polygon click interaction ───────────────────────────────────────
  const handleMapClick = useCallback((evt) => {
    const feature = evt.features && evt.features[0];
    if (
      feature &&
      feature.layer.id === "simulation-polygons-fill"
    ) {
      setPopupInfo({
        longitude: evt.lngLat.lng,
        latitude: evt.lngLat.lat,
        properties: feature.properties,
        layerId: feature.layer.id,
      });
    } else {
      setPopupInfo(null);
    }
  }, []);

  const getLayerLabel = (layerId) => {
    if (layerId === "simulation-polygons-fill") return "Scenario";
    return "Observed";
  };

  const getLayerColor = (layerId) => {
    if (layerId === "simulation-polygons-fill") return "#5B98D4";
    return "#D97706";
  };

  const historyStatsReady = historyData?.year === currentYear;

  const observedAreaKm2 = useMemo(() => {
    if (!historyStatsReady || historyData?.area_km2 == null) return "—";
    return formatKm2(historyData.area_km2);
  }, [historyData, historyStatsReady]);

  const observedPatchesCount = useMemo(() => {
    if (!historyStatsReady || historyData?.patches == null) return "—";
    return formatCount(historyData.patches);
  }, [historyData, historyStatsReady]);

  const spatialResolutionLabel = useMemo(() => {
    if (!historyStatsReady || historyData?.resolution_m == null) return "—";
    return `${historyData.resolution_m} m × ${historyData.resolution_m} m`;
  }, [historyData, historyStatsReady]);

  const showHistoryLegend =
    activeWorkflow === WORKFLOWS.HISTORY && Boolean(historyData?.image_url) && historyVisible;
  const historySwatchColor = historyData?.color || HISTORY_SWATCH_FALLBACK;
  const showForecastLegend =
    activeWorkflow === WORKFLOWS.FORECAST && Boolean(forecastData?.image_url);
  const forecastBaselineSwatch = "#9A5B13";
  const forecastExpansionSwatch = forecastData?.expansion_color || "#A32029";

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-[#0C0D0F] font-sans select-none">
      <div className="relative order-2 h-full min-h-0 min-w-0 flex-1">
      {/* ─── MAP CANVAS ─────────────────────────────────────────────────── */}
      <Map
        ref={mapRef}
        {...viewState}
        onMove={(evt) => setViewState(evt.viewState)}
        onMoveEnd={(evt) => {
          const next = evt.viewState;
          writeGisCamera({
            center: [next.longitude, next.latitude],
            zoom: next.zoom,
            pitch: next.pitch ?? 0,
            bearing: next.bearing ?? 0,
          });
        }}
        attributionControl={false}
        onClick={handleMapClick}
        onLoad={handleMapLoad}
        interactiveLayerIds={[]}
        mapboxAccessToken={MAPBOX_TOKEN}
        mapStyle={ACTIVE_MAP_STYLE}
        style={{ width: "100%", height: "100%" }}
        antialias
      >
        <NavigationControl position="bottom-right" showCompass showZoom />

        {/* ─── MapboxDraw: Only mounted & visible in Simulate workflow ─── */}
        {activeWorkflow === WORKFLOWS.SIMULATE && (
          <DrawControl
            position="top-right"
            onCreate={handleDrawCreate}
            onUpdate={handleDrawUpdate}
            onDelete={handleDrawDelete}
          />
        )}

        {/* ─── Observed History raster (History tab only) ─── */}
        {activeWorkflow === WORKFLOWS.HISTORY && historyData?.image_url && (
          <Source
            id="history-urban-source"
            type="image"
            url={historyData.image_url}
            coordinates={historyData.coordinates}
          >
            <Layer
              id="history-urban-layer"
              type="raster"
              beforeId={labelLayerId || undefined}
              layout={{ visibility: historyVisible ? "visible" : "none" }}
              paint={{
                "raster-opacity": historyOpacity,
                "raster-resampling": "nearest",
                "raster-fade-duration": 0,
              }}
            />
          </Source>
        )}

        {/* ─── 2030 forecast raster (Forecast tab only) ─── */}
        {activeWorkflow === WORKFLOWS.FORECAST && forecastData?.image_url && (
          <Source
            id="forecast-urban-source"
            type="image"
            url={forecastData.image_url}
            coordinates={forecastData.coordinates}
          >
            <Layer
              id="forecast-urban-layer"
              type="raster"
              beforeId={labelLayerId || undefined}
              paint={{
                "raster-opacity": forecastOpacity,
                "raster-resampling": "nearest",
                "raster-fade-duration": 0,
              }}
            />
          </Source>
        )}

        {/* ─── 2025 context while drawing a road (Simulate tab only) ─── */}
        {activeWorkflow === WORKFLOWS.SIMULATE && simulateBaseline?.image_url && (
          <Source
            id="simulate-baseline-source"
            type="image"
            url={simulateBaseline.image_url}
            coordinates={simulateBaseline.coordinates}
          >
            <Layer
              id="simulate-baseline-layer"
              type="raster"
              beforeId={labelLayerId || undefined}
              paint={{
                "raster-opacity": 0.35,
                "raster-resampling": "nearest",
                "raster-fade-duration": 0,
              }}
            />
          </Source>
        )}

        {/* ─── Road uplift raster (Simulate tab only) ─── */}
        {activeWorkflow === WORKFLOWS.SIMULATE && simulationData?.image_url && (
          <Source
            id="simulate-uplift-source"
            type="image"
            url={simulationData.image_url}
            coordinates={simulationData.coordinates}
          >
            <Layer
              id="simulate-uplift-layer"
              type="raster"
              beforeId={labelLayerId || undefined}
              paint={{
                "raster-opacity": 0.85,
                "raster-resampling": "nearest",
                "raster-fade-duration": 0,
              }}
            />
          </Source>
        )}

        {/* ─── Feature Popup on Click ───────────────────────────────────── */}
        {popupInfo && (
          <Popup
            longitude={popupInfo.longitude}
            latitude={popupInfo.latitude}
            anchor="bottom"
            onClose={() => setPopupInfo(null)}
            closeButton={true}
            closeOnClick={false}
          >
            <div className="p-3 text-[13px] max-w-[270px]">
              <div className="flex items-start justify-between gap-2 mb-2">
                <p
                  className="font-semibold text-[13px] leading-tight"
                  style={{ color: getLayerColor(popupInfo.layerId) }}
                >
                  {popupInfo.properties?.name || "Feature"}
                </p>
                <span
                  className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-mono font-medium"
                  style={{
                    background: `${getLayerColor(popupInfo.layerId)}18`,
                    color: getLayerColor(popupInfo.layerId),
                    border: `1px solid ${getLayerColor(popupInfo.layerId)}33`,
                  }}
                >
                  {popupInfo.properties?.year
                    ? `Observed ${popupInfo.properties.year}`
                    : getLayerLabel(popupInfo.layerId)}
                </span>
              </div>

              {popupInfo.properties?.corridor && (
                <p className="text-[11px] mb-2" style={{ color: "#A1A1AA" }}>
                  {popupInfo.properties.corridor}
                </p>
              )}
              {popupInfo.properties?.stage && (
                <p className="text-[11px] mb-2" style={{ color: "#A1A1AA" }}>
                  {popupInfo.properties.stage}
                </p>
              )}

              <div
                className="grid grid-cols-2 gap-x-4 gap-y-2 pt-2"
                style={{ borderTop: "1px solid #26262B" }}
              >
                {popupInfo.properties?.p_urban !== undefined && (
                  <div>
                    <span className="text-[10px] uppercase tracking-wider block" style={{ color: "#71717A" }}>
                      P(Urban)
                    </span>
                    <p className="font-mono text-[13px] font-semibold text-[#F4F4F6]">
                      {(Number(popupInfo.properties.p_urban) * 100).toFixed(1)}%
                    </p>
                  </div>
                )}
                {popupInfo.properties?.delta_p_urban !== undefined && (
                  <div>
                    <span className="text-[10px] uppercase tracking-wider block" style={{ color: "#71717A" }}>
                      Delta
                    </span>
                    <p className="font-mono text-[13px] font-semibold" style={{ color: "#5B98D4" }}>
                      +{((Number(popupInfo.properties.delta_p_urban)) * 100).toFixed(2)}%
                    </p>
                  </div>
                )}
                {popupInfo.properties?.affected_area_cells !== undefined && (
                  <div>
                    <span className="text-[10px] uppercase tracking-wider block" style={{ color: "#71717A" }}>
                      Cells
                    </span>
                    <p className="font-mono text-[12px] text-[#F4F4F6]">
                      {popupInfo.properties.affected_area_cells}
                    </p>
                  </div>
                )}
                {popupInfo.properties?.area_km2 !== undefined && (
                  <div>
                    <span className="text-[10px] uppercase tracking-wider block" style={{ color: "#71717A" }}>
                      Area
                    </span>
                    <p className="font-mono text-[12px] text-[#F4F4F6]">
                      {popupInfo.properties?.area_km2} km²
                    </p>
                  </div>
                )}
                {popupInfo.properties?.projected_growth_rate && (
                  <div>
                    <span className="text-[10px] uppercase tracking-wider block" style={{ color: "#71717A" }}>
                      Growth Rate
                    </span>
                    <p className="font-mono text-[12px] text-[#F4F4F6]">
                      {popupInfo.properties?.projected_growth_rate}
                    </p>
                  </div>
                )}
                {popupInfo.properties?.risk_level && (
                  <div>
                    <span className="text-[10px] uppercase tracking-wider block" style={{ color: "#71717A" }}>
                      Sprawl
                    </span>
                    <p className="text-[12px] font-medium text-[#F4F4F6]">
                      {popupInfo.properties?.risk_level}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </Popup>
        )}
      </Map>

      {/* ─── MAPBOX TOKEN WARNING ───────────────────────────────────────── */}
      {IS_TOKEN_PLACEHOLDER && (
        <div
          className="absolute top-4 right-4 z-40 max-w-[270px] rounded-md p-3"
          style={{
            background: "#141417",
            border: "1px solid #D97706",
            boxShadow: "0 4px 16px rgba(0,0,0,0.4)",
          }}
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
            <div className="text-[12px]">
              <p className="font-medium text-[#F59E0B]">Mapbox token required</p>
              <p className="mt-1 text-[#A1A1AA]">
                Set your personal token in{" "}
                <code className="rounded px-1 py-0.5 text-[11px] font-mono bg-[#1F1F23] text-[#F4F4F6]">
                  frontend/.env
                </code>
              </p>
            </div>
          </div>
        </div>
      )}
      {/* ─── MAP LEGEND (Bottom-Left, Above Scale) ───────────────────────── */}
      <div
        className="pointer-events-none absolute bottom-4 left-4 z-20 min-w-[200px] max-w-[240px] rounded-lg border border-white/[0.08] bg-[#0C0D0F]/90 px-3 py-2.5 backdrop-blur-md"
      >
        <p className="text-[10px] font-mono uppercase tracking-wider text-[#71717A] mb-2 flex items-center gap-1.5">
          <Layers size={11} />
          <span>Active Layers</span>
        </p>

        <div className="space-y-1.5">
          {/* Historical raster swatch */}
          {showHistoryLegend && (
            <div className="flex items-center gap-2">
              <span
                className="w-3 h-3 shrink-0 rounded-[2px]"
                style={{
                  background: historySwatchColor,
                  border: `1px solid ${historySwatchColor}`,
                  opacity: historyOpacity,
                }}
              />
              <span className="text-[11px] whitespace-nowrap text-[#A1A1AA]">
                Observed Urban Extent ({historyData.year})
              </span>
            </div>
          )}

          {showForecastLegend && (
            <>
              <div className="flex items-center gap-2">
                <span
                  className="w-3 h-3 shrink-0 rounded-[2px]"
                  style={{
                    background: forecastBaselineSwatch,
                    border: `1px solid ${forecastBaselineSwatch}`,
                    opacity: 1,
                  }}
                />
                <span className="text-[11px] text-[#A1A1AA]">
                  Existing Urban Baseline (2025)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className="w-3 h-3 shrink-0 rounded-[2px]"
                  style={{
                    background: forecastExpansionSwatch,
                    border: `1px solid ${forecastExpansionSwatch}`,
                    opacity: forecastOpacity,
                  }}
                />
                <span className="text-[11px] text-[#A1A1AA]">
                  Predicted Expansion (2030)
                </span>
              </div>
            </>
          )}

          {activeWorkflow === WORKFLOWS.SIMULATE && simulateBaseline?.image_url && (
            <div className="flex items-center gap-2">
              <span
                className="w-3 h-3 shrink-0 rounded-[2px]"
                style={{
                  background: "#9A5B13",
                  border: "1px solid #9A5B13",
                  opacity: 1,
                }}
              />
              <span className="text-[11px] text-[#A1A1AA]">
                Existing Urban Baseline (2025)
              </span>
            </div>
          )}
          {activeWorkflow === WORKFLOWS.SIMULATE && simulationData?.image_url && (
            <>
              <div className="flex items-center gap-2">
                <span
                  className="w-3 h-3 shrink-0 rounded-[2px]"
                  style={{
                    background: "#38B2AC",
                    border: "1px solid #38B2AC",
                    opacity: 0.85,
                  }}
                />
                <span className="text-[11px] text-[#A1A1AA]">
                  Probability Uplift Corridor
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className="w-3 h-3 shrink-0 rounded-[2px]"
                  style={{
                    background: "#5EEAD4",
                    border: "1px solid #5EEAD4",
                    opacity: 0.85,
                  }}
                />
                <span className="text-[11px] text-[#A1A1AA]">
                  High Uplift / Induced Growth
                </span>
              </div>
            </>
          )}

          {!showHistoryLegend &&
            !showForecastLegend &&
            !(activeWorkflow === WORKFLOWS.SIMULATE && (simulateBaseline?.image_url || simulationData?.image_url)) && (
              <span className="text-[11px] text-[#71717A]">
                No layers visible
              </span>
            )}
        </div>
      </div>

      {/* History playback stays off the Forecast tab so it cannot bring the history mask back. */}
      {activeWorkflow === WORKFLOWS.HISTORY && (
      <div
        className="pointer-events-none absolute bottom-4 left-1/2 z-20 w-[min(680px,calc(100%-32px))] -translate-x-1/2"
      >
        <div className="pointer-events-auto flex h-[44px] w-full items-center gap-3 overflow-hidden rounded-xl border border-white/[0.08] bg-[#0C0D0F]/90 px-4 backdrop-blur-md">
          {/* Play/Pause Button */}
          <button
            onClick={() => setIsPlaying(!isPlaying)}
            className="flex items-center justify-center rounded p-1.5 transition-colors hover:bg-[#1F1F23]"
            style={{ color: isPlaying ? "#F59E0B" : "#A1A1AA" }}
            title={isPlaying ? "Pause time-lapse" : "Play 1995–2025 time-lapse"}
            aria-label={isPlaying ? "Pause time-lapse" : "Play time-lapse"}
          >
            {isPlaying ? <Pause size={15} /> : <Play size={15} />}
          </button>

          {/* Current Year Badge */}
          <span
            className="font-mono text-[14px] font-semibold min-w-[44px] text-center"
            style={{ color: "#F4F4F6" }}
          >
            {currentYear}
          </span>

          {/* Year Range Slider */}
          <input
            type="range"
            min="1995"
            max="2025"
            step="5"
            value={currentYear}
            onChange={(e) => {
              setCurrentYear(Number(e.target.value));
              if (isPlaying) setIsPlaying(false);
            }}
            className="flex-1"
            aria-label="Temporal scrubber"
          />

          {/* Quick-jump Year Ticks */}
          <div className="hidden sm:flex items-center gap-1">
            {TIMELINE_YEARS.map((yr) => {
              const isSelected = currentYear === yr;
              return (
                <button
                  key={yr}
                  onClick={() => {
                    setCurrentYear(yr);
                    if (isPlaying) setIsPlaying(false);
                  }}
                  className="px-1.5 py-0.5 rounded text-[11px] font-mono transition-colors"
                  style={{
                    color: isSelected ? "#F59E0B" : "#71717A",
                    fontWeight: isSelected ? 600 : 400,
                    background: isSelected ? "rgba(217, 119, 6, 0.15)" : "transparent",
                  }}
                >
                  {yr}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      )}
      </div>

      {/* ─── PANEL TOGGLE (collapsed state) ─────────────────────────────── */}
      {!panelOpen && (
        <button
          onClick={() => setPanelOpen(true)}
          className="absolute top-4 left-4 z-30 flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.08] bg-[rgba(12,13,15,0.94)] text-[#A1A1AA] hover:bg-[#1B1D21] hover:text-[#F3F4F6]"
          aria-label="Open analysis panel"
          title="Open analysis panel"
        >
          <PanelLeftOpen size={16} />
        </button>
      )}

      {/* ─── ANALYSIS PANEL ────────────────────────────────────────────── */}
      <aside
        className={`order-1 relative z-20 flex h-full shrink-0 flex-col overflow-hidden bg-[#0C0D0F] ${
          panelOpen
            ? "w-[320px] min-w-[320px] max-w-[320px] border-r border-white/[0.08]"
            : "w-0 min-w-0 max-w-0 border-r-0"
        }`}
      >
        {panelOpen && (
        <>
        {/* ── Header ────────────────────────────────────────────────── */}
        <div className="flex h-[60px] shrink-0 items-center justify-between border-b border-white/[0.08] px-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-[15px] font-semibold tracking-tight whitespace-nowrap text-[#F3F4F6]">
                Sprawl Vision
              </h1>
              <div
                className="inline-flex h-[18px] w-[78px] shrink-0 items-center justify-center gap-1 rounded-full border border-white/[0.12] bg-[#141518] font-mono text-[10px] leading-none text-[#A1A1AA]"
                title={backendStatus === "online" ? "FastAPI backend active" : "Backend disconnected"}
              >
                <span className={backendStatus === "offline" ? "text-[#EF4444]" : "text-[#F59E0B]"}>•</span>
                <span>{backendStatus === "offline" ? "Offline" : "Online"}</span>
              </div>
            </div>
            <p className="mt-0.5 truncate text-[11px] leading-none whitespace-nowrap text-[#717680]">
              Urban Sprawl Intelligence · Karachi
            </p>
          </div>
          <button
            onClick={() => setPanelOpen(false)}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-[#717680] hover:bg-[#1B1D21] hover:text-[#F3F4F6]"
            aria-label="Close panel"
          >
            <PanelLeftClose size={16} />
          </button>
        </div>

        {/* ── Workflow Tabs ──────────────────────────────────────────── */}
        <div className="flex h-[40px] shrink-0 items-center justify-between border-b border-white/[0.08] px-3.5">
          {[
            { id: WORKFLOWS.HISTORY, label: "History", icon: <Clock size={13} className="shrink-0" /> },
            { id: WORKFLOWS.FORECAST, label: "Forecast", icon: <TrendingUp size={13} className="shrink-0" /> },
            { id: WORKFLOWS.SIMULATE, label: "Simulate", icon: <Route size={13} className="shrink-0" /> },
          ].map((tab) => {
            const isActive = activeWorkflow === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveWorkflow(tab.id)}
                className={`relative inline-flex h-full shrink-0 items-center gap-1.5 text-[12px] whitespace-nowrap ${
                  isActive ? "text-[#F3F4F6]" : "text-[#717680] hover:text-[#D1D5DB]"
                }`}
              >
                {tab.icon}
                {tab.label}
                {isActive && (
                  <span
                    className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full"
                    style={{ background: "#F59E0B" }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* ── Workflow Content (scrollable) ──────────────────────────── */}
        <div className="gis-scroll flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
          {/* === HISTORY WORKFLOW (Repurposed: No duplicate timeline controls) === */}
          {activeWorkflow === WORKFLOWS.HISTORY && (
            <div className="space-y-3">
              <div>
                <p className="text-[11px] leading-relaxed text-[#A1A1AA]">
                  Landsat/Sentinel derived 30m binary urban extent across the Karachi metropolitan region.
                </p>
              </div>

              {/* Temporal Summary Card */}
              <div
                className="rounded-md p-3 space-y-3"
                style={{
                  background: "#141417",
                  border: "1px solid #26262B",
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-[#71717A]">
                    Observed Extent
                  </span>
                  <span
                    className="font-mono text-[12px] font-semibold px-2 py-0.5 rounded"
                    style={{
                      background: "rgba(217, 119, 6, 0.15)",
                      color: "#F59E0B",
                      border: "1px solid rgba(217, 119, 6, 0.3)",
                    }}
                  >
                    {currentYear}
                  </span>
                </div>

                {/* Primary Metric: Observed Area */}
                <div>
                  <span className="text-[10px] text-[#71717A] block mb-0.5">
                    Observed Urban Area
                  </span>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-[28px] font-mono font-semibold tracking-tight text-[#F4F4F6] leading-none">
                      {observedAreaKm2}
                    </span>
                    <span className="text-[12px] font-mono text-[#A1A1AA]">km²</span>
                  </div>
                </div>

                {/* Secondary Metrics Grid */}
                <div
                  className="grid grid-cols-2 gap-2 pt-2.5"
                  style={{ borderTop: "1px solid #26262B" }}
                >
                  <div>
                    <span className="text-[10px] text-[#71717A] block">Detected Patches</span>
                    <span className="font-mono text-[13px] font-medium text-[#F4F4F6]">
                      {observedPatchesCount}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-[#71717A] block">Spatial Resolution</span>
                    <span className="font-mono text-[13px] font-medium text-[#F4F4F6]">
                      {spatialResolutionLabel}
                    </span>
                  </div>
                </div>
              </div>

              {/* Layer Controls: Opacity & Visibility */}
              <div
                className="rounded-md p-3 space-y-3"
                style={{
                  background: "#141417",
                  border: "1px solid #26262B",
                }}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Sliders size={12} className="text-[#A1A1AA]" />
                    <span className="text-[11px] font-medium text-[#F4F4F6]">
                      Layer Controls
                    </span>
                  </div>
                  <button
                    onClick={() => setHistoryVisible(!historyVisible)}
                    className="p-1 rounded text-[#A1A1AA] hover:text-[#F4F4F6] hover:bg-[#1F1F23] transition-colors"
                    title={historyVisible ? "Hide history layer" : "Show history layer"}
                  >
                    {historyVisible ? <Eye size={14} /> : <EyeOff size={14} className="text-[#71717A]" />}
                  </button>
                </div>

                <div>
                  <div className="flex justify-between text-[10px] mb-1.5">
                    <span className="text-[#71717A]">Layer Opacity</span>
                    <span className="font-mono text-[#A1A1AA]">
                      {Math.round(historyOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={historyOpacity}
                    disabled={!historyVisible}
                    onChange={(e) => setHistoryOpacity(Number(e.target.value))}
                    className="w-full h-1"
                    aria-label="Layer opacity slider"
                  />
                </div>
              </div>

              <div className="text-[10px] text-[#71717A] leading-normal pt-1">
                Tip: Use the bottom dock to scrub through 1995–2025 or toggle time-lapse playback.
              </div>
            </div>
          )}

          {/* === FORECAST WORKFLOW === */}
          {activeWorkflow === WORKFLOWS.FORECAST && (
            <div className="space-y-3">
              <p className="text-[11px] text-[#A1A1AA] leading-relaxed">
                Generate 2030 sprawl prediction using the CDX Logit Fusion model (CNN-LSTM + XGBoost + Contextual Attention).
              </p>

              <button
                onClick={fetchForecast}
                disabled={forecasting || backendStatus !== "online"}
                className="w-full rounded-md py-2.5 text-[12px] font-semibold transition-all
                           disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2
                           shadow-sm"
                style={{
                  background: "#D97706",
                  color: "#F4F4F6",
                }}
                onMouseOver={(e) => {
                  if (!forecasting && backendStatus === "online") {
                    e.currentTarget.style.background = "#B45309";
                  }
                }}
                onMouseOut={(e) => {
                  e.currentTarget.style.background = "#D97706";
                }}
              >
                {forecasting ? (
                  <>
                    <span className="inline-block w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Running inference…
                  </>
                ) : (
                  <>
                    <TrendingUp size={14} />
                    Run 2030 forecast
                  </>
                )}
              </button>

              {backendStatus !== "online" && backendStatus !== null && (
                <p className="text-[11px] text-[#EF4444]">
                  Backend server is offline. Run uvicorn backend.main:app to enable forecasts.
                </p>
              )}

              {/* Forecast results */}
              {forecastResult && !forecastResult.error && (
                <div
                  className="rounded-md p-3 space-y-3 mt-3"
                  style={{
                    background: "#141417",
                    border: "1px solid #26262B",
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-[#C95B63]">
                      Forecast {forecastResult.target_year}
                    </span>
                    <span className="text-[10px] font-mono text-[#71717A]">
                      {forecastResult.patches == null ? "—" : formatCount(forecastResult.patches)} patches
                    </span>
                  </div>

                  <div className="space-y-2">
                    <div>
                      <span className="text-[10px] text-[#71717A] block">Total Predicted Area (2030)</span>
                      <span className="font-mono text-[22px] font-semibold text-[#F4F4F6]">
                        {forecastResult.predicted_area_km2 == null
                          ? "—"
                          : formatKm2(forecastResult.predicted_area_km2)}
                        <span className="text-[12px] text-[#A1A1AA] ml-1">km²</span>
                      </span>
                    </div>
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[#71717A]">New Expansion</span>
                      <span className="font-mono text-[#C95B63]">
                        {forecastResult.new_expansion_km2 == null
                          ? "—"
                          : `+${formatKm2(forecastResult.new_expansion_km2)} km²`}
                      </span>
                    </div>
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[#71717A]">Detected Patches</span>
                      <span className="font-mono text-[#F4F4F6]">
                        {forecastResult.patches == null ? "—" : formatCount(forecastResult.patches)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[#71717A]">Mean P(Urban)</span>
                      <span className="font-mono text-[#F4F4F6]">
                        {forecastResult.p_urban == null
                          ? "—"
                          : `${(forecastResult.p_urban * 100).toFixed(1)}%`}
                      </span>
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-[10px] mb-1.5">
                      <span className="text-[#71717A]">Layer Opacity</span>
                      <span className="font-mono text-[#A1A1AA]">
                        {Math.round(forecastOpacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      value={forecastOpacity}
                      onChange={(e) => setForecastOpacity(Number(e.target.value))}
                      className="w-full h-1"
                      aria-label="Forecast layer opacity"
                    />
                  </div>

                  <details className="pt-2 border-t border-[#26262B]">
                    <summary className="text-[10px] text-[#71717A] cursor-pointer hover:text-[#A1A1AA] transition-colors">
                      Technical Model Logs
                    </summary>
                    <div className="mt-2 space-y-1 pl-2 border-l border-[#26262B] text-[10px]">
                      {(forecastResult.logs || []).map((line) => (
                        <p key={line} className="font-mono text-[#A1A1AA] leading-snug break-words">
                          {line}
                        </p>
                      ))}
                    </div>
                  </details>
                </div>
              )}

              {forecastResult?.error && (
                <div
                  className="rounded-md p-2.5 text-[11px]"
                  style={{
                    background: "rgba(239, 68, 68, 0.1)",
                    border: "1px solid #EF4444",
                    color: "#EF4444",
                  }}
                >
                  {forecastResult.error}
                </div>
              )}
            </div>
          )}

          {/* === SIMULATE WORKFLOW === */}
          {activeWorkflow === WORKFLOWS.SIMULATE && (
            <div className="space-y-3">
              <p className="text-[11px] text-[#A1A1AA] leading-relaxed">
                Draw a hypothetical road corridor on the map, then compute the resulting urbanization probability uplift.
              </p>

              {/* Drawing Toolbar Card */}
              <div
                className="rounded-md p-3"
                style={{
                  background: "#141417",
                  border: "1px solid #26262B",
                }}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-[#71717A]">
                    Corridor Status
                  </span>
                  {drawnRoad && (
                    <button
                      onClick={handleDrawDelete}
                      className="flex items-center gap-1 text-[10px] text-[#EF4444] hover:underline"
                    >
                      <RotateCcw size={10} />
                      Reset
                    </button>
                  )}
                </div>

                {drawnRoad ? (
                  <div className="flex items-center gap-2 text-[12px] text-[#38B2AC] font-medium">
                    <Route size={14} />
                    <span>
                      Active Corridor — {polylineLengthKm(drawnRoad.geometry?.coordinates).toFixed(1)} km
                    </span>
                  </div>
                ) : (
                  <div>
                    <p className="text-[11px] text-[#F4F4F6] font-medium">No road active</p>
                    <p className="text-[10px] text-[#71717A] mt-1">
                      Use the line tool in the top-right toolbar of the map canvas to trace a proposed road.
                    </p>
                  </div>
                )}
              </div>

              <button
                onClick={handleSimulateRoad}
                disabled={
                  simulating ||
                  backendStatus !== "online" ||
                  polylineLengthKm(drawnRoad?.geometry?.coordinates) <= 0
                }
                className="w-full rounded-md py-2.5 text-[12px] font-semibold transition-all
                           disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                style={{
                  background:
                    polylineLengthKm(drawnRoad?.geometry?.coordinates) > 0
                      ? "#26767A"
                      : "rgba(38, 118, 122, 0.25)",
                  color: "#F4F4F6",
                }}
              >
                {simulating ? (
                  <>
                    <span className="inline-block w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Simulating impact…
                  </>
                ) : (
                  <>
                    <Route size={14} />
                    Simulate growth delta
                  </>
                )}
              </button>

              {/* Simulation Result */}
              {simulationResult && !simulationResult.error && (
                <div
                  className="rounded-md p-3 space-y-2 mt-3"
                  style={{
                    background: "#141417",
                    border: "1px solid #26262B",
                  }}
                >
                  <span className="text-[11px] font-semibold text-[#5EEAD4] block">
                    Scenario Impact Analysis
                  </span>
                  <div className="space-y-1.5 pt-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[#71717A]">Mean Uplift</span>
                      <span className="font-mono text-[#5EEAD4] font-semibold">
                        +{Number(simulationResult.mean_uplift_pct || 0).toFixed(1)}%
                      </span>
                    </div>
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[#71717A]">Max Uplift</span>
                      <span className="font-mono text-[#5EEAD4] font-semibold">
                        +{Number(simulationResult.max_uplift_pct || 0).toFixed(1)}%
                      </span>
                    </div>
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[#71717A]">Affected Corridor Area</span>
                      <span className="font-mono text-[#F4F4F6]">
                        {Number(simulationResult.affected_area_km2 || 0).toLocaleString("en-US", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })} km²
                      </span>
                    </div>
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[#71717A]">Induced New Urban</span>
                      <span className="font-mono text-[#F4F4F6]">
                        +{Number(simulationResult.induced_urban_km2 || 0).toFixed(2)} km²
                      </span>
                    </div>
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[#71717A]">Patches</span>
                      <span className="font-mono text-[#F4F4F6]">
                        {formatCount(simulationResult.induced_patches || 0)}
                      </span>
                    </div>
                    {simulationResult.notice && (
                      <p className="text-[10px] text-[#A1A1AA] leading-snug pt-1">
                        {simulationResult.notice}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Precision Coordinate Readout Footer ─────────────────────── */}
        <div className="flex h-[36px] shrink-0 items-center justify-between border-t border-white/[0.08] bg-[#0C0D0F] px-3.5 font-mono text-[10.5px] leading-none text-[#9CA3AF] tabular-nums">
          <span>
            {Math.abs(viewState.latitude).toFixed(4)}°{viewState.latitude >= 0 ? "N" : "S"}  {Math.abs(viewState.longitude).toFixed(4)}°{viewState.longitude >= 0 ? "E" : "W"}
          </span>
          <span>
            ZOOM {viewState.zoom.toFixed(1)}
          </span>
        </div>
        </>
        )}
      </aside>
    </div>
  );
}
