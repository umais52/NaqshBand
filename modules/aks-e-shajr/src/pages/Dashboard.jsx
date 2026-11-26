import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Layers, Pause, Play } from 'lucide-react';
import MapViewer from '../components/map/MapViewer';
import LayerSidebar from '../components/sidebar/LayerSidebar';
import { CITY_TOTALS, DISTRICTS, TRANSITIONS, YEARS } from '../data/mockData';
import { GIS_VIEWPORT, readGisCamera } from '../lib/gisCamera';

const CONFIGURED_TILE_BASE = import.meta.env.VITE_TILE_BASE_URL || 'https://storage.googleapis.com/aks-e-shajr';
// Dev requests go through the Vite /tiles proxy so Mapbox can read the bucket.
const TILE_BASE = import.meta.env.DEV ? '' : CONFIGURED_TILE_BASE;

const PREVIOUS_YEAR = {
  2021: '2019',
  2023: '2021',
  2024: '2023',
  2025: '2024',
  Future: '2025',
};

function resolveUrl(activeLayer, selectedYear, selectedTransition) {
  if (activeLayer === 'change') {
    const transition = TRANSITIONS.find((item) => item.id === selectedTransition);
    return transition ? `${TILE_BASE}/tiles/change/${transition.id}/{z}/{x}/{y}.png` : null;
  }
  if (activeLayer === 'ndvi') return `${TILE_BASE}/tiles/ndvi/${selectedYear}/{z}/{x}/{y}.png`;
  return `${TILE_BASE}/tiles/baseline/${selectedYear}/{z}/{x}/{y}.png`;
}

const EPOCH_TICKS = [
  { id: '2019', label: '2019' },
  { id: '2021', label: '2021' },
  { id: '2023', label: '2023' },
  { id: '2024', label: '2024' },
  { id: '2025', label: '2025' },
  { id: 'Future', label: '2027*', forecast: true },
];

function Legend({ activeLayer, selectedYear, visible, opacity }) {
  const year = selectedYear === 'Future' ? '2027 Pred.' : selectedYear;
  const hidden = !visible || opacity <= 0;
  return (
    <div className="pointer-events-none absolute bottom-4 left-4 z-20 min-w-[200px] max-w-[240px] rounded-lg border border-white/[0.08] bg-[#0C0D0F]/90 px-3 py-2.5 backdrop-blur-md">
      <p className="mb-2 flex items-center gap-1.5 text-[10px] uppercase tracking-[0.08em] text-[#6B7280]">
        <Layers size={12} />
        Active Layers
      </p>
      {hidden && <p className="text-[11px] text-[#717680]">No layers visible</p>}
      {!hidden && activeLayer === 'green_cover' && (
        <div className="flex items-center gap-2 text-[11px] whitespace-nowrap text-[#A1A1AA]">
          <span className="h-3 w-3 shrink-0 rounded-[2px] bg-[#2D8A5E]" />
          Vegetation / Green Cover ({year})
        </div>
      )}
      {!hidden && activeLayer === 'ndvi' && (
        <div>
          <div
            className="h-2 w-full"
            style={{ background: 'linear-gradient(90deg, #6B3A2A 0%, #C4A35A 38%, #7CB342 68%, #1B7A3A 100%)' }}
          />
          <div className="mt-1 flex justify-between font-mono text-[10px] tabular-nums text-[#717680]">
            <span>-0.2</span>
            <span>0.2</span>
            <span>0.6</span>
            <span>0.9</span>
          </div>
          <p className="mt-1 text-[11px] text-[#A1A1AA]">Bare → sparse → dense vegetation</p>
        </div>
      )}
      {!hidden && activeLayer === 'change' && (
        <div className="flex flex-col gap-1.5 text-[11px] text-[#A1A1AA]">
          <div className="flex items-center gap-2"><span className="h-3 w-3 rounded-[2px] bg-[#3B82F6]" />Vegetation Gain</div>
          <div className="flex items-center gap-2"><span className="h-3 w-3 rounded-[2px] bg-[#EF4444]" />Vegetation Loss</div>
          <div className="flex items-center gap-2"><span className="h-3 w-3 rounded-[2px] bg-[#525866]" />No Change</div>
        </div>
      )}
    </div>
  );
}

function TemporalDock({
  activeLayer,
  selectedYear,
  selectedTransition,
  onSelectYear,
  onSelectTransition,
  playing,
  onTogglePlay,
}) {
  const changeMode = activeLayer === 'change';
  const steps = changeMode ? TRANSITIONS : YEARS;
  const activeId = changeMode ? selectedTransition : selectedYear;
  const index = Math.max(0, steps.findIndex((step) => (changeMode ? step.id : step) === activeId));
  const readout = changeMode
    ? (TRANSITIONS.find((item) => item.id === selectedTransition)?.label ?? '')
    : selectedYear === 'Future'
      ? '2027'
      : selectedYear;

  return (
    <div className="pointer-events-none absolute bottom-4 left-1/2 z-20 w-[min(680px,calc(100%-32px))] -translate-x-1/2">
      <div className="pointer-events-auto flex h-[44px] w-full items-center gap-3 overflow-hidden rounded-lg border border-white/[0.08] bg-[#0C0D0F]/90 px-4 backdrop-blur-md">
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={playing ? 'Pause time lapse' : 'Play time lapse'}
          title={playing ? 'Pause time lapse' : 'Play time lapse'}
          className="flex shrink-0 items-center justify-center rounded p-1.5 transition-colors hover:bg-[#1F1F23]"
          style={{ color: playing ? '#34A87E' : '#A1A1AA' }}
        >
          {playing ? <Pause size={15} /> : <Play size={15} />}
        </button>
        <span className="shrink-0 whitespace-nowrap text-center font-mono text-[14px] font-semibold tabular-nums text-[#F4F4F6]">
          {readout}
        </span>
        <div className="flex min-w-[140px] flex-1 items-center">
          <input
            type="range"
            min="0"
            max={steps.length - 1}
            step="1"
            value={index}
            onChange={(event) => {
              const next = steps[Number(event.target.value)];
              if (changeMode) onSelectTransition(next.id);
              else onSelectYear(next);
            }}
            className="aks-timeline-slider w-full"
            aria-label={changeMode ? 'Transition period' : 'Temporal epoch'}
          />
        </div>
        <div className="flex shrink-0 items-center gap-1 whitespace-nowrap">
          {changeMode
            ? TRANSITIONS.map((transition) => {
                const active = selectedTransition === transition.id;
                return (
                  <button
                    key={transition.id}
                    type="button"
                    onClick={() => onSelectTransition(transition.id)}
                    className={`shrink-0 whitespace-nowrap rounded border px-1.5 py-0.5 font-mono text-[11px] tabular-nums ${
                      active
                        ? 'border-[rgba(46,158,107,0.35)] bg-[rgba(46,158,107,0.20)] text-[#4ADE80]'
                        : 'border-transparent text-[#717680] hover:text-[#F3F4F6]'
                    }`}
                  >
                    {transition.label}
                  </button>
                );
              })
            : EPOCH_TICKS.map((tick) => {
                const active = selectedYear === tick.id;
                return (
                  <React.Fragment key={tick.id}>
                    {tick.forecast && <span className="mx-1 h-4 w-px shrink-0 bg-white/15" />}
                    <button
                      type="button"
                      title={tick.forecast ? '2027 Pred.' : tick.label}
                      onClick={() => onSelectYear(tick.id)}
                      className={`shrink-0 whitespace-nowrap rounded border px-1.5 py-0.5 font-mono text-[11px] tabular-nums ${
                        active && tick.forecast
                          ? 'border-[rgba(245,158,11,0.35)] bg-[rgba(245,158,11,0.20)] text-[#FBBF24]'
                          : active
                            ? 'border-[rgba(46,158,107,0.35)] bg-[rgba(46,158,107,0.20)] text-[#4ADE80]'
                            : tick.forecast
                              ? 'border-transparent text-[#FBBF24]'
                              : 'border-transparent text-[#717680] hover:text-[#F3F4F6]'
                      }`}
                    >
                      {tick.label}
                    </button>
                  </React.Fragment>
                );
              })}
        </div>
      </div>
    </div>
  );
}

const Dashboard = () => {
  const mapRef = useRef(null);
  const [collapsed, setCollapsed] = useState(false);
  const [activeLayer, setActiveLayer] = useState('green_cover');
  const [selectedYear, setSelectedYear] = useState('2024');
  const [selectedTransition, setSelectedTransition] = useState('2023_to_2024');
  const [selectedDistrict, setSelectedDistrict] = useState('');
  const [opacity, setOpacity] = useState(0.7);
  const [layerVisible, setLayerVisible] = useState(true);
  const [playing, setPlaying] = useState(false);
  const bootCamera = readGisCamera() || GIS_VIEWPORT;
  const [view, setView] = useState({
    lat: bootCamera.center[1],
    lng: bootCamera.center[0],
    zoom: bootCamera.zoom,
  });

  const tileUrl = useMemo(
    () => resolveUrl(activeLayer, selectedYear, selectedTransition),
    [activeLayer, selectedYear, selectedTransition],
  );

  const district = DISTRICTS.find((item) => item.id === selectedDistrict);
  const districtBounds = district ? district.bounds : null;
  const previousKey = PREVIOUS_YEAR[selectedYear];
  const totals = {
    ...(CITY_TOTALS[selectedYear] || CITY_TOTALS['2024']),
    previousGreen: previousKey ? CITY_TOTALS[previousKey]?.total_green : null,
  };

  useEffect(() => {
    if (!playing) return undefined;
    const timer = window.setInterval(() => {
      if (activeLayer === 'change') {
        setSelectedTransition((current) => {
          const index = TRANSITIONS.findIndex((item) => item.id === current);
          return TRANSITIONS[(index + 1) % TRANSITIONS.length].id;
        });
        return;
      }
      setSelectedYear((current) => YEARS[(YEARS.indexOf(current) + 1) % YEARS.length]);
    }, 1600);
    return () => window.clearInterval(timer);
  }, [playing, activeLayer]);

  const skipMountResize = useRef(true);
  useEffect(() => {
    if (skipMountResize.current) {
      skipMountResize.current = false;
      return undefined;
    }
    const frame = window.requestAnimationFrame(() => mapRef.current?.resize());
    return () => window.cancelAnimationFrame(frame);
  }, [collapsed]);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#0C0D0F] text-[#F3F4F6]">
      <LayerSidebar
        collapsed={collapsed}
        onToggleCollapsed={() => setCollapsed((value) => !value)}
        activeLayer={activeLayer}
        setActiveLayer={setActiveLayer}
        selectedYear={selectedYear}
        selectedTransition={selectedTransition}
        selectedDistrict={selectedDistrict}
        onSelectDistrict={setSelectedDistrict}
        layerVisible={layerVisible}
        setLayerVisible={setLayerVisible}
        opacity={opacity}
        setOpacity={setOpacity}
        totals={totals}
        view={view}
      />

      <div className="relative min-h-0 min-w-0 flex-1">
        <MapViewer
          ref={mapRef}
          tileUrl={tileUrl}
          activeLayer={activeLayer}
          opacity={opacity}
          visible={layerVisible}
          districtBounds={districtBounds}
          onViewChange={setView}
        />

        <Link
          to="/methodology"
          className="absolute top-4 right-4 z-20 flex items-center gap-2 border border-white/10 bg-[rgba(12,13,15,0.88)] px-3 py-1.5 text-[12px] text-[#F3F4F6] backdrop-blur-[12px] hover:border-white/[0.16]"
        >
          <BookOpen size={13} />
          Methodology & Evaluation
        </Link>

        <Legend activeLayer={activeLayer} selectedYear={selectedYear} visible={layerVisible} opacity={opacity} />
        <TemporalDock
          activeLayer={activeLayer}
          selectedYear={selectedYear}
          selectedTransition={selectedTransition}
          onSelectYear={setSelectedYear}
          onSelectTransition={setSelectedTransition}
          playing={playing}
          onTogglePlay={() => setPlaying((value) => !value)}
        />

      </div>
    </div>
  );
};

export default Dashboard;
