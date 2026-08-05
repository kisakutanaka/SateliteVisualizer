import * as THREE from "three";
import * as satellite from "satellite.js";
import type { BulkSatelliteRecord } from "./bulk-satellites.ts";

/** シーン内で地球の半径を1としているため、km→シーン座標への換算に使う */
const EARTH_RADIUS_KM = 6371;
/** 全件の位置更新を何フレームに分割して行うか(毎フレーム全件計算すると重いため) */
const UPDATE_SLICES = 30;

export interface PointCloud {
  points: THREE.Points;
  /** 表示対象の衛星を差し替える(グループ切替・密度変更時に呼ぶ) */
  setRecords(records: BulkSatelliteRecord[]): void;
  /** 毎フレーム呼ぶ。全件を少しずつ(1/UPDATE_SLICES ずつ)更新する */
  update(date: Date): void;
}

export function createPointCloud(): PointCloud {
  const geometry = new THREE.BufferGeometry();
  const material = new THREE.PointsMaterial({
    color: 0xffcc33,
    size: 0.012,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.85,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;

  let records: BulkSatelliteRecord[] = [];
  let positions = new Float32Array(0);
  let cursor = 0;

  function updateRange(start: number, end: number, date: Date): void {
    const gmst = satellite.gstime(date);
    for (let i = start; i < end; i++) {
      const record = records[i];
      const result = satellite.propagate(record.satrec, date);
      if (!result) continue;

      const { x, y, z } = result.position;
      // ECI の Z 軸(北極方向)を three.js の Y 軸(上方向)に対応させる(satellite.ts と同じ規則)
      positions[i * 3] = x / EARTH_RADIUS_KM;
      positions[i * 3 + 1] = z / EARTH_RADIUS_KM;
      positions[i * 3 + 2] = y / EARTH_RADIUS_KM;

      const geo = satellite.eciToGeodetic(result.position, gmst);
      record.lat = satellite.degreesLat(geo.latitude);
      record.lon = satellite.degreesLong(geo.longitude);
    }
  }

  function setRecords(next: BulkSatelliteRecord[]): void {
    records = next;
    positions = new Float32Array(records.length * 3);
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    cursor = 0;
    // 切替直後に全点が原点に集まって見えないよう、最初に全件まとめて計算しておく
    updateRange(0, records.length, new Date());
    geometry.attributes.position.needsUpdate = true;
  }

  function update(date: Date): void {
    if (records.length === 0) return;
    const sliceSize = Math.max(1, Math.ceil(records.length / UPDATE_SLICES));
    const start = cursor;
    const end = Math.min(start + sliceSize, records.length);
    updateRange(start, end, date);
    cursor = end >= records.length ? 0 : end;
    geometry.attributes.position.needsUpdate = true;
  }

  return { points, setRecords, update };
}
