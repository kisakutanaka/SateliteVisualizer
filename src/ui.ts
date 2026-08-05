import type { SatelliteObject } from "./satellite.ts";
import { GROUP_LABELS, type SatelliteGroup } from "./bulk-satellites.ts";

export interface DensityOption {
  label: string;
  /** この間隔で間引く(1 = 間引きなし=全部) */
  stride: number;
}

export const DENSITY_OPTIONS: DensityOption[] = [
  { label: "全部", stride: 1 },
  { label: "多め", stride: 3 },
  { label: "標準", stride: 10 },
  { label: "少なめ", stride: 40 },
];

export interface TimeScaleOption {
  label: string;
  scale: number;
}

export const TIME_SCALE_OPTIONS: TimeScaleOption[] = [
  { label: "実時間", scale: 1 },
  { label: "60倍", scale: 60 },
  { label: "200倍(標準)", scale: 200 },
  { label: "600倍", scale: 600 },
  { label: "3600倍", scale: 3600 },
  { label: "10800倍", scale: 10800 },
];
export const DEFAULT_TIME_SCALE = 200;

export interface UiCallbacks {
  onToggleView(): void;
  onLocateMe(): void;
  onResetZoom(): void;
  onToggleFollow(): void;
  onGroupToggle(group: SatelliteGroup, enabled: boolean): void;
  onDensityChange(stride: number): void;
  onTimeScaleChange(scale: number): void;
}

export interface Ui {
  /** 選択中の衛星名を表示する。null で非表示。 */
  showSelection(name: string | null): void;
  /** 現在の表示モードに応じてUIを切り替える */
  setMode(mode: "3d" | "map"): void;
  /** 現在地取得の状態(取得中/エラー等)を表示する。null で非表示。 */
  setLocateStatus(message: string | null): void;
  /** 大量衛星データの読み込み進捗を表示する */
  setBulkLoadProgress(loaded: number, total: number): void;
  /** 読み込み完了後、グループごとの件数を表示してトグル操作を有効化する */
  setBulkLoadComplete(counts: Partial<Record<SatelliteGroup, number>>): void;
  /** 読み込み失敗時のメッセージを表示する */
  setBulkLoadError(message: string): void;
  /** 地図がズームインしている間だけ「全体表示に戻す」ボタンを出す */
  setZoomed(zoomed: boolean): void;
  /** 追従モードのON/OFFに応じてボタンの見た目を切り替える */
  setFollowActive(active: boolean): void;
}

export function createUi(satellites: SatelliteObject[], callbacks: UiCallbacks): Ui {
  const root = document.createElement("div");
  root.id = "ui-root";
  document.body.appendChild(root);

  // --- 選択中の衛星名ラベル + 追従ボタン(地図モードでのみCSSで表示) ---
  const selectionLabel = document.createElement("div");
  selectionLabel.id = "selection-label";
  root.appendChild(selectionLabel);

  const selectionName = document.createElement("span");
  selectionLabel.appendChild(selectionName);

  const followButton = document.createElement("button");
  followButton.id = "follow-button";
  followButton.type = "button";
  followButton.textContent = "🎯 追従";
  followButton.addEventListener("click", () => callbacks.onToggleFollow());
  selectionLabel.appendChild(followButton);

  function showSelection(name: string | null): void {
    selectionName.textContent = name ?? "";
    selectionLabel.style.display = name ? "flex" : "none";
  }

  function setFollowActive(active: boolean): void {
    followButton.classList.toggle("active", active);
    followButton.textContent = active ? "🎯 追従中" : "🎯 追従";
  }

  // --- 表示モード切替ボタン ---
  const toggleViewButton = document.createElement("button");
  toggleViewButton.id = "toggle-view-button";
  toggleViewButton.type = "button";
  toggleViewButton.addEventListener("click", () => callbacks.onToggleView());
  root.appendChild(toggleViewButton);

  // --- 現在地ボタン(地図モードのみ表示) ---
  const locateButton = document.createElement("button");
  locateButton.id = "locate-button";
  locateButton.type = "button";
  locateButton.textContent = "現在地を表示";
  locateButton.addEventListener("click", () => callbacks.onLocateMe());
  root.appendChild(locateButton);

  const locateStatus = document.createElement("div");
  locateStatus.id = "locate-status";
  root.appendChild(locateStatus);

  // --- 全体表示に戻すボタン(地図モードでズームインしている時だけ表示) ---
  const resetZoomButton = document.createElement("button");
  resetZoomButton.id = "reset-zoom-button";
  resetZoomButton.type = "button";
  resetZoomButton.textContent = "🌐 全体表示に戻す";
  resetZoomButton.style.display = "none";
  resetZoomButton.addEventListener("click", () => callbacks.onResetZoom());
  root.appendChild(resetZoomButton);

  function setMode(mode: "3d" | "map"): void {
    root.classList.toggle("mode-map", mode === "map");
    toggleViewButton.textContent = mode === "map" ? "🌍 3D表示に切替" : "🗺️ 地図表示に切替";
  }

  function setLocateStatus(message: string | null): void {
    locateStatus.textContent = message ?? "";
    locateStatus.style.display = message ? "block" : "none";
  }

  function setZoomed(zoomed: boolean): void {
    resetZoomButton.style.display = zoomed ? "block" : "none";
  }

  // --- フィルターパネル(検索 + 表示/非表示チェックボックス) ---
  const panel = document.createElement("div");
  panel.id = "filter-panel";
  root.appendChild(panel);

  // --- シミュレーション速度 ---
  const speedRow = document.createElement("label");
  speedRow.className = "speed-row";
  speedRow.append("速さ: ");
  const speedSelect = document.createElement("select");
  for (const option of TIME_SCALE_OPTIONS) {
    const opt = document.createElement("option");
    opt.value = String(option.scale);
    opt.textContent = option.label;
    if (option.scale === DEFAULT_TIME_SCALE) opt.selected = true;
    speedSelect.appendChild(opt);
  }
  speedSelect.addEventListener("change", () => {
    callbacks.onTimeScaleChange(Number(speedSelect.value));
  });
  speedRow.appendChild(speedSelect);
  panel.appendChild(speedRow);

  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.placeholder = "衛星名で検索";
  searchInput.id = "filter-search";
  panel.appendChild(searchInput);

  const list = document.createElement("ul");
  list.id = "filter-list";
  panel.appendChild(list);

  const rows: { name: string; li: HTMLLIElement }[] = [];

  for (const sat of satellites) {
    const li = document.createElement("li");
    const label = document.createElement("label");

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = true;
    checkbox.addEventListener("change", () => {
      sat.mesh.visible = checkbox.checked;
    });

    label.appendChild(checkbox);
    label.append(sat.name);
    li.appendChild(label);
    list.appendChild(li);
    rows.push({ name: sat.name, li });
  }

  searchInput.addEventListener("input", () => {
    const query = searchInput.value.trim().toLowerCase();
    for (const row of rows) {
      row.li.style.display = row.name.toLowerCase().includes(query) ? "" : "none";
    }
  });

  // --- 大量衛星セクション(グループ表示切替 + 表示密度) ---
  const bulkSection = document.createElement("div");
  bulkSection.id = "bulk-section";
  panel.appendChild(bulkSection);

  const bulkProgress = document.createElement("div");
  bulkProgress.id = "bulk-progress";
  bulkProgress.textContent = "その他多数の衛星を読み込み中…";
  bulkSection.appendChild(bulkProgress);

  const bulkControls = document.createElement("div");
  bulkControls.id = "bulk-controls";
  bulkControls.style.display = "none";
  bulkSection.appendChild(bulkControls);

  const densityRow = document.createElement("label");
  densityRow.className = "density-row";
  densityRow.append("表示数: ");
  const densitySelect = document.createElement("select");
  for (const option of DENSITY_OPTIONS) {
    const opt = document.createElement("option");
    opt.value = String(option.stride);
    opt.textContent = option.label;
    densitySelect.appendChild(opt);
  }
  densitySelect.addEventListener("change", () => {
    callbacks.onDensityChange(Number(densitySelect.value));
  });
  densityRow.appendChild(densitySelect);
  bulkControls.appendChild(densityRow);

  const groupList = document.createElement("ul");
  groupList.id = "group-list";
  bulkControls.appendChild(groupList);

  function setBulkLoadProgress(loaded: number, total: number): void {
    bulkProgress.textContent = `その他多数の衛星を読み込み中… ${loaded.toLocaleString()} / ${total.toLocaleString()}`;
  }

  function setBulkLoadComplete(counts: Partial<Record<SatelliteGroup, number>>): void {
    bulkProgress.style.display = "none";
    bulkControls.style.display = "";

    for (const [group, label] of Object.entries(GROUP_LABELS) as [SatelliteGroup, string][]) {
      const count = counts[group] ?? 0;
      if (count === 0) continue;

      const li = document.createElement("li");
      const rowLabel = document.createElement("label");

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = true;
      checkbox.addEventListener("change", () => {
        callbacks.onGroupToggle(group, checkbox.checked);
      });

      rowLabel.appendChild(checkbox);
      rowLabel.append(`${label} (${count.toLocaleString()})`);
      li.appendChild(rowLabel);
      groupList.appendChild(li);
    }
  }

  function setBulkLoadError(message: string): void {
    bulkProgress.textContent = message;
  }

  return {
    showSelection,
    setMode,
    setLocateStatus,
    setBulkLoadProgress,
    setBulkLoadComplete,
    setBulkLoadError,
    setZoomed,
    setFollowActive,
  };
}
