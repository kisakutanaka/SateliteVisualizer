import type { SatelliteObject } from "./satellite.ts";

export interface UiCallbacks {
  onToggleView(): void;
  onLocateMe(): void;
}

export interface Ui {
  /** 選択中の衛星名を表示する。null で非表示。 */
  showSelection(name: string | null): void;
  /** 現在の表示モードに応じてUIを切り替える */
  setMode(mode: "3d" | "map"): void;
  /** 現在地取得の状態(取得中/エラー等)を表示する。null で非表示。 */
  setLocateStatus(message: string | null): void;
}

export function createUi(satellites: SatelliteObject[], callbacks: UiCallbacks): Ui {
  const root = document.createElement("div");
  root.id = "ui-root";
  document.body.appendChild(root);

  // --- 選択中の衛星名ラベル ---
  const selectionLabel = document.createElement("div");
  selectionLabel.id = "selection-label";
  root.appendChild(selectionLabel);

  function showSelection(name: string | null): void {
    selectionLabel.textContent = name ?? "";
    selectionLabel.style.display = name ? "block" : "none";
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

  function setMode(mode: "3d" | "map"): void {
    root.classList.toggle("mode-map", mode === "map");
    toggleViewButton.textContent = mode === "map" ? "🌍 3D表示に切替" : "🗺️ 地図表示に切替";
  }

  function setLocateStatus(message: string | null): void {
    locateStatus.textContent = message ?? "";
    locateStatus.style.display = message ? "block" : "none";
  }

  // --- フィルターパネル(検索 + 表示/非表示チェックボックス) ---
  const panel = document.createElement("div");
  panel.id = "filter-panel";
  root.appendChild(panel);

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

  return { showSelection, setMode, setLocateStatus };
}
