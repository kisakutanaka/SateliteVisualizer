import * as satellite from "satellite.js";
import type { SatRec } from "satellite.js";

/**
 * CelesTrak の "active"(運用中の全衛星)グループ。出典: CelesTrak (https://celestrak.org/)
 * 2026-08-05 時点で約16,100機。
 *
 * ブラウザから毎回 CelesTrak に直接アクセスする設計は、同一ネットワークから
 * 複数人がアクセスすると CelesTrak 側のレート制限で 403 になることを確認したため、
 * GitHub Actions が1日1回取得した静的データ(scripts/update-tle.mjs)を `public/data/` に同梱し、
 * 実行時は自サイトから配信する(CelesTrak への実行時アクセスはしない)。
 */
const DATA_URL = `${import.meta.env.BASE_URL}data/active-satellites.tle`;

export type SatelliteGroup = "starlink" | "oneweb" | "iridium" | "gnss" | "other";

export const GROUP_LABELS: Record<SatelliteGroup, string> = {
  starlink: "Starlink",
  oneweb: "OneWeb",
  iridium: "Iridium",
  gnss: "GPS・GNSS",
  other: "その他多数の衛星",
};

export interface BulkSatelliteRecord {
  name: string;
  group: SatelliteGroup;
  satrec: SatRec;
  /** 直近の位置計算での地表直下点(度)。計算前は 0 */
  lat: number;
  lon: number;
}

function classifyGroup(name: string): SatelliteGroup {
  if (name.startsWith("STARLINK")) return "starlink";
  if (name.startsWith("ONEWEB")) return "oneweb";
  if (name.startsWith("IRIDIUM")) return "iridium";
  if (/^(GPS |NAVSTAR|BEIDOU|GLONASS|GALILEO)/.test(name)) return "gnss";
  return "other";
}

/** TLE 1行目(例: "1 25544U 98067A ...")からNORADカタログ番号を取り出す */
export function getCatalogNumber(tleLine1: string): string {
  return tleLine1.substring(2, 7).trim();
}

export interface LoadBulkSatellitesOptions {
  /** このカタログ番号の衛星は読み込まない(既存の「注目の衛星」との重複防止) */
  excludeCatalogNumbers: ReadonlySet<string>;
  onProgress?: (loaded: number, total: number) => void;
}

/** 各バッチ処理後に1フレーム分メインスレッドを解放し、UIが固まらないようにする */
function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export async function loadBulkSatellites(
  options: LoadBulkSatellitesOptions,
): Promise<BulkSatelliteRecord[]> {
  const response = await fetch(DATA_URL);
  if (!response.ok) {
    throw new Error(`衛星データの取得に失敗しました: ${response.status}`);
  }
  const text = await response.text();
  const lines = text.split("\n");
  const total = Math.floor(lines.length / 3);

  const records: BulkSatelliteRecord[] = [];
  const BATCH_SIZE = 1000;

  for (let i = 0; i < total; i++) {
    const name = lines[i * 3]?.trim();
    const line1 = lines[i * 3 + 1]?.trim();
    const line2 = lines[i * 3 + 2]?.trim();
    if (!name || !line1 || !line2) continue;

    if (options.excludeCatalogNumbers.has(getCatalogNumber(line1))) continue;

    const satrec = satellite.twoline2satrec(line1, line2);
    records.push({ name, group: classifyGroup(name), satrec, lat: 0, lon: 0 });

    if (i % BATCH_SIZE === 0) {
      options.onProgress?.(i, total);
      await yieldToMainThread();
    }
  }

  options.onProgress?.(total, total);
  return records;
}
