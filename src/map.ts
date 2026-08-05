import { feature } from "topojson-client";
import { geoEquirectangular, geoPath, type GeoPath, type GeoProjection } from "d3-geo";
import type { Topology, GeometryCollection } from "topojson-specification";
import landTopology from "world-atlas/land-110m.json";
import type { SatelliteObject } from "./satellite.ts";

const SVG_NS = "http://www.w3.org/2000/svg";

export interface MapView {
  container: HTMLElement;
  /** コンテナのサイズが変わった時に呼ぶ */
  resize(): void;
  /** 表示中の衛星の直下点マーカーを更新する(毎フレーム呼ぶ) */
  updateMarkers(satellites: SatelliteObject[], selected: SatelliteObject | null): void;
  /** 自分の位置(緯度経度)にマーカーを表示する */
  setOwnLocation(lat: number, lon: number): void;
}

export function createMapView(onSelect: (satellite: SatelliteObject) => void): MapView {
  const container = document.createElement("div");
  container.id = "map-view";

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "世界地図と人工衛星の直下点");
  container.appendChild(svg);

  const landPath = document.createElementNS(SVG_NS, "path");
  landPath.setAttribute("class", "land");
  svg.appendChild(landPath);

  const markersGroup = document.createElementNS(SVG_NS, "g");
  svg.appendChild(markersGroup);

  const ownMarker = document.createElementNS(SVG_NS, "circle");
  ownMarker.setAttribute("class", "own-location-marker");
  ownMarker.setAttribute("r", "6");
  ownMarker.style.display = "none";
  svg.appendChild(ownMarker);

  const land = feature(
    landTopology as unknown as Topology,
    landTopology.objects.land as unknown as GeometryCollection,
  );

  let projection: GeoProjection = geoEquirectangular();
  let path: GeoPath = geoPath(projection);
  const markerEls = new Map<SatelliteObject, SVGCircleElement>();

  function resize(): void {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;

    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    projection = geoEquirectangular().fitSize([width, height], { type: "Sphere" });
    path = geoPath(projection);
    landPath.setAttribute("d", path(land) ?? "");
  }

  function project(lat: number, lon: number): [number, number] | null {
    return projection([lon, lat]);
  }

  function updateMarkers(satellites: SatelliteObject[], selected: SatelliteObject | null): void {
    for (const sat of satellites) {
      let el = markerEls.get(sat);
      if (!el) {
        el = document.createElementNS(SVG_NS, "circle");
        el.setAttribute("class", "satellite-marker");
        el.setAttribute("r", "4");
        el.addEventListener("click", () => onSelect(sat));
        markersGroup.appendChild(el);
        markerEls.set(sat, el);
      }

      const visible = sat.mesh.visible && sat.geodetic !== null;
      el.style.display = visible ? "" : "none";
      const isSelected = sat === selected;
      el.classList.toggle("selected", isSelected);
      el.setAttribute("r", isSelected ? "6" : "4");
      if (!visible || !sat.geodetic) continue;

      const p = project(sat.geodetic.lat, sat.geodetic.lon);
      if (!p) continue;
      el.setAttribute("cx", String(p[0]));
      el.setAttribute("cy", String(p[1]));
    }
  }

  function setOwnLocation(lat: number, lon: number): void {
    const p = project(lat, lon);
    if (!p) return;
    ownMarker.setAttribute("cx", String(p[0]));
    ownMarker.setAttribute("cy", String(p[1]));
    ownMarker.style.display = "";
  }

  return { container, resize, updateMarkers, setOwnLocation };
}
