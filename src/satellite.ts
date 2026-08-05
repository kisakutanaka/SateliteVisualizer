import * as THREE from "three";
import * as satellite from "satellite.js";

/** シーン内で地球の半径を1としているため、km→シーン座標への換算に使う */
const EARTH_RADIUS_KM = 6371;

const BASE_COLOR = 0xffcc33;
const SELECTED_COLOR = 0xffffff;

export interface GeodeticPosition {
  /** 緯度(度) */
  lat: number;
  /** 経度(度) */
  lon: number;
}

export interface SatelliteObject {
  name: string;
  mesh: THREE.Mesh;
  /** 直近の update() で計算した地表直下点(緯度経度)。計算できていない場合は null */
  geodetic: GeodeticPosition | null;
  /** 指定した日時における位置を計算し、mesh.position と geodetic を更新する */
  update(date: Date): void;
  /** 選択中の見た目(ハイライト)に切り替える */
  setSelected(selected: boolean): void;
}

export function createTleSatellite(
  name: string,
  tleLine1: string,
  tleLine2: string,
): SatelliteObject {
  const satrec = satellite.twoline2satrec(tleLine1, tleLine2);

  const material = new THREE.MeshBasicMaterial({ color: BASE_COLOR });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.025, 12, 12), material);
  mesh.name = name;
  mesh.userData.satelliteName = name;

  let geodetic: GeodeticPosition | null = null;

  function update(date: Date): void {
    const result = satellite.propagate(satrec, date);
    if (!result) return; // 軌道が減衰済みなど、計算できない場合は前回位置を維持

    const { x, y, z } = result.position;
    // ECI(地球中心慣性座標系)の Z 軸(北極方向)を three.js の Y 軸(上方向)に対応させる
    mesh.position.set(x / EARTH_RADIUS_KM, z / EARTH_RADIUS_KM, y / EARTH_RADIUS_KM);

    const gmst = satellite.gstime(date);
    const location = satellite.eciToGeodetic(result.position, gmst);
    geodetic = {
      lat: satellite.degreesLat(location.latitude),
      lon: satellite.degreesLong(location.longitude),
    };
  }

  function setSelected(selected: boolean): void {
    material.color.set(selected ? SELECTED_COLOR : BASE_COLOR);
    const scale = selected ? 1.8 : 1;
    mesh.scale.setScalar(scale);
  }

  update(new Date());

  return {
    name,
    mesh,
    get geodetic() {
      return geodetic;
    },
    update,
    setSelected,
  };
}
