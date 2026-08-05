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

  // SGP4(と地表直下点の計算)は UPDATE_SLICES フレームに1回しか行わないため、
  // 直近に計算したECI位置・速度から毎フレーム位置だけを外挿(位置 = 前回位置 + 速度 × 経過時間)して滑らかに動かす。
  // 2点間を単純に線形補間するのではなく実際の速度ベクトルを使うので、軌道のカーブにも追従する。
  // 地表直下点(緯度経度、地図表示用)の計算は比較的重いため、外挿では行わずSGP4計算時のみ更新する。
  let lastEci = new Float64Array(0); // [x,y,z] per satellite (km)
  let lastVel = new Float64Array(0); // [vx,vy,vz] per satellite (km/s)
  let lastUpdateMs = new Float64Array(0); // 各衛星を最後にSGP4計算した時刻(シミュレーション時刻のepoch ms)

  function writePosition(index: number, x: number, y: number, z: number): void {
    // ECI の Z 軸(北極方向)を three.js の Y 軸(上方向)に対応させる(satellite.ts と同じ規則)
    positions[index * 3] = x / EARTH_RADIUS_KM;
    positions[index * 3 + 1] = z / EARTH_RADIUS_KM;
    positions[index * 3 + 2] = y / EARTH_RADIUS_KM;
  }

  /** SGP4で実際に軌道計算し、位置・速度・地表直下点(緯度経度)を最新化する(重い処理) */
  function recompute(index: number, date: Date, gmst: number): void {
    const record = records[index];
    const result = satellite.propagate(record.satrec, date);
    if (!result) return;

    const { x, y, z } = result.position;
    const { x: vx, y: vy, z: vz } = result.velocity;
    lastEci[index * 3] = x;
    lastEci[index * 3 + 1] = y;
    lastEci[index * 3 + 2] = z;
    lastVel[index * 3] = vx;
    lastVel[index * 3 + 1] = vy;
    lastVel[index * 3 + 2] = vz;
    lastUpdateMs[index] = date.getTime();
    writePosition(index, x, y, z);

    const geo = satellite.eciToGeodetic(result.position, gmst);
    record.lat = satellite.degreesLat(geo.latitude);
    record.lon = satellite.degreesLong(geo.longitude);
  }

  /** 直近のSGP4結果から位置だけを外挿する(軽い処理、毎フレーム全件に対して行う) */
  function extrapolate(index: number, date: Date): void {
    const dtSeconds = (date.getTime() - lastUpdateMs[index]) / 1000;
    writePosition(
      index,
      lastEci[index * 3] + lastVel[index * 3] * dtSeconds,
      lastEci[index * 3 + 1] + lastVel[index * 3 + 1] * dtSeconds,
      lastEci[index * 3 + 2] + lastVel[index * 3 + 2] * dtSeconds,
    );
  }

  function setRecords(next: BulkSatelliteRecord[]): void {
    records = next;
    positions = new Float32Array(records.length * 3);
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    lastEci = new Float64Array(records.length * 3);
    lastVel = new Float64Array(records.length * 3);
    lastUpdateMs = new Float64Array(records.length);
    cursor = 0;

    // 切替直後に全点が原点に集まって見えないよう、最初に全件まとめて計算しておく
    const now = new Date();
    const gmst = satellite.gstime(now);
    for (let i = 0; i < records.length; i++) recompute(i, now, gmst);
    geometry.attributes.position.needsUpdate = true;
  }

  function update(date: Date): void {
    if (records.length === 0) return;

    const sliceSize = Math.max(1, Math.ceil(records.length / UPDATE_SLICES));
    const start = cursor;
    const end = Math.min(start + sliceSize, records.length);
    const gmst = satellite.gstime(date);
    for (let i = start; i < end; i++) recompute(i, date, gmst);
    cursor = end >= records.length ? 0 : end;

    for (let i = 0; i < records.length; i++) {
      if (i >= start && i < end) continue; // このフレームでSGP4計算済み(=最新)なのでスキップ
      extrapolate(i, date);
    }
    geometry.attributes.position.needsUpdate = true;
  }

  return { points, setRecords, update };
}
