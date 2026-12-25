import { feature } from "topojson-client";
import { geoEquirectangular, geoPath, type GeoPath, type GeoProjection } from "d3-geo";
import type { Topology, GeometryCollection } from "topojson-specification";
import landTopology from "world-atlas/land-110m.json";
import type { SatelliteObject } from "./satellite.ts";
import type { BulkSatelliteRecord } from "./bulk-satellites.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const BULK_DOT_COLOR = "rgba(255, 204, 51, 0.7)";
const BULK_DOT_BASE_RADIUS_PX = 1.4;
const BULK_DOT_MAX_RADIUS_BONUS_PX = 3;

const MARKER_BASE_RADIUS_PX = 4;
const MARKER_SELECTED_RADIUS_BONUS_PX = 2;
const MARKER_MAX_ZOOM_RADIUS_BONUS_PX = 10;
const OWN_MARKER_BASE_RADIUS_PX = 6;

/** このズーム倍率を超えたら、名前付き衛星にラベルを表示する(世界表示では数が多く読めないため) */
const LABEL_MIN_ZOOM = 5;

/** 赤道での地球の円周(km)。ズーム倍率から「実際に何km四方見えているか」を逆算するのに使う */
const EARTH_CIRCUMFERENCE_KM = 40075;
/** 「現在地を表示」時にクローズアップする目安の幅(km) */
const LOCATE_ZOOM_TARGET_KM = 500;
const MIN_ZOOM = 1;
const MAX_ZOOM = 200;

interface ViewTransform {
  k: number;
  x: number;
  y: number;
}

type WorldPoint = [number, number];

export interface MapView {
  container: HTMLElement;
  /** コンテナのサイズが変わった時に呼ぶ */
  resize(): void;
  /** 表示中の衛星の直下点マーカーを更新する(毎フレーム呼ぶ) */
  updateMarkers(satellites: SatelliteObject[], selected: SatelliteObject | null): void;
  /** 大量の衛星の直下点を canvas に描画する(毎フレーム呼ぶ) */
  updateBulkMarkers(records: readonly BulkSatelliteRecord[]): void;
  /** 自分の位置(緯度経度)にマーカーを表示する */
  setOwnLocation(lat: number, lon: number): void;
  /** 指定した緯度経度を中心に、数百km四方程度までクローズアップする */
  zoomToLocation(lat: number, lon: number): void;
  /** 現在のズーム倍率を保ったまま、指定した緯度経度が画面中央に来るようパンする(追従モード用) */
  panTo(lat: number, lon: number): void;
  /** ズームを解除し、世界全体表示に戻す */
  resetZoom(): void;
  /** 現在ズームインしているか(「戻す」ボタンの表示切替に使う) */
  isZoomed(): boolean;
}

export function createMapView(
  onSelect: (satellite: SatelliteObject) => void,
  onManualPan: () => void,
): MapView {
  const container = document.createElement("div");
  container.id = "map-view";

  // --- レイヤー1(最背面): 陸地の輪郭。パス自体は再計算せず、g要素へのtransformで拡大縮小する ---
  const landSvg = document.createElementNS(SVG_NS, "svg");
  landSvg.setAttribute("role", "img");
  landSvg.setAttribute("aria-label", "世界地図と人工衛星の直下点");
  container.appendChild(landSvg);

  const landG = document.createElementNS(SVG_NS, "g");
  landSvg.appendChild(landG);
  const landPath = document.createElementNS(SVG_NS, "path");
  landPath.setAttribute("class", "land");
  landG.appendChild(landPath);

  // --- レイヤー2: 大量の衛星を canvas に描画(DOM要素を作らないので数千~数万機でも軽い) ---
  const canvas = document.createElement("canvas");
  canvas.className = "bulk-satellite-canvas";
  container.appendChild(canvas);
  const ctx = canvas.getContext("2d")!;

  // --- レイヤー3(最前面): 名前付き衛星のマーカー(クリック選択可能) + 自分の位置 ---
  // 地図(陸地)のように g のtransformで一律に拡縮すると文字やストロークまで歪んでしまうため、
  // 各マーカーの cx/cy/r を毎回 worldToScreen() 等で計算し直す(サイズはズームに応じて別途調整する)。
  const overlaySvg = document.createElementNS(SVG_NS, "svg");
  container.appendChild(overlaySvg);

  const markersGroup = document.createElementNS(SVG_NS, "g");
  overlaySvg.appendChild(markersGroup);

  const ownMarker = document.createElementNS(SVG_NS, "circle");
  ownMarker.setAttribute("class", "own-location-marker");
  ownMarker.setAttribute("r", "6");
  ownMarker.style.display = "none";
  overlaySvg.appendChild(ownMarker);

  const lowResLand = feature(
    landTopology as unknown as Topology,
    landTopology.objects.land as unknown as GeometryCollection,
  );
  let currentLandFeature = lowResLand;
  let highResLoadStarted = false;

  /** ズームイン時だけ 50m解像度(約740KB)の陸地データを読み込む(通常は110m/55KBのみ) */
  async function ensureHighResLand(): Promise<void> {
    if (highResLoadStarted) return;
    highResLoadStarted = true;
    const mod = await import("world-atlas/land-50m.json");
    const topology = mod.default as unknown as Topology;
    currentLandFeature = feature(topology, topology.objects.land as unknown as GeometryCollection);
    landPath.setAttribute("d", path(currentLandFeature) ?? "");
  }

  let projection: GeoProjection = geoEquirectangular();
  let path: GeoPath = geoPath(projection);
  let width = 0;
  let height = 0;
  const markerEls = new Map<SatelliteObject, { circle: SVGCircleElement; label: SVGTextElement }>();

  const view: ViewTransform = { k: 1, x: 0, y: 0 };
  let ownLocation: { lat: number; lon: number } | null = null;

  function clampZoom(k: number): number {
    return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
  }

  function applyLandTransform(): void {
    landG.setAttribute("transform", `translate(${view.x},${view.y}) scale(${view.k})`);
  }

  /** 投影後の「基準」座標(ズーム前)を、現在のズーム/パンを適用した画面座標に変換する */
  function worldToScreen([wx, wy]: WorldPoint): WorldPoint {
    return [wx * view.k + view.x, wy * view.k + view.y];
  }

  /** ズームインしているほどマーカーを大きくする(上限あり)。世界表示(k=1)では0 */
  function zoomRadiusBonus(maxBonus: number): number {
    return Math.min(Math.log2(Math.max(view.k, 1)) * 2, maxBonus);
  }

  function setTransform(next: ViewTransform): void {
    view.k = clampZoom(next.k);
    view.x = next.x;
    view.y = next.y;
    applyLandTransform();
    refreshOwnMarkerPosition();
    if (view.k > 3) void ensureHighResLand();
  }

  function resize(): void {
    width = container.clientWidth;
    height = container.clientHeight;
    if (width === 0 || height === 0) return;

    landSvg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    overlaySvg.setAttribute("viewBox", `0 0 ${width} ${height}`);

    const dpr = Math.min(window.devicePixelRatio, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    projection = geoEquirectangular().fitSize([width, height], { type: "Sphere" });
    path = geoPath(projection);
    landPath.setAttribute("d", path(currentLandFeature) ?? "");
    applyLandTransform();
  }

  /** ズーム前の基準座標系での投影(project)。画面座標が欲しい場合は worldToScreen() と組み合わせる */
  function project(lat: number, lon: number): WorldPoint | null {
    return projection([lon, lat]);
  }

  function updateMarkers(satellites: SatelliteObject[], selected: SatelliteObject | null): void {
    const radius = MARKER_BASE_RADIUS_PX + zoomRadiusBonus(MARKER_MAX_ZOOM_RADIUS_BONUS_PX);
    const showLabels = view.k > LABEL_MIN_ZOOM;

    for (const sat of satellites) {
      let el = markerEls.get(sat);
      if (!el) {
        const circle = document.createElementNS(SVG_NS, "circle");
        circle.setAttribute("class", "satellite-marker");
        circle.addEventListener("click", () => onSelect(sat));
        markersGroup.appendChild(circle);

        const label = document.createElementNS(SVG_NS, "text");
        label.setAttribute("class", "satellite-label");
        label.textContent = sat.name;
        markersGroup.appendChild(label);

        el = { circle, label };
        markerEls.set(sat, el);
      }

      const visible = sat.mesh.visible && sat.geodetic !== null;
      el.circle.style.display = visible ? "" : "none";
      el.label.style.display = visible && showLabels ? "" : "none";
      const isSelected = sat === selected;
      el.circle.classList.toggle("selected", isSelected);
      el.circle.setAttribute("r", String(isSelected ? radius + MARKER_SELECTED_RADIUS_BONUS_PX : radius));
      if (!visible || !sat.geodetic) continue;

      const p = project(sat.geodetic.lat, sat.geodetic.lon);
      if (!p) continue;
      const [sx, sy] = worldToScreen(p);
      el.circle.setAttribute("cx", String(sx));
      el.circle.setAttribute("cy", String(sy));
      if (showLabels) {
        el.label.setAttribute("x", String(sx + radius + 4));
        el.label.setAttribute("y", String(sy + 4));
      }
    }
  }

  function updateBulkMarkers(records: readonly BulkSatelliteRecord[]): void {
    if (width === 0 || height === 0) return;

    const radius = BULK_DOT_BASE_RADIUS_PX + zoomRadiusBonus(BULK_DOT_MAX_RADIUS_BONUS_PX);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = BULK_DOT_COLOR;
    for (const record of records) {
      if (Number.isNaN(record.lat)) continue; // 軌道計算できない衛星(減衰済みなど)は描画しない
      const p = project(record.lat, record.lon);
      if (!p) continue;
      const [sx, sy] = worldToScreen(p);
      if (sx < -10 || sx > width + 10 || sy < -10 || sy > height + 10) continue; // 画面外は描画しない
      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function refreshOwnMarkerPosition(): void {
    ownMarker.setAttribute("r", String(OWN_MARKER_BASE_RADIUS_PX + zoomRadiusBonus(MARKER_MAX_ZOOM_RADIUS_BONUS_PX)));
    if (!ownLocation) return;
    const p = project(ownLocation.lat, ownLocation.lon);
    if (!p) return;
    const [sx, sy] = worldToScreen(p);
    ownMarker.setAttribute("cx", String(sx));
    ownMarker.setAttribute("cy", String(sy));
  }

  function setOwnLocation(lat: number, lon: number): void {
    ownLocation = { lat, lon };
    ownMarker.style.display = "";
    refreshOwnMarkerPosition();
  }

  function zoomToLocation(lat: number, lon: number): void {
    const p = project(lat, lon);
    if (!p || width === 0 || height === 0) return;

    // 赤道からの緯度が高いほど、同じ経度差が表す実距離は短くなる(正距円筒図法の歪み)ため補正する
    const k = clampZoom(
      (EARTH_CIRCUMFERENCE_KM * Math.cos((lat * Math.PI) / 180)) / LOCATE_ZOOM_TARGET_KM,
    );
    setTransform({ k, x: width / 2 - p[0] * k, y: height / 2 - p[1] * k });
  }

  function panTo(lat: number, lon: number): void {
    const p = project(lat, lon);
    if (!p || width === 0 || height === 0) return;
    setTransform({ k: view.k, x: width / 2 - p[0] * view.k, y: height / 2 - p[1] * view.k });
  }

  function resetZoom(): void {
    setTransform({ k: 1, x: 0, y: 0 });
  }

  function isZoomed(): boolean {
    return view.k > MIN_ZOOM;
  }

  // --- ドラッグでパン、ホイール/ピンチでズーム ---
  const activePointers = new Map<number, { x: number; y: number }>();
  let dragLast: { x: number; y: number } | null = null;
  let pinchStart: { distance: number; k: number; midpoint: WorldPoint } | null = null;

  function pointerMidpoint(): { x: number; y: number } {
    const pts = [...activePointers.values()];
    return { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
  }

  function pointerDistance(): number {
    const pts = [...activePointers.values()];
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  container.addEventListener("pointerdown", (event) => {
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    // container ではなく押された要素自身にキャプチャする。container にキャプチャすると click も
    // container 宛てになり、衛星マーカーの click(選択)が発火しなくなる。move/up は container までバブルする
    (event.target as Element).setPointerCapture(event.pointerId);

    if (activePointers.size === 1) {
      dragLast = { x: event.clientX, y: event.clientY };
    } else if (activePointers.size === 2) {
      dragLast = null;
      const mid = pointerMidpoint();
      pinchStart = { distance: pointerDistance(), k: view.k, midpoint: [mid.x, mid.y] };
    }
  });

  container.addEventListener("pointermove", (event) => {
    if (!activePointers.has(event.pointerId)) return;
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (activePointers.size === 2 && pinchStart) {
      const distance = pointerDistance();
      const mid = pointerMidpoint();
      const rect = container.getBoundingClientRect();
      const midX = mid.x - rect.left;
      const midY = mid.y - rect.top;

      const nextK = clampZoom(pinchStart.k * (distance / pinchStart.distance));
      // ピンチの中心点が画面上で動かないように translate を再計算する
      const worldMidX = (midX - view.x) / view.k;
      const worldMidY = (midY - view.y) / view.k;
      setTransform({ k: nextK, x: midX - worldMidX * nextK, y: midY - worldMidY * nextK });
    } else if (activePointers.size === 1 && dragLast) {
      const dx = event.clientX - dragLast.x;
      const dy = event.clientY - dragLast.y;
      dragLast = { x: event.clientX, y: event.clientY };
      setTransform({ k: view.k, x: view.x + dx, y: view.y + dy });
      onManualPan(); // 手動でドラッグしたら追従モードを解除する合図(main.ts側で判断)
    }
  });

  function endPointer(event: PointerEvent): void {
    activePointers.delete(event.pointerId);
    if (activePointers.size < 2) pinchStart = null;
    if (activePointers.size === 1) {
      const [remaining] = activePointers.values();
      dragLast = { x: remaining.x, y: remaining.y };
    } else if (activePointers.size === 0) {
      dragLast = null;
    }
  }
  container.addEventListener("pointerup", endPointer);
  container.addEventListener("pointercancel", endPointer);

  container.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const rect = container.getBoundingClientRect();
      const cx = event.clientX - rect.left;
      const cy = event.clientY - rect.top;

      const nextK = clampZoom(view.k * Math.pow(1.0015, -event.deltaY));
      const worldX = (cx - view.x) / view.k;
      const worldY = (cy - view.y) / view.k;
      setTransform({ k: nextK, x: cx - worldX * nextK, y: cy - worldY * nextK });
    },
    { passive: false },
  );

  return {
    container,
    resize,
    updateMarkers,
    updateBulkMarkers,
    setOwnLocation,
    zoomToLocation,
    panTo,
    resetZoom,
    isZoomed,
  };
}
