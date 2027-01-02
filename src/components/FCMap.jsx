import { useEffect, useRef, useState } from "react";
import { FC_LOCATIONS, FC_COVERAGE_RADIUS_M } from "../data/fcLocations.js";
import { CLUSTERS } from "../data/fcStateMapping.js";

/* ═══════════════════════════════════════════════════════════════
   STOCK COVER MAP — Amazon FC locations on an India-only Leaflet map.
   Each FC is a dot with a 300km coverage circle, coloured by how many
   days of stock its cluster holds (green at the FBA Cover Days target or more, yellow from 10 days, else red).
   Hover a dot for that FC's stock, DOI and demand.
   Leaflet is loaded from a CDN at runtime, same pattern this app
   already uses for PapaParse (loadPapa in App.tsx).
═══════════════════════════════════════════════════════════════ */

export const COVER_GREEN = "#2fa86b", COVER_AMBER = "#e6a23c", COVER_RED = "#e0574f", COVER_GREY = "#8a94a6";
// Green at the cover target or more, yellow from 10 days, else red; undefined = no demand data for that cluster
export const coverColor = (d, target) => d == null ? COVER_GREY : d >= target ? COVER_GREEN : d >= Math.min(10, target) ? COVER_AMBER : COVER_RED;

// FC → the cluster it belongs to (cover is judged per cluster, not per FC)
const FC_CLUSTER = {};
Object.entries(CLUSTERS).forEach(([k, c]) => c.fcs.forEach(fc => { FC_CLUSTER[fc] = k; }));

// Keep the map on India: no world-wrapping, no panning off to other countries
const INDIA_BOUNDS = [[5.5, 67.5], [37.5, 98.5]];
const INDIA_VIEW = [[7.5, 68.5], [35.5, 97.5]];

let leafletPromise = null;
function loadLeaflet() {
  if (leafletPromise) return leafletPromise;
  leafletPromise = new Promise((resolve, reject) => {
    if (window.L) { resolve(window.L); return; }
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "https://cdn.jsdelivr.net/npm/leaflet@1.9.3/dist/leaflet.css";
    document.head.appendChild(css);
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/leaflet@1.9.3/dist/leaflet.js";
    script.onload = () => resolve(window.L);
    script.onerror = () => reject(new Error("Leaflet load failed"));
    document.head.appendChild(script);
  });
  return leafletPromise;
}

// Leaflet's own panes/controls default to z-index 400-1000, which floats above this app's
// sticky header. Pin every Leaflet layer low, and style the FC dots + hover card.
const STYLE_ID = "fc-map-style";
function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    .fc-map-scope .leaflet-pane { z-index: 1; }
    .fc-map-scope .leaflet-tile-pane { z-index: 1; }
    .fc-map-scope .leaflet-overlay-pane { z-index: 2; }
    .fc-map-scope .leaflet-marker-pane { z-index: 3; }
    .fc-map-scope .leaflet-tooltip-pane { z-index: 4; }
    .fc-map-scope .leaflet-popup-pane { z-index: 5; }
    .fc-map-scope .leaflet-top, .fc-map-scope .leaflet-bottom { z-index: 6; }
    .fc-map-scope { background: #0e1114; font-family: 'Instrument Sans', system-ui, sans-serif; }
    .fc-map-scope.light { background: #e8ecf1; }
    .fc-dot { width: 14px; height: 14px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 1px 4px rgba(0,0,0,.45); box-sizing: border-box; transition: transform .12s; }
    .fc-dot:hover { transform: scale(1.35); }
    .fc-code { position: absolute; left: 17px; top: -2px; font: 700 10px/1 'Instrument Sans', system-ui, sans-serif; color: #fff; text-shadow: 0 0 3px #000, 0 0 3px #000; display: none; pointer-events: none; }
    .fc-map-scope.z6 .fc-code { display: block; }
    .light.fc-map-scope.z6 .fc-code { color: #0f172a; text-shadow: 0 0 3px #fff, 0 0 3px #fff; }
    .fc-tip.leaflet-tooltip { background: #171b21; color: #eceff3; border: 1px solid #3d4551; border-radius: 10px; padding: 10px 12px; box-shadow: 0 8px 24px rgba(0,0,0,.4); }
    .fc-tip.leaflet-tooltip.light { background: #fff; color: #0f172a; border-color: #d0d7e2; }
    .fc-tip.leaflet-tooltip-top:before { border-top-color: #3d4551; }
    .fc-tip.leaflet-tooltip.light.leaflet-tooltip-top:before { border-top-color: #d0d7e2; }
    .fc-tip .row { display: flex; justify-content: space-between; gap: 18px; font-size: 12px; line-height: 1.7; }
    .fc-tip .row span:first-child { opacity: .62; }
    .fc-tip .row b { font-weight: 700; }
  `;
  document.head.appendChild(style);
}

const fmtN = n => Math.round(n || 0).toLocaleString("en-IN");

function MapCanvas({ height, fcInfo, clusterDays, target, dark }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [err, setErr] = useState(null);

  useEffect(() => {
    let cancelled = false, ro = null;
    ensureStyle();
    loadLeaflet().then(L => {
      if (cancelled || !containerRef.current || mapRef.current) return;
      const el = containerRef.current;
      const map = L.map(el, { zoomSnap: 0.25, minZoom: 3, maxZoom: 9, maxBounds: INDIA_BOUNDS, maxBoundsViscosity: 1, scrollWheelZoom: true, zoomControl: false });
      L.control.zoom({ position: "topleft" }).addTo(map);
      mapRef.current = map;
      // Esri gray canvas: no API key, English labels (drawn as a separate reference layer on top)
      const esri = name => L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${name}/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 9, attribution: "Tiles &copy; Esri" });
      esri(dark ? "World_Dark_Gray_Base" : "World_Light_Gray_Base").addTo(map);
      esri(dark ? "World_Dark_Gray_Reference" : "World_Light_Gray_Reference").addTo(map);
      layerRef.current = L.layerGroup().addTo(map);
      const syncZoomClass = () => el.classList.toggle("z6", map.getZoom() >= 6);
      map.on("zoomend", syncZoomClass);
      // Fit India to whatever size the box really is (it is 0px wide when first created)
      let fitted = false;
      const fit = () => {
        map.invalidateSize();
        if (!fitted && el.clientWidth > 50) {
          map.fitBounds(INDIA_VIEW, { animate: false });
          map.setMinZoom(Math.max(3, map.getZoom() - 0.5));
          fitted = true; syncZoomClass();
        }
      };
      ro = new ResizeObserver(fit);
      ro.observe(el);
      fit();
      setReady(true);
    }).catch(e => !cancelled && setErr(e.message));

    return () => {
      cancelled = true;
      if (ro) ro.disconnect();
      if (mapRef.current) { mapRef.current.remove(); mapRef.current = null; }
    };
  }, []);

  // Redraw whenever the SKU's numbers change
  useEffect(() => {
    const L = window.L, layer = layerRef.current;
    if (!ready || !L || !layer) return;
    layer.clearLayers();
    const live = !!fcInfo;
    const colorOf = fc => live ? coverColor(clusterDays?.[FC_CLUSTER[fc]], target) : COVER_AMBER;
    // circles first (background), dots after, so a big circle never steals a dot's hover
    FC_LOCATIONS.forEach(({ fc, lat, lng }) => {
      const c = colorOf(fc);
      L.circle([lat, lng], { radius: FC_COVERAGE_RADIUS_M, color: c, weight: 1, opacity: 0.55, fillColor: c, fillOpacity: 0.05, interactive: false }).addTo(layer);
    });
    FC_LOCATIONS.forEach(({ fc, lat, lng, label }) => {
      const info = fcInfo?.[fc];
      const cd = clusterDays?.[FC_CLUSTER[fc]];
      const icon = L.divIcon({
        className: "",
        html: `<div style="position:relative"><div class="fc-dot" style="background:${colorOf(fc)}"></div><span class="fc-code">${fc}</span></div>`,
        iconSize: [14, 14], iconAnchor: [7, 7],
      });
      const row = (k, v) => `<div class="row"><span>${k}</span><b>${v}</b></div>`;
      const tip = `<div style="font-weight:700;font-size:13px;margin-bottom:4px">${fc} <span style="font-weight:500;opacity:.62">· ${label}</span></div>` + (live ? [
        row("Stock here", `${fmtN(info?.stock)} units`),
        row("DOI here", info && isFinite(info.doi) ? `${info.doi.toFixed(1)} days` : "—"),
        row("Demand here", `${(info?.demand || 0).toFixed(2)}/day`),
        row(`${CLUSTERS[FC_CLUSTER[fc]]?.label || "Cluster"} cover`, cd == null ? "no data" : isFinite(cd) ? `<span style="color:${coverColor(cd, target)}">${cd.toFixed(1)} days</span>` : "no demand"),
      ].join("") : "");
      L.marker([lat, lng], { icon }).addTo(layer)
        .bindTooltip(tip, { direction: "top", offset: [0, -8], className: `fc-tip${dark ? "" : " light"}`, opacity: 1 });
    });
  }, [ready, fcInfo, clusterDays, target, dark]);

  if (err) {
    return <div style={{ padding: 20, fontSize: 11, color: "#e0837a" }}>Map failed to load: {err}</div>;
  }
  return <div className={`fc-map-scope${dark ? "" : " light"}`} ref={containerRef} style={{ width: "100%", height, minHeight: 360, borderRadius: 10, position: "relative", zIndex: 0 }} />;
}

export default function FCMap({ t, fcInfo, clusterDays, target }) {
  const [enlarged, setEnlarged] = useState(false);
  const dark = t.mode === "dark";

  return (
    <div style={{ position: "relative", height: "100%", minHeight: 460 }}>
      <MapCanvas height="100%" fcInfo={fcInfo} clusterDays={clusterDays} target={target} dark={dark} />
      <button
        onClick={() => setEnlarged(true)}
        title="Enlarge map"
        style={{
          position: "absolute", top: 10, right: 10, zIndex: 20,
          background: t.surface, border: `1px solid ${t.border2}`, borderRadius: 999,
          height: 32, padding: "0 14px", fontSize: 13, fontWeight: 600, cursor: "pointer", color: t.text,
          fontFamily: "'Instrument Sans',system-ui,sans-serif", display: "inline-flex", alignItems: "center", gap: 6,
        }}
      >⛶ Enlarge</button>

      {enlarged && (
        <div
          onClick={() => setEnlarged(false)}
          style={{
            position: "fixed", inset: 0, zIndex: 2000, background: "rgba(0,0,0,.6)",
            display: "flex", alignItems: "center", justifyContent: "center", padding: 24,
          }}
        >
          <div onClick={e => e.stopPropagation()} style={{
            background: t.surface, borderRadius: 12, border: `1px solid ${t.border}`,
            width: "min(1100px, 100%)", maxHeight: "90vh", overflow: "hidden",
            display: "flex", flexDirection: "column",
          }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px", borderBottom: `1px solid ${t.border}` }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: t.text }}>Stock cover by FC — India</div>
              <button onClick={() => setEnlarged(false)} style={{
                background: "transparent", border: "none", color: t.text3, fontSize: 18, cursor: "pointer", lineHeight: 1,
              }}>✕</button>
            </div>
            <MapCanvas height={640} fcInfo={fcInfo} clusterDays={clusterDays} target={target} dark={dark} />
          </div>
        </div>
      )}
    </div>
  );
}
