"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import type * as Leaflet from "leaflet";
import {
  MEETING_POINT_KIND_VI,
  walkingDirectionsUrl,
  type MeetingSuggestion,
  type NearbyBuilding,
  type NearbyResult,
} from "@/lib/api/campus";

/**
 * "Gần tôi" map on OpenStreetMap tiles (Leaflet, no API key).
 *
 * Shows the search origin, the radius, dorm buildings that hold listings (with their count)
 * and safe meeting points. Sellers are never placed: a listing is only known by its building.
 * Leaflet touches `window`, so it is loaded on the client after mount.
 */

const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

const BUILDING_SVG =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4M10 10h4M10 14h4M10 18h4"/></svg>';
const SHIELD_SVG =
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/></svg>';

type Props = {
  result: NearbyResult;
  selectedBuildingId: number | null;
  onSelectBuilding: (id: number | null) => void;
};

/** DOM element with text content only: names typed by staff never become HTML. */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function directionsLink(lat: number, lng: number): HTMLAnchorElement {
  const a = el("a", "svm-map-link", "Chỉ đường đi bộ ↗");
  a.href = walkingDirectionsUrl(lat, lng);
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

function buildingPopup(b: NearbyBuilding, onSelect: () => void): HTMLElement {
  const box = el("div", "svm-map-popup");
  box.dataset.testid = `map-building-popup-${b.id}`;
  box.append(el("strong", "", b.name));
  box.append(el("p", "", `${b.itemCount} món · ~${b.distanceKm} km · ${b.walkMinutes} phút đi bộ`));
  const actions = el("div", "svm-map-actions");
  const show = el("button", "svm-map-button", `Xem ${b.itemCount} món ở đây`);
  show.type = "button";
  show.addEventListener("click", onSelect);
  actions.append(show, directionsLink(b.lat, b.lng));
  box.append(actions);
  return box;
}

function pointPopup(p: MeetingSuggestion, suggested: boolean): HTMLElement {
  const box = el("div", "svm-map-popup");
  box.dataset.testid = `map-point-popup-${p.id}`;
  box.append(el("strong", "", p.name));
  box.append(el("p", "", `${MEETING_POINT_KIND_VI[p.kind]} · ${p.openHours}${p.openNow ? "" : " (đang đóng cửa)"}`));
  const safety = [p.hasGuard ? "có bảo vệ" : "", p.hasCamera ? "có camera" : "", suggested ? "gợi ý cho bạn" : ""].filter(Boolean);
  if (safety.length) box.append(el("p", "svm-map-safety", safety.join(" · ")));
  if (p.buyerKm !== null) box.append(el("p", "", `Cách bạn ~${p.buyerKm} km · ${p.buyerWalkMin} phút đi bộ`));
  if (p.note) box.append(el("p", "svm-map-note", p.note));
  box.append(directionsLink(p.lat, p.lng));
  return box;
}

/** Draws origin, radius, buildings and meeting points; returns the area it framed. */
function drawMap(
L: typeof Leaflet,
m: Leaflet.Map,
group: Leaflet.LayerGroup,
result: NearbyResult,
selectedBuildingId: number | null,
onSelect: (id: number) => void,
framedKey: string,
): string {
  group.clearLayers();

  const { origin, radiusKm } = result;
  const center = L.latLng(origin.lat, origin.lng);
  L.circle(center, {
    radius: radiusKm * 1000,
    color: "#cc3b18",
    weight: 1.5,
    dashArray: "6 6",
    fillColor: "#cc3b18",
    fillOpacity: 0.05,
    interactive: false,
  }).addTo(group);
  L.circleMarker(center, { radius: 8, color: "#ffffff", weight: 3, fillColor: "#cc3b18", fillOpacity: 1 })
    .bindTooltip(origin.source === "device" ? "Vị trí hiện tại của bạn" : `Chỗ ở của bạn: ${origin.label}`)
    .addTo(group);

  const suggested = new Set(result.meetingPoints.map((p) => p.id));
  for (const p of result.mapPoints) {
    const icon = L.divIcon({
      className: "",
      html: `<span class="svm-pin svm-pin-point${suggested.has(p.id) ? " is-suggested" : ""}${p.openNow ? "" : " is-closed"}" data-testid="map-point-${p.id}">${SHIELD_SVG}</span>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
      popupAnchor: [0, -14],
    });
    L.marker([p.lat, p.lng], { icon, title: `Điểm hẹn: ${p.name}`, alt: `Điểm hẹn ${p.name}`, keyboard: true })
      .bindPopup(pointPopup(p, suggested.has(p.id)))
      .addTo(group);
  }

  for (const b of result.buildings) {
    const selected = b.id === selectedBuildingId;
    const icon = L.divIcon({
      className: "",
      html: `<span class="svm-pin svm-pin-building${selected ? " is-selected" : ""}" data-testid="map-building-${b.id}">${BUILDING_SVG}<b>${b.itemCount}</b></span>`,
      iconSize: [52, 34],
      iconAnchor: [26, 34],
      popupAnchor: [0, -32],
    });
    L.marker([b.lat, b.lng], {
      icon,
      title: `${b.name}: ${b.itemCount} món`,
      alt: `${b.name}: ${b.itemCount} món`,
      keyboard: true,
      zIndexOffset: selected ? 1000 : 500,
    })
      .bindPopup(
        buildingPopup(b, () => {
          onSelect(b.id);
          m.closePopup();
        }),
      )
      .addTo(group);
  }

  // Re-frame only when the search area changes, not when a building is picked: show the origin
  // and every marker close enough to tell apart (the radius circle stays as context around
  // them); with nothing found, show the whole radius. Bounds come from coordinates because a
  // circle has no bounds before the map has a view.
  const key = `${origin.lat},${origin.lng},${radiusKm}`;
  if (framedKey !== key) {
    const spots = [...result.buildings, ...result.mapPoints].map((x) => L.latLng(x.lat, x.lng));
    const area = spots.length ? L.latLngBounds([center, ...spots]).pad(0.25) : center.toBounds(radiusKm * 2000);
    m.fitBounds(area, { padding: [24, 24], maxZoom: 17 });
  }
  return key;
}

export function NearbyMap({ result, selectedBuildingId, onSelectBuilding }: Props) {
  const container = useRef<HTMLDivElement | null>(null);
  const leaflet = useRef<typeof Leaflet | null>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const layer = useRef<Leaflet.LayerGroup | null>(null);
  const fittedFor = useRef("");
  const onSelect = useRef(onSelectBuilding);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    onSelect.current = onSelectBuilding;
  }, [onSelectBuilding]);

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    import("leaflet")
      .then((mod) => {
        const L = (mod as unknown as { default?: typeof Leaflet }).default ?? (mod as unknown as typeof Leaflet);
        if (cancelled || !container.current || map.current) return;
        const m = L.map(container.current, { scrollWheelZoom: false, zoomSnap: 0.5 });
        m.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
        L.tileLayer(TILE_URL, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(m);
        leaflet.current = L;
        layer.current = L.layerGroup().addTo(m);
        map.current = m;
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      layer.current = null;
      fittedFor.current = "";
    };
  }, []);

  // Draw origin, radius, buildings and meeting points whenever the result changes.
  useEffect(() => {
    const L = leaflet.current;
    const m = map.current;
    const group = layer.current;
    if (!ready || !L || !m || !group) return;
    try {
      fittedFor.current = drawMap(L, m, group, result, selectedBuildingId, (id) => onSelect.current(id), fittedFor.current);
    } catch (cause) {
      // A map problem must never take the listing page down with it.
      console.error("Nearby map:", cause);
      queueMicrotask(() => setFailed(true));
    }
  }, [ready, result, selectedBuildingId]);

  return (
    <div className="relative">
      <div
        ref={container}
        data-testid="campus-map"
        role="region"
        aria-label={`Bản đồ: ${result.buildings.length} tòa KTX có đồ và ${result.mapPoints.length} điểm hẹn trong ${result.radiusKm} km`}
        className="svm-map h-[340px] w-full sm:h-[400px]"
      />
      {(!ready || failed) && (
        <div className="absolute inset-0 grid place-items-center bg-surface-2 text-sm text-muted">
          {failed ? "Không tải được bản đồ. Danh sách bên dưới vẫn dùng được." : "Đang tải bản đồ..."}
        </div>
      )}
    </div>
  );
}
