import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { createTleSatellite, type SatelliteObject } from "./satellite.ts";
import { SAMPLE_TLE_LIST } from "./tle-data.ts";
import { createUi, DEFAULT_TIME_SCALE } from "./ui.ts";
import { createMapView } from "./map.ts";
import { createPointCloud } from "./point-cloud.ts";
import {
  loadBulkSatellites,
  getCatalogNumber,
  type BulkSatelliteRecord,
  type SatelliteGroup,
} from "./bulk-satellites.ts";
import "./style.css";

const EARTH_RADIUS = 1;

const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = "";

// --- レンダラー ---
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
app.appendChild(renderer.domElement);

// --- シーン ---
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000008);

// --- カメラ ---
const camera = new THREE.PerspectiveCamera(
  50,
  window.innerWidth / window.innerHeight,
  0.1,
  1000,
);
camera.position.set(0, 1.5, 4);

// --- カメラ操作 ---
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.minDistance = 1.5;
controls.maxDistance = 20;

// --- ライト ---
const ambientLight = new THREE.AmbientLight(0xffffff, 0.4);
scene.add(ambientLight);

const sunLight = new THREE.DirectionalLight(0xffffff, 1.5);
sunLight.position.set(5, 3, 5);
scene.add(sunLight);

// --- 地球 ---
const earth = new THREE.Mesh(
  new THREE.SphereGeometry(EARTH_RADIUS, 64, 64),
  new THREE.MeshStandardMaterial({ color: 0x2255aa, roughness: 0.8 }),
);
scene.add(earth);

// --- 人工衛星 ---
const satellites: SatelliteObject[] = SAMPLE_TLE_LIST.map((entry) =>
  createTleSatellite(entry.name, entry.line1, entry.line2),
);
for (const sat of satellites) {
  scene.add(sat.mesh);
}

// --- その他多数の衛星(Starlink等を含む全アクティブ衛星、点群として一括描画) ---
const pointCloud = createPointCloud();
scene.add(pointCloud.points);

let allBulkRecords: BulkSatelliteRecord[] = [];
let visibleBulkRecords: BulkSatelliteRecord[] = [];
const enabledGroups = new Set<SatelliteGroup>(["starlink", "oneweb", "iridium", "gnss", "other"]);
let densityStride = 1;

function recomputeVisibleBulkRecords(): void {
  const byGroup = new Map<SatelliteGroup, BulkSatelliteRecord[]>();
  for (const record of allBulkRecords) {
    if (!enabledGroups.has(record.group)) continue;
    const arr = byGroup.get(record.group);
    if (arr) arr.push(record);
    else byGroup.set(record.group, [record]);
  }

  visibleBulkRecords = [];
  for (const arr of byGroup.values()) {
    for (let i = 0; i < arr.length; i += densityStride) {
      visibleBulkRecords.push(arr[i]);
    }
  }
  pointCloud.setRecords(visibleBulkRecords);
}

function onGroupToggle(group: SatelliteGroup, enabled: boolean): void {
  if (enabled) enabledGroups.add(group);
  else enabledGroups.delete(group);
  recomputeVisibleBulkRecords();
}

function onDensityChange(stride: number): void {
  densityStride = stride;
  recomputeVisibleBulkRecords();
}

async function loadBulk(): Promise<void> {
  const excludeCatalogNumbers = new Set(
    SAMPLE_TLE_LIST.map((entry) => getCatalogNumber(entry.line1)),
  );
  const records = await loadBulkSatellites({
    excludeCatalogNumbers,
    onProgress: (loaded, total) => ui.setBulkLoadProgress(loaded, total),
  });
  allBulkRecords = records;

  const counts: Partial<Record<SatelliteGroup, number>> = {};
  for (const record of records) {
    counts[record.group] = (counts[record.group] ?? 0) + 1;
  }
  ui.setBulkLoadComplete(counts);
  recomputeVisibleBulkRecords();
}

// --- 衛星の選択状態(3Dビュー・地図ビュー共通) ---
let selected: SatelliteObject | null = null;

function selectSatellite(next: SatelliteObject | null): void {
  if (selected === next) return;
  selected?.setSelected(false);
  selected = next;
  selected?.setSelected(true);
  ui.showSelection(selected?.name ?? null);
  if (following) setFollowing(false); // 選択が変わったら追従は一旦解除する
}

// --- 地図モード: 選択中の衛星への追従 ---
let following = false;

function setFollowing(next: boolean): void {
  following = next;
  ui.setFollowActive(following);
}

function toggleFollow(): void {
  if (!selected) return;
  if (following) {
    setFollowing(false);
    return;
  }
  const geo = selected.geodetic;
  if (geo) mapView.zoomToLocation(geo.lat, geo.lon); // 追従開始時に一度クローズアップする
  ui.setZoomed(mapView.isZoomed());
  setFollowing(true);
}

// --- 表示モード(3Dビュー / 地図ビュー)の切り替え ---
let mode: "3d" | "map" = "3d";

function toggleView(): void {
  mode = mode === "3d" ? "map" : "3d";
  app.style.display = mode === "3d" ? "" : "none";
  mapView.container.style.display = mode === "map" ? "" : "none";
  ui.setMode(mode);
  if (mode === "map") {
    mapView.resize();
  }
}

// --- 現在地の取得(GPS) ---
function locateMe(): void {
  if (!("geolocation" in navigator)) {
    ui.setLocateStatus("この端末は位置情報に対応していません");
    return;
  }
  ui.setLocateStatus("取得中…");
  navigator.geolocation.getCurrentPosition(
    (position) => {
      const { latitude, longitude } = position.coords;
      mapView.setOwnLocation(latitude, longitude);
      mapView.zoomToLocation(latitude, longitude);
      ui.setLocateStatus(null);
      ui.setZoomed(mapView.isZoomed());
    },
    (error) => {
      ui.setLocateStatus(`位置情報を取得できませんでした(${error.message})`);
    },
    { enableHighAccuracy: false, timeout: 10000 },
  );
}

function resetZoom(): void {
  mapView.resetZoom();
  ui.setZoomed(mapView.isZoomed());
  if (following) setFollowing(false); // 全体表示に戻す=追従の意図とは矛盾するため解除する
}

// --- 地図ビュー ---
const mapView = createMapView(selectSatellite, () => {
  if (following) setFollowing(false); // 手動でドラッグしたら追従を解除する
});
mapView.container.style.display = "none";
document.body.appendChild(mapView.container);

// --- UI(検索/表示切替パネル、選択中の衛星名ラベル、モード切替・現在地ボタン) ---
const ui = createUi(satellites, {
  onToggleView: toggleView,
  onLocateMe: locateMe,
  onResetZoom: resetZoom,
  onToggleFollow: toggleFollow,
  onGroupToggle,
  onDensityChange,
  onTimeScaleChange,
});
ui.setMode(mode);

loadBulk().catch((error: unknown) => {
  console.error("衛星データの読み込みに失敗しました", error);
  ui.setBulkLoadError("その他多数の衛星の読み込みに失敗しました");
});

// --- 衛星の選択(3Dビュー: タップ/クリック) ---
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

// カメラ回転のドラッグ操作とタップ選択を区別するため、
// pointerdown から pointerup までの移動量が小さい場合のみ選択とみなす
const TAP_MOVE_THRESHOLD_PX = 6;
let pointerDownPos: { x: number; y: number } | null = null;

renderer.domElement.addEventListener("pointerdown", (event) => {
  pointerDownPos = { x: event.clientX, y: event.clientY };
});

renderer.domElement.addEventListener("pointerup", (event) => {
  if (!pointerDownPos) return;
  const dx = event.clientX - pointerDownPos.x;
  const dy = event.clientY - pointerDownPos.y;
  pointerDownPos = null;
  if (Math.hypot(dx, dy) > TAP_MOVE_THRESHOLD_PX) return; // ドラッグ操作とみなし選択しない

  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

  raycaster.setFromCamera(pointer, camera);
  const targets = satellites.filter((s) => s.mesh.visible).map((s) => s.mesh);
  const hit = raycaster.intersectObjects(targets, false)[0];
  const hitSatellite = hit
    ? (satellites.find((s) => s.mesh === hit.object) ?? null)
    : null;
  selectSatellite(hitSatellite);
});

// --- リサイズ対応 ---
window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (mode === "map") {
    mapView.resize();
  }
});

// --- アニメーションループ ---
/** 実時間に対する軌道シミュレーションの速度倍率(教育目的で動きを見やすくするため) */
let timeScale = DEFAULT_TIME_SCALE;
let simulationStart = { real: performance.now(), sim: Date.now() };

function getSimulatedDate(): Date {
  const elapsedRealMs = performance.now() - simulationStart.real;
  return new Date(simulationStart.sim + elapsedRealMs * timeScale);
}

function onTimeScaleChange(nextScale: number): void {
  // 現在のシミュレーション時刻を保ったまま速度だけ切り替える(急に時刻が飛ばないように)
  simulationStart = { real: performance.now(), sim: getSimulatedDate().getTime() };
  timeScale = nextScale;
}

function animate() {
  requestAnimationFrame(animate);

  const simulatedDate = getSimulatedDate();
  for (const sat of satellites) {
    sat.update(simulatedDate);
  }
  pointCloud.update(simulatedDate);
  mapView.updateMarkers(satellites, selected);
  if (mode === "map") {
    mapView.updateBulkMarkers(visibleBulkRecords);
    if (following && selected?.geodetic) {
      mapView.panTo(selected.geodetic.lat, selected.geodetic.lon);
    }
  }

  earth.rotation.y += 0.001;
  controls.update();
  renderer.render(scene, camera);
}
animate();
