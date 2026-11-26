import React, { useEffect, useRef, useState } from 'react';
import { Activity, ChevronDown, Eye, EyeOff, GitCompare, Leaf, PanelLeftClose, PanelLeftOpen, SlidersHorizontal } from 'lucide-react';
import { DISTRICTS, DISTRICT_STATS, TRANSITION_CONTEXT } from '../../data/mockData';

const LAYER_COPY = {
  green_cover: 'Sentinel-2 derived 10 m urban vegetation canopy mask across Karachi metropolitan districts.',
  ndvi: 'Continuous NDVI from Sentinel-2 near-infrared and red bands. Higher values mark denser vegetation.',
  change: 'Pixel-wise canopy change between consecutive epochs: gain, loss, and no change.',
};

const DISTRICT_IDS = {
  Central: 'central',
  East: 'east',
  West: 'west',
  South: 'south',
  Malir: 'malir',
  Korangi: 'korangi',
};

const PREVIOUS_YEAR = {
  2021: '2019',
  2023: '2021',
  2024: '2023',
  2025: '2024',
  Future: '2025',
};

function formatKm(value) {
  return Number(value).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function formatCoord(lat, lng) {
  if (lat == null || lng == null) return '—  —';
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}°${ns}  ${Math.abs(lng).toFixed(4)}°${ew}`;
}

const LayerSidebar = ({
  collapsed,
  onToggleCollapsed,
  activeLayer,
  setActiveLayer,
  selectedYear,
  selectedTransition,
  selectedDistrict,
  onSelectDistrict,
  layerVisible,
  setLayerVisible,
  opacity,
  setOpacity,
  totals,
  view,
}) => {
  const yearLabel = selectedYear === 'Future' ? '2027 PRED' : selectedYear;
  const prevYear = PREVIOUS_YEAR[selectedYear];
  const deltaPct = prevYear && totals?.previousGreen
    ? ((totals.total_green - totals.previousGreen) / totals.previousGreen) * 100
    : null;
  const transition = TRANSITION_CONTEXT[selectedTransition];
  const [districtOpen, setDistrictOpen] = useState(false);
  const districtRef = useRef(null);
  const districtLabel = DISTRICTS.find((district) => district.id === selectedDistrict)?.name || 'City-Wide View';

  useEffect(() => {
    if (!districtOpen) return undefined;
    const close = (event) => {
      if (!districtRef.current?.contains(event.target)) setDistrictOpen(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [districtOpen]);

  return (
    <>
      {collapsed && (
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-label="Expand inspector"
          className="absolute top-4 left-4 z-30 flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.08] bg-[rgba(12,13,15,0.94)] text-[#A1A1AA] hover:bg-[#1B1D21] hover:text-[#F3F4F6]"
        >
          <PanelLeftOpen size={16} />
        </button>
      )}
    <aside
      className={`relative z-20 flex h-full shrink-0 flex-col overflow-hidden bg-[#0C0D0F] ${collapsed ? 'w-0 min-w-0 max-w-0 border-r-0' : 'w-[320px] min-w-[320px] max-w-[320px] border-r border-white/[0.08]'}`}
    >
      {!collapsed && (
        <>
          <header className="flex h-[60px] shrink-0 items-center justify-between border-b border-white/[0.08] px-3.5">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-[15px] font-semibold tracking-tight whitespace-nowrap text-[#F3F4F6]">Aks-e-Shajr</h1>
                <span className="inline-flex h-[18px] w-[78px] shrink-0 items-center justify-center gap-1 rounded-full border border-white/[0.12] bg-[#141518] font-mono text-[10px] leading-none text-[#A1A1AA]">
                  <span className="text-[#2E9E6B]">•</span>
                  Online
                </span>
              </div>
              <p className="mt-0.5 truncate text-[11px] leading-none whitespace-nowrap text-[#717680]">Urban Green Cover · Karachi</p>
            </div>
            <button
              type="button"
              onClick={onToggleCollapsed}
              aria-label="Collapse inspector"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-[#717680] hover:bg-[#1B1D21] hover:text-[#F3F4F6]"
            >
              <PanelLeftClose size={16} />
            </button>
          </header>

          <div className="flex h-[40px] shrink-0 items-center justify-between border-b border-white/[0.08] px-3.5">
            {[
              { id: 'green_cover', label: 'Green Cover', icon: Leaf },
              { id: 'ndvi', label: 'NDVI', icon: Activity },
              { id: 'change', label: 'Change', icon: GitCompare },
            ].map((layer) => {
              const active = activeLayer === layer.id;
              const Icon = layer.icon;
              return (
                <button
                  key={layer.id}
                  type="button"
                  onClick={() => setActiveLayer(layer.id)}
                  className={`relative inline-flex h-full shrink-0 items-center gap-1.5 text-[12px] whitespace-nowrap ${active ? 'text-[#F3F4F6]' : 'text-[#717680] hover:text-[#D1D5DB]'}`}
                >
                  <Icon size={13} className="shrink-0" />
                  {layer.label}
                  {active && <span className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-[#2E9E6B]" />}
                </button>
              );
            })}
          </div>

          <div className="gis-scroll flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
            <p className="text-[11px] leading-relaxed text-[#717680]">{LAYER_COPY[activeLayer]}</p>

            {activeLayer !== 'change' ? (
              <section className="rounded-md border border-white/[0.08] bg-[#141518] p-3">
                <div className="flex items-center justify-between">
                  <p className="text-[10px] uppercase tracking-[0.08em] text-[#6B7280]">Observed canopy</p>
                  <span
                    className={`rounded border px-2 py-0.5 font-mono text-[12px] font-semibold tabular-nums ${
                      selectedYear === 'Future'
                        ? 'border-[rgba(245,158,11,0.35)] bg-[rgba(245,158,11,0.20)] text-[#FBBF24]'
                        : 'border-[rgba(46,158,107,0.30)] bg-[rgba(46,158,107,0.16)] text-[#4ADE80]'
                    }`}
                  >
                    {yearLabel}
                  </span>
                </div>
                <div className="mt-2 flex items-end gap-2">
                  <p className="font-mono text-[26px] font-semibold leading-none tabular-nums text-[#F3F4F6]">
                    {formatKm(totals.total_green)}
                    <span className="ml-1 text-[12px] font-medium text-[#717680]">km²</span>
                  </p>
                </div>
                {deltaPct != null && (
                  <p className={`mt-2 font-mono text-[11px] tabular-nums ${deltaPct < 0 ? 'text-[#D15B5B]' : 'text-[#2E9E6B]'}`}>
                    {deltaPct < 0 ? '↓' : '↑'} {deltaPct > 0 ? '+' : ''}
                    {deltaPct.toFixed(1)}% vs {prevYear === 'Future' ? '2027' : prevYear}
                  </p>
                )}
                {selectedYear === 'Future' && (
                  <p className="mt-2 text-[11px] leading-relaxed text-[#717680]">
                    Linear forecast from 2019–2025 U-Net masks. Assumes no monsoon anomaly. Interval ±1.8 km².
                  </p>
                )}
                <div className="my-3 h-px bg-white/6" />
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="text-[11px] text-[#717680]">City Coverage</p>
                    <p className="mt-1 font-mono text-[13px] tabular-nums text-[#F3F4F6]">
                      {totals.pct.toFixed(2)}%
                    </p>
                    <p className="font-mono text-[10px] tabular-nums text-[#717680]">of 3,780 km²</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#717680]">Spatial Resolution</p>
                    <p className="mt-1 font-mono text-[13px] tabular-nums text-[#F3F4F6]">10 m × 10 m</p>
                  </div>
                </div>
              </section>
            ) : (
              <section className="rounded-md border border-white/[0.08] bg-[#141518] p-3">
                <p className="text-[10px] uppercase tracking-[0.08em] text-[#6B7280]">Transition analysis</p>
                <p className="mt-2 text-[13px] font-medium text-[#F3F4F6]">{transition?.title}</p>
                <div className="mt-2 flex items-center gap-2">
                  <span className="font-mono text-[22px] font-semibold tabular-nums text-[#F3F4F6]">{transition?.delta}</span>
                  <span className="text-[10px] uppercase tracking-[0.08em] text-[#717680]">{transition?.badge}</span>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-[#717680]">{transition?.body}</p>
              </section>
            )}

            <section className="rounded-md border border-white/[0.08] bg-[#141518] p-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <SlidersHorizontal size={12} className="text-[#A1A1AA]" />
                  <p className="text-[12px] font-medium text-[#E5E7EB]">Layer Controls</p>
                </div>
                <button
                  type="button"
                  onClick={() => setLayerVisible((value) => !value)}
                  aria-label={layerVisible ? 'Hide raster' : 'Show raster'}
                  className="rounded p-1 text-[#A1A1AA] hover:bg-[#1B1D21] hover:text-[#F3F4F6]"
                >
                  {layerVisible ? <Eye size={14} /> : <EyeOff size={14} />}
                </button>
              </div>
              <div className="mt-3 flex items-center justify-between">
                <p className="text-[11px] text-[#9CA3AF]">Layer Opacity</p>
                <span className="font-mono text-[11px] text-[#A1A1AA] tabular-nums">{Math.round(opacity * 100)}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                value={Math.round(opacity * 100)}
                onChange={(event) => setOpacity(Number(event.target.value) / 100)}
                className="aks-slider mt-2 w-full"
                aria-label="Layer opacity"
              />
            </section>

            <section className="rounded-md border border-white/[0.08] bg-[#141518] p-3">
              <p className="text-[10px] uppercase tracking-[0.08em] text-[#6B7280]">District focus</p>
              <div className="relative mt-2" ref={districtRef}>
                <button
                  type="button"
                  onClick={() => setDistrictOpen((open) => !open)}
                  className="flex w-full items-center justify-between border border-white/[0.08] bg-[#0C0D0F] px-3 py-2 text-left text-[12px] text-[#F3F4F6] hover:border-white/[0.16]"
                  aria-expanded={districtOpen}
                >
                  {districtLabel}
                  <ChevronDown size={14} className="text-[#A1A1AA]" />
                </button>
                {districtOpen && (
                  <div className="absolute right-0 bottom-full left-0 z-30 mb-1 border border-white/[0.08] bg-[#141518]">
                    <button
                      type="button"
                      onClick={() => { onSelectDistrict(''); setDistrictOpen(false); }}
                      className={`block w-full px-3 py-2 text-left text-[12px] hover:bg-[#1B1D21] ${selectedDistrict === '' ? 'text-[#F3F4F6]' : 'text-[#A1A1AA]'}`}
                    >
                      City-Wide View
                    </button>
                    {DISTRICTS.map((district) => (
                      <button
                        key={district.id}
                        type="button"
                        onClick={() => { onSelectDistrict(district.id); setDistrictOpen(false); }}
                        className={`block w-full px-3 py-2 text-left text-[12px] hover:bg-[#1B1D21] ${selectedDistrict === district.id ? 'text-[#F3F4F6]' : 'text-[#A1A1AA]'}`}
                      >
                        {district.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {(activeLayer === 'green_cover' || activeLayer === 'ndvi') && (
              <section className="rounded-md border border-white/[0.08] bg-[#141518] p-3">
                <p className="text-[10px] uppercase tracking-[0.08em] text-[#6B7280]">District breakdown</p>
                <div className="mt-2 flex flex-col">
                  {(DISTRICT_STATS[selectedYear] || []).map((row) => {
                    const id = DISTRICT_IDS[row.district];
                    const active = selectedDistrict === id;
                    const width = Math.min((row.pct_green / 30) * 100, 100);
                    return (
                      <button
                        key={row.district}
                        type="button"
                        onClick={() => onSelectDistrict(active ? '' : id)}
                        className={`grid grid-cols-[64px_1fr_42px] items-center gap-2 border-l-2 py-1.5 pr-1 pl-2 text-left ${
                          active ? 'border-[#2E9E6B] bg-[#1B1D21]' : 'border-transparent hover:bg-[#1B1D21]'
                        }`}
                      >
                        <span className={`text-[12px] ${active ? 'text-white' : 'text-[#D1D5DB]'}`}>{row.district}</span>
                        <span className="h-1 overflow-hidden rounded-full bg-[#1F2227]">
                          <span
                            className="block h-1 rounded-full bg-[#2E9E6B] transition-[width] duration-200 ease-out"
                            style={{ width: `${width}%` }}
                          />
                        </span>
                        <span className="text-right font-mono text-[11px] text-[#E5E7EB] tabular-nums">
                          {row.pct_green.toFixed(1)}%
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
          </div>

          <footer className="flex h-[36px] shrink-0 items-center justify-between border-t border-white/[0.08] bg-[#0C0D0F] px-3.5 font-mono text-[10.5px] leading-none text-[#9CA3AF] tabular-nums">
            <span>{formatCoord(view?.lat, view?.lng)}</span>
            <span>ZOOM {view?.zoom != null ? view.zoom.toFixed(1) : '—'}</span>
          </footer>
        </>
      )}
    </aside>
    </>
  );
};

export default LayerSidebar;
