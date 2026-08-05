export interface TleEntry {
  name: string;
  line1: string;
  line2: string;
}

/**
 * サンプルの軌道要素(TLE)。出典: CelesTrak (https://celestrak.org/)
 * TLEは時間とともに精度が落ちるため、取得日時を記録しておく。
 * 取得日: 2026-08-05
 */
export const SAMPLE_TLE: TleEntry = {
  name: "ISS (ZARYA)",
  line1: "1 25544U 98067A   26215.79638706  .00007444  00000+0  14146-3 0  9999",
  line2: "2 25544  51.6316  64.4821 0007224   9.2337 350.8783 15.49332738579132",
};
