import type { SatelliteObject } from "./satellite.ts";

export interface Ui {
  /** 選択中の衛星名を表示する。null で非表示。 */
  showSelection(name: string | null): void;
}

export function createUi(satellites: SatelliteObject[]): Ui {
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

  return { showSelection };
}
