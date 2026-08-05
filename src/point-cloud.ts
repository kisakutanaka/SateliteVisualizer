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

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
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

  // SGP4(重い処理)は UPDATE_SLICES フレームに1回しか行わない。その間を滑らかにするため、
  // 3D位置は「直近のECI位置・速度から毎フレーム外挿」、地図用の緯度経度は
  // 「前回値→今回値を毎フレーム線形補間」で埋める。どちらも eciToGeodetic のような重い変換を
  // 毎フレーム行わずに済む(そちらは計算コストが高く、全件毎フレーム呼ぶとFPSが大きく落ちる実測結果が出ている)。
  let lastEci = new Float64Array(0); // [x,y,z] per satellite (km)
  let lastVel = new Float64Array(0); // [vx,vy,vz] per satellite (km/s)
  let lastUpdateMs = new Float64Array(0); // 直近のSGP4計算時刻(シミュレーション時刻のepoch ms)
  let prevUpdateMs = new Float64Array(0); // その1つ前のSGP4計算時刻(緯度経度補間の開始点)
  let prevLat = new Float32Array(0);
  let prevLon = new Float32Array(0);
  let nextLat = new Float32Array(0);
  let nextLon = new Float32Array(0);

  function writePosition(index: number, x: number, y: number, z: number): void {
    // ECI の Z 軸(北極方向)を three.js の Y 軸(上方向)に対応させる(satellite.ts と同じ規則)
    positions[index * 3] = x / EARTH_RADIUS_KM;
    positions[index * 3 + 1] = z / EARTH_RADIUS_KM;
    positions[index * 3 + 2] = y / EARTH_RADIUS_KM;
  }

  /** SGP4で実際に軌道計算し、外挿・補間の起点(位置・速度・緯度経度)を更新する(重い処理) */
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

    prevUpdateMs[index] = lastUpdateMs[index];
    lastUpdateMs[index] = date.getTime();

    prevLat[index] = nextLat[index];
    prevLon[index] = nextLon[index];
    const geo = satellite.eciToGeodetic(result.position, gmst);
    nextLat[index] = satellite.degreesLat(geo.latitude);
    nextLon[index] = satellite.degreesLong(geo.longitude);
  }

  /** 直近のSGP4結果から位置だけを外挿する(軽い処理、毎フレーム全件に対して行う) */
  function extrapolatePosition(index: number, date: Date): void {
    const dtSeconds = (date.getTime() - lastUpdateMs[index]) / 1000;
    writePosition(
      index,
      lastEci[index * 3] + lastVel[index * 3] * dtSeconds,
      lastEci[index * 3 + 1] + lastVel[index * 3 + 1] * dtSeconds,
      lastEci[index * 3 + 2] + lastVel[index * 3 + 2] * dtSeconds,
    );
  }

  /** 前回値→今回値の緯度経度を毎フレーム線形補間する(軽い処理、毎フレーム全件に対して行う) */
  function interpolateGeodetic(index: number, date: Date): void {
    const t0 = prevUpdateMs[index];
    const t1 = lastUpdateMs[index];
    const fraction = t1 > t0 ? clamp01((date.getTime() - t0) / (t1 - t0)) : 1;

    let lon0 = prevLon[index];
    let lon1 = nextLon[index];
    // 日付変更線(±180度)をまたぐ場合、そのまま補間すると地図の反対側まで一直線に動いて見えるため、
    // 近い方向にまわり込むよう一時的に角度をずらしてから補間する
    if (lon1 - lon0 > 180) lon0 += 360;
    else if (lon0 - lon1 > 180) lon1 += 360;
    let lon = lon0 + (lon1 - lon0) * fraction;
    if (lon > 180) lon -= 360;
    else if (lon < -180) lon += 360;

    const record = records[index];
    record.lat = prevLat[index] + (nextLat[index] - prevLat[index]) * fraction;
    record.lon = lon;
  }

  function setRecords(next: BulkSatelliteRecord[]): void {
    records = next;
    const n = records.length;
    positions = new Float32Array(n * 3);
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    lastEci = new Float64Array(n * 3);
    lastVel = new Float64Array(n * 3);
    lastUpdateMs = new Float64Array(n);
    prevUpdateMs = new Float64Array(n);
    prevLat = new Float32Array(n);
    prevLon = new Float32Array(n);
    nextLat = new Float32Array(n);
    nextLon = new Float32Array(n);
    cursor = 0;

    // 切替直後に全点が原点に集まって見えないよう、最初に全件まとめて計算しておく
    const now = new Date();
    const gmst = satellite.gstime(now);
    for (let i = 0; i < n; i++) recompute(i, now, gmst);
    for (let i = 0; i < n; i++) {
      extrapolatePosition(i, now);
      interpolateGeodetic(i, now);
    }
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
      extrapolatePosition(i, date);
      interpolateGeodetic(i, date);
    }
    geometry.attributes.position.needsUpdate = true;
  }

  return { points, setRecords, update };
}
