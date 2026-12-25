import * as THREE from "three";
import * as satellite from "satellite.js";
import type { BulkSatelliteRecord } from "./bulk-satellites.ts";

/** シーン内で地球の半径を1としているため、km→シーン座標への換算に使う */
const EARTH_RADIUS_KM = 6371;
/** 全件の位置更新を何フレームに分割して行うか(毎フレーム全件計算すると重いため) */
const UPDATE_SLICES = 30;
/** 計算できない衛星の退避先。カメラの描画範囲(far=1000)より十分遠く、画面には映らない */
const HIDDEN_POSITION = 1e6;
const RAD2DEG = 180 / Math.PI;
const TWO_PI = Math.PI * 2;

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
    size: 0.03,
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
  // 直近に計算したECI位置・速度から毎フレーム外挿(位置 = 前回位置 + 速度 × 経過時間)する。
  let lastEci = new Float64Array(0); // [x,y,z] per satellite (km)
  let lastVel = new Float64Array(0); // [vx,vy,vz] per satellite (km/s)
  let lastUpdateMs = new Float64Array(0); // 直近のSGP4計算時刻(シミュレーション時刻のepoch ms)

  function writePosition(index: number, x: number, y: number, z: number): void {
    // ECI の Z 軸(北極方向)を three.js の Y 軸(上方向)に対応させる(satellite.ts と同じ規則)
    positions[index * 3] = x / EARTH_RADIUS_KM;
    positions[index * 3 + 1] = z / EARTH_RADIUS_KM;
    positions[index * 3 + 2] = y / EARTH_RADIUS_KM;
  }

  /**
   * 地表直下点(緯度経度)を、地球を完全な球とみなす簡易式で求める。
   * WGS84の扁平率を考慮する厳密な eciToGeodetic は反復計算で比較的重く、
   * 毎フレーム16,000件呼ぶと3DのFPSが半分以下に落ちることを実測で確認したため、
   * ここでは毎フレーム呼んでも軽い近似式(atan2のみ)を使う。誤差は最大でも約0.2度程度で、
   * 多数の衛星をまとめて表示する用途では気にならない。
   */
  function approximateGeodetic(x: number, y: number, z: number, gmstRad: number): {
    lat: number;
    lon: number;
  } {
    let lonRad = Math.atan2(y, x) - gmstRad; // ECI上の経度からグリニッジ恒星時を引いて地表基準の経度にする
    lonRad = ((lonRad % TWO_PI) + TWO_PI) % TWO_PI; // 0〜2πに正規化
    if (lonRad > Math.PI) lonRad -= TWO_PI; // -π〜πに変換
    const latRad = Math.atan2(z, Math.hypot(x, y));
    return { lat: latRad * RAD2DEG, lon: lonRad * RAD2DEG };
  }

  /** SGP4で実際に軌道計算し、外挿の起点(位置・速度)を更新する(このステップだけが比較的重い処理) */
  function recompute(index: number, date: Date): void {
    const record = records[index];
    const result = satellite.propagate(record.satrec, date);
    if (!result) {
      // 減衰済みなどで計算できない。0のままだと地球の中心・赤道上に偽の点が出るため、NaNで非表示の印を付ける
      lastEci.fill(NaN, index * 3, index * 3 + 3);
      return;
    }

    const { x, y, z } = result.position;
    const { x: vx, y: vy, z: vz } = result.velocity;
    lastEci[index * 3] = x;
    lastEci[index * 3 + 1] = y;
    lastEci[index * 3 + 2] = z;
    lastVel[index * 3] = vx;
    lastVel[index * 3 + 1] = vy;
    lastVel[index * 3 + 2] = vz;
    lastUpdateMs[index] = date.getTime();
  }

  /** 直近のSGP4結果から位置・地表直下点を毎フレーム外挿する(軽い処理) */
  function extrapolate(index: number, date: Date, gmstRad: number): void {
    if (Number.isNaN(lastEci[index * 3])) {
      positions.fill(HIDDEN_POSITION, index * 3, index * 3 + 3);
      records[index].lat = NaN;
      records[index].lon = NaN;
      return;
    }

    const dtSeconds = (date.getTime() - lastUpdateMs[index]) / 1000;
    const x = lastEci[index * 3] + lastVel[index * 3] * dtSeconds;
    const y = lastEci[index * 3 + 1] + lastVel[index * 3 + 1] * dtSeconds;
    const z = lastEci[index * 3 + 2] + lastVel[index * 3 + 2] * dtSeconds;
    writePosition(index, x, y, z);

    const record = records[index];
    const geo = approximateGeodetic(x, y, z, gmstRad);
    record.lat = geo.lat;
    record.lon = geo.lon;
  }

  function setRecords(next: BulkSatelliteRecord[]): void {
    records = next;
    const n = records.length;
    positions = new Float32Array(n * 3);
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    lastEci = new Float64Array(n * 3);
    lastVel = new Float64Array(n * 3);
    lastUpdateMs = new Float64Array(n);
    cursor = 0;

    // 切替直後に全点が原点に集まって見えないよう、最初に全件まとめて計算しておく
    const now = new Date();
    const gmst = satellite.gstime(now);
    for (let i = 0; i < n; i++) recompute(i, now);
    for (let i = 0; i < n; i++) extrapolate(i, now, gmst);
    geometry.attributes.position.needsUpdate = true;
  }

  function update(date: Date): void {
    if (records.length === 0) return;

    const sliceSize = Math.max(1, Math.ceil(records.length / UPDATE_SLICES));
    const start = cursor;
    const end = Math.min(start + sliceSize, records.length);
    for (let i = start; i < end; i++) recompute(i, date);
    cursor = end >= records.length ? 0 : end;

    const gmst = satellite.gstime(date);
    for (let i = 0; i < records.length; i++) extrapolate(i, date, gmst);
    geometry.attributes.position.needsUpdate = true;
  }

  return { points, setRecords, update };
}
