/**
 * CelesTrak から最新のTLEを取得し、次の2ファイルを上書きする。
 *   - public/data/active-satellites.tle (全アクティブ衛星)
 *   - src/tle-data.ts                   (名前付きの代表衛星)
 *
 * 使い方: npm run update-data
 * GitHub Actions(.github/workflows/deploy.yml)が1日1回、ビルド前に実行する。
 * CelesTrak は同じIPからの同じデータの取得を2時間に1回に制限しており(超えると 403)、連続実行はできない。
 *
 * 取得や検証に失敗した場合は、どのファイルも変更せずに終了コード1で終わる。
 *
 * 環境変数:
 *   TLE_SOURCE_URL    取得元の差し替え(動作確認用)
 *   TLE_FALLBACK_URL  取得元が使えないときの代替(公開中サイトのTLEなど)
 */
import { readFile, writeFile } from "node:fs/promises";

const GP_URL = "https://celestrak.org/NORAD/elements/gp.php";
const SOURCE_URL = process.env.TLE_SOURCE_URL || `${GP_URL}?GROUP=active&FORMAT=TLE`;
const FALLBACK_URL = process.env.TLE_FALLBACK_URL;

const BULK_FILE = new URL("../public/data/active-satellites.tle", import.meta.url);
const NAMED_FILE = new URL("../src/tle-data.ts", import.meta.url);

/** これより少なければ、エラーページや途中で切れた応答とみなして採用しない(2026-08時点で約16,100機) */
const MIN_SATELLITES = 10000;

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  const text = await response.text();
  if (!response.ok) {
    // CelesTrak は 403 の理由(2時間以内に取得済みなど)を本文で返すので、ログに残す
    const reason = text.slice(0, 200).replace(/\s+/g, " ").trim();
    throw new Error(`HTTP ${response.status}: ${url} ${reason}`);
  }
  return text;
}

function hasValidChecksum(line) {
  let sum = 0;
  for (const c of line.slice(0, 68)) {
    if (c >= "0" && c <= "9") sum += Number(c);
    else if (c === "-") sum += 1;
  }
  return line.length === 69 && sum % 10 === Number(line[68]);
}

/** TLEテキストを検証し、カタログ番号 → { line1, line2 } の Map にする。1件でも壊れていれば例外 */
function parseTle(text) {
  const lines = text.trimEnd().split(/\r?\n/);
  if (lines.length % 3 !== 0) throw new Error(`TLEの行数が3の倍数ではありません: ${lines.length}`);
  const entries = new Map();
  for (let i = 0; i < lines.length; i += 3) {
    const line1 = lines[i + 1].trim();
    const line2 = lines[i + 2].trim();
    const id = line1.slice(2, 7);
    const ok =
      line1.startsWith("1 ") &&
      line2.startsWith("2 ") &&
      line2.slice(2, 7) === id &&
      hasValidChecksum(line1) &&
      hasValidChecksum(line2);
    if (!ok) throw new Error(`TLEの形式が不正です(${i + 1}行目付近): ${lines[i].slice(0, 40)}`);
    entries.set(id, { line1, line2 });
  }
  return entries;
}

async function loadBulk(url) {
  const text = await download(url);
  const entries = parseTle(text);
  if (entries.size < MIN_SATELLITES) throw new Error(`衛星数が少なすぎます: ${entries.size}機`);
  return { text, entries };
}

async function loadBulkWithFallback() {
  try {
    return await loadBulk(SOURCE_URL);
  } catch (error) {
    if (!FALLBACK_URL) throw error;
    console.warn(`取得に失敗したため代替を使います: ${error.message}`);
    return loadBulk(FALLBACK_URL);
  }
}

/** 代表衛星のTLEを差し替えたソースを返す。active に無い衛星(運用終了したNOAA 19など)は個別に取得する */
async function updateNamed(source, entries) {
  const ids = [...source.matchAll(/line1: "1 (.{5})/g)].map((m) => m[1]);
  if (ids.length === 0) throw new Error("src/tle-data.ts から代表衛星を読み取れませんでした");

  let result = source;
  for (const id of ids) {
    let entry = entries.get(id);
    if (!entry) {
      try {
        entry = parseTle(await download(`${GP_URL}?CATNR=${id.trim()}&FORMAT=TLE`)).get(id);
      } catch (error) {
        console.warn(`カタログ番号 ${id} は更新できないため、既存のTLEを残します: ${error.message}`);
      }
    }
    if (!entry) continue;
    result = result
      .replace(new RegExp(`line1: "1 ${id}.*"`), () => `line1: "${entry.line1}"`)
      .replace(new RegExp(`line2: "2 ${id}.*"`), () => `line2: "${entry.line2}"`);
  }
  const today = new Date().toISOString().slice(0, 10);
  return result.replace(/取得日: \d{4}-\d{2}-\d{2}/, `取得日: ${today}`);
}

try {
  const { text, entries } = await loadBulkWithFallback();
  const named = await updateNamed(await readFile(NAMED_FILE, "utf8"), entries);
  await writeFile(BULK_FILE, text);
  await writeFile(NAMED_FILE, named);
  console.log(`TLEを更新しました: ${entries.size}機`);
} catch (error) {
  console.error(`TLEの更新に失敗しました: ${error.message}`);
  process.exitCode = 1;
}
