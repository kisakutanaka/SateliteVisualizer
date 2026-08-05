import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { createTleSatellite } from "./satellite.ts";
import { SAMPLE_TLE } from "./tle-data.ts";
import "./style.css";

const EARTH_RADIUS = 1;
/** 実時間に対する軌道シミュレーションの速度倍率(教育目的で動きを見やすくするため) */
const TIME_SCALE = 200;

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
const iss = createTleSatellite(SAMPLE_TLE.name, SAMPLE_TLE.line1, SAMPLE_TLE.line2);
scene.add(iss.mesh);

// --- リサイズ対応 ---
window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- アニメーションループ ---
const simulationStart = { real: performance.now(), sim: Date.now() };

function animate() {
  requestAnimationFrame(animate);

  const elapsedRealMs = performance.now() - simulationStart.real;
  const simulatedDate = new Date(simulationStart.sim + elapsedRealMs * TIME_SCALE);
  iss.update(simulatedDate);

  earth.rotation.y += 0.001;
  controls.update();
  renderer.render(scene, camera);
}
animate();
