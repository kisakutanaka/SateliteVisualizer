import * as THREE from "three";
import * as satellite from "satellite.js";

/** シーン内で地球の半径を1としているため、km→シーン座標への換算に使う */
const EARTH_RADIUS_KM = 6371;

export interface SatelliteObject {
  name: string;
  mesh: THREE.Mesh;
  /** 指定した日時における位置を計算し、mesh.position を更新する */
  update(date: Date): void;
}

export function createTleSatellite(
  name: string,
  tleLine1: string,
  tleLine2: string,
): SatelliteObject {
  const satrec = satellite.twoline2satrec(tleLine1, tleLine2);

  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.02, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0xffcc33 }),
  );
  mesh.name = name;

  function update(date: Date): void {
    const result = satellite.propagate(satrec, date);
    if (!result) return; // 軌道が減衰済みなど、計算できない場合は前回位置を維持

    const { x, y, z } = result.position;
    // ECI(地球中心慣性座標系)の Z 軸(北極方向)を three.js の Y 軸(上方向)に対応させる
    mesh.position.set(x / EARTH_RADIUS_KM, z / EARTH_RADIUS_KM, y / EARTH_RADIUS_KM);
  }

  update(new Date());

  return { name, mesh, update };
}
