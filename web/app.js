// 上海行政区划 + 静安酒吧分布 · 可视化
// 数据来自上级目录 ../data（需从项目根目录用 server.py 起本地服务，见 README）

const JINGAN = "310106";            // 静安区 adcode
const ACCENT = "#c4553a";
const SLATE = "#2e4a5c";
// 每个区一种颜色（16 色，相邻区颜色不重复）；填色透明度可调
const PALETTE = ["#e07a5f", "#3d9970", "#5b8def", "#f2cc8f", "#9b6bcc", "#e9a3c9", "#4fb3bf", "#a3c45a", "#f4a259", "#6d8fa3", "#c9b458", "#8c5e58", "#78c2a4", "#b5838d", "#86a8e7", "#cbd18f"];
const CORE_CENTER = [121.47, 31.23];  // 上海核心区（WGS-84）
const FILL_OPACITY = 0.3;
const JINGAN_OPACITY = 0.42;
const DATA = {
  districts: "../data/shanghai_districts.geojson",
  barsDir: "../data/",
};
// adcode -> 酒吧 CSV 文件名前缀（与 main.py 的 DISTRICTS 一致）；没有 CSV 的区会被跳过
const BAR_FILES = {
  "310101": "huangpu", "310104": "xuhui", "310105": "changning", "310106": "jingan",
  "310107": "putuo", "310109": "hongkou", "310110": "yangpu", "310112": "minhang",
  "310113": "baoshan", "310114": "jiading", "310115": "pudong", "310116": "jinshan",
  "310117": "songjiang", "310118": "qingpu", "310120": "fengxian", "310151": "chongming",
};

// ---------- 坐标：GCJ-02（高德）→ WGS-84（maps.black / OSM 底图） ----------
const PI = Math.PI;
const AXIS = 6378245.0;
const EE = 0.00669342162296594323;
const outOfChina = (lng, lat) => lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;

function transformLat(x, y) {
  let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  r += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3;
  r += ((20 * Math.sin(y * PI) + 40 * Math.sin((y / 3) * PI)) * 2) / 3;
  r += ((160 * Math.sin((y / 12) * PI) + 320 * Math.sin((y * PI) / 30)) * 2) / 3;
  return r;
}
function transformLng(x, y) {
  let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  r += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3;
  r += ((20 * Math.sin(x * PI) + 40 * Math.sin((x / 3) * PI)) * 2) / 3;
  r += ((150 * Math.sin((x / 12) * PI) + 300 * Math.sin((x / 30) * PI)) * 2) / 3;
  return r;
}
function gcj02ToWgs84(lng, lat) {
  if (outOfChina(lng, lat)) return [lng, lat];
  let dLat = transformLat(lng - 105, lat - 35);
  let dLng = transformLng(lng - 105, lat - 35);
  const radLat = (lat / 180) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180) / (((AXIS * (1 - EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180) / ((AXIS / sqrtMagic) * Math.cos(radLat) * PI);
  return [lng - dLng, lat - dLat];
}

// ---------- 数据读取 ----------
// 递归地对 GeoJSON 坐标做变换
function mapCoords(c, fn) {
  return typeof c[0] === "number" ? fn(c) : c.map((x) => mapCoords(x, fn));
}
// 递归求外包矩形
function bboxOf(coords, box = [Infinity, Infinity, -Infinity, -Infinity]) {
  if (typeof coords[0] === "number") {
    box[0] = Math.min(box[0], coords[0]);
    box[1] = Math.min(box[1], coords[1]);
    box[2] = Math.max(box[2], coords[0]);
    box[3] = Math.max(box[3], coords[1]);
  } else {
    coords.forEach((c) => bboxOf(c, box));
  }
  return box;
}
// 极简 CSV 解析（支持双引号与 "" 转义）
function parseCSV(text) {
  text = text.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.length > 1 || r[0]);
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

async function loadDistricts() {
  const gj = await (await fetch(DATA.districts)).json();
  gj.features.forEach((f, i) => {
    f.properties.color = PALETTE[i % PALETTE.length];
    f.geometry.coordinates = mapCoords(f.geometry.coordinates, ([x, y]) => gcj02ToWgs84(x, y));
  });
  return gj;
}

// 读取所有区的酒吧 CSV，合并为一个 FeatureCollection（每个要素带 adcode 便于按区统计）
async function loadBars() {
  const perDistrict = await Promise.all(
    Object.entries(BAR_FILES).map(async ([adcode, slug]) => {
      const res = await fetch(`${DATA.barsDir}${slug}_bars.csv`);
      if (!res.ok) {
        console.warn(`跳过 ${slug}：未找到酒吧数据（HTTP ${res.status}）`);
        return [];
      }
      const rows = parseCSV(await res.text());
      return rows
        .map((r) => ({ ...r, lng: parseFloat(r.lng), lat: parseFloat(r.lat) }))
        .filter((r) => Number.isFinite(r.lng) && Number.isFinite(r.lat))
        .map((r) => ({
          type: "Feature",
          properties: {
            name: r.name,
            address: r.address === "[]" ? "" : r.address,
            category: r.type.split(";").pop(),
            tel: r.tel,
            adcode,
            src: r.matched.startsWith("type:") ? "main" : "kw",
          },
          geometry: { type: "Point", coordinates: gcj02ToWgs84(r.lng, r.lat) },
        }));
    }),
  );
  return { type: "FeatureCollection", features: perDistrict.flat() };
}

// ---------- 地图 ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const mobile = () => matchMedia("(max-width: 720px)").matches;
const padding = () => (mobile() ? { top: 84, bottom: 80, left: 24, right: 24 } : { top: 90, bottom: 80, left: 40, right: 40 });
// 酒吧信息气泡（悬停与搜索共用）
const barHtml = (p) => `<strong>${esc(p.name)}</strong>
  <div class="meta">${esc(p.category)}${p.src === "kw" ? " · 关键词补漏" : ""}</div>
  ${p.address ? `<div class="addr">${esc(p.address)}</div>` : ""}
  ${p.tel ? `<div class="tel">☎ ${esc(p.tel)}</div>` : ""}`;

// 等 maps.black 组件把 MapLibre 实例暴露出来（可能已设置 el.map，也可能稍后派发 map 事件）
function waitForMap(el, timeoutMs = 20000) {
  if (el.map) return Promise.resolve(el.map);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("地图组件初始化超时（请确认已用 server.py 启动本地服务）")), timeoutMs);
    el.addEventListener("map", (e) => {
      clearTimeout(timer);
      resolve(e.detail?.map ?? el.map);
    }, { once: true });
  });
}

// 等样式就绪即可加图层（不依赖 load 事件：它可能在挂监听前已触发，或被瓦片加载拖住）
function waitForStyle(map, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("地图样式加载超时")), timeoutMs);
    const check = () => {
      if (map.isStyleLoaded()) {
        clearTimeout(timer);
        resolve();
      } else {
        setTimeout(check, 100);
      }
    };
    check();
  });
}

// 版权栏默认收起成小 ⓘ（只收一次；用户仍可点开看署名）
// 注意：maps.black 的控件渲染在组件自己的 shadow DOM 内，外部 CSS 选择器进不去
function collapseAttribution(el) {
  const root = el.shadowRoot;
  if (!root) return;
  const apply = () => {
    const c = root.querySelector(".maplibregl-ctrl-attrib");
    if (!c) return false;
    if (c.open) c.open = false;
    c.classList.remove("maplibregl-compact-show");
    return true;
  };
  if (apply()) return;
  // 控件是样式加载完后才插入的，等它出现再收
  const mo = new MutationObserver(() => {
    if (apply()) mo.disconnect();
  });
  mo.observe(root, { childList: true, subtree: true });
  setTimeout(() => mo.disconnect(), 30000);
}

async function main() {
  const el = document.getElementById("map");
  const map = await waitForMap(el);
  collapseAttribution(el);

  const [districts, bars] = await Promise.all([loadDistricts(), loadBars()]);
  await waitForStyle(map);

  // ----- 数据源 -----
  map.addSource("districts", { type: "geojson", data: districts });
  map.addSource("bars", { type: "geojson", data: bars });

  const isJG = ["==", ["get", "adcode"], JINGAN];
  // 区划：每区一色纯填充，无描边；静安略深
  map.addLayer({
    id: "district-fill", type: "fill", source: "districts",
    paint: {
      "fill-color": ["get", "color"],
      "fill-opacity": ["case", isJG, JINGAN_OPACITY, FILL_OPACITY],
    },
  });

  // 酒吧：点位
  const radius = ["interpolate", ["linear"], ["zoom"], 8, 3.2, 10, 4.6, 12, 6, 14, 8];
  map.addLayer({
    id: "bars-kw", type: "circle", source: "bars", filter: ["==", ["get", "src"], "kw"],
    paint: { "circle-color": "#fbf8f4", "circle-stroke-color": ACCENT, "circle-stroke-width": 1.4, "circle-radius": radius },
  });
  map.addLayer({
    id: "bars-main", type: "circle", source: "bars", filter: ["==", ["get", "src"], "main"],
    paint: { "circle-color": ACCENT, "circle-stroke-color": "#fff", "circle-stroke-width": 1, "circle-radius": radius, "circle-opacity": 0.95 },
  });

  // ----- 区名标签（DOM，随地图移动投影） -----
  const barCount = {};
  bars.features.forEach((f) => { barCount[f.properties.adcode] = (barCount[f.properties.adcode] || 0) + 1; });
  const labelBox = document.getElementById("labels");
  const labels = districts.features.map((f) => {
    const isJg = f.properties.adcode === JINGAN;
    const n = barCount[f.properties.adcode] || 0;
    const b = bboxOf(f.geometry.coordinates);
    const span = document.createElement("span");
    span.className = "lbl" + (isJg ? " jingan" : "");
    span.innerHTML = esc(f.properties.name) + (n ? `<em>${n}</em>` : "");
    labelBox.appendChild(span);
    return { span, lngLat: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] };
  });
  const placeLabels = () => {
    for (const { span, lngLat } of labels) {
      const p = map.project(lngLat);
      span.style.transform = `translate(${p.x}px, ${p.y}px)`;
    }
  };
  map.on("move", placeLabels);
  map.on("resize", placeLabels);
  placeLabels();

  // ----- 悬停提示 -----
  const tip = document.getElementById("tip");
  const showTip = (html, pt) => {
    tip.innerHTML = html;
    tip.hidden = false;
    tip.style.left = `${pt.x}px`;
    tip.style.top = `${pt.y}px`;
  };
  const hideTip = () => { tip.hidden = true; };

  // 鼠标悬停 / 触屏点击：只认酒吧点位，行政区无交互
  const BAR_LAYERS = ["bars-main", "bars-kw"];
  const inspect = (pt) => {
    const bar = map.queryRenderedFeatures(pt, { layers: BAR_LAYERS })[0];
    map.getCanvas().style.cursor = bar ? "pointer" : "";
    if (bar) {
      showTip(barHtml(bar.properties), pt);
    } else {
      hideTip();
    }
  };
  map.on("mousemove", (e) => inspect(e.point));
  map.on("click", (e) => inspect(e.point));
  map.getCanvasContainer().addEventListener("mouseleave", hideTip);

  // ----- 搜索：行政区 / 酒吧名 / 地址 / 类型 -----
  const searchEl = document.getElementById("q");
  const resultsEl = document.getElementById("results");
  const searchBox = document.querySelector(".search");
  const toggleBtn = searchBox.querySelector(".toggle");
  const openSearch = () => { searchBox.classList.add("open"); searchEl.focus(); };
  const fitTo = (box) => map.fitBounds([[box[0], box[1]], [box[2], box[3]]], { padding: padding(), duration: 1400, maxZoom: 12.5 });
  const closeSearch = () => {
    searchEl.value = "";
    renderResults("");
    searchEl.blur();
    searchBox.classList.remove("open");
  };
  toggleBtn.addEventListener("click", () => (searchBox.classList.contains("open") ? closeSearch() : openSearch()));
  let results = [];
  const norm = (s) => String(s ?? "").toLowerCase();
  const renderResults = (raw) => {
    const key = norm(raw.trim());
    if (!key) {
      results = [];
      resultsEl.hidden = true;
      resultsEl.innerHTML = "";
      return;
    }
    const ds = districts.features
      .filter((f) => norm(f.properties.name).includes(key))
      .map((f) => ({ kind: "district", f }));
    const bs = bars.features
      .filter((f) => [f.properties.name, f.properties.address, f.properties.category].some((s) => norm(s).includes(key)))
      .slice(0, 10)
      .map((f) => ({ kind: "bar", f }));
    results = [...ds, ...bs].slice(0, 10);
    resultsEl.innerHTML = results.length
      ? results.map((r, i) => {
          const p = r.f.properties;
          const tag = r.kind === "district" ? "行政区" : p.category;
          return `<li data-i="${i}"><b>${esc(p.name)}</b><span>${esc(tag)}</span></li>`;
        }).join("")
      : `<li class="empty">没有匹配结果</li>`;
    resultsEl.hidden = false;
  };
  const pick = (r) => {
    resultsEl.hidden = true;
    if (r.kind === "district") {
      searchEl.value = r.f.properties.name;
      fitTo(bboxOf(r.f.geometry.coordinates));
    } else {
      const c = r.f.geometry.coordinates;
      searchEl.value = r.f.properties.name;
      hideTip();
      map.flyTo({ center: c, zoom: 16, duration: 1200 });
      map.once("moveend", () => showTip(barHtml(r.f.properties), map.project(c)));
    }
  };
  searchEl.addEventListener("input", () => renderResults(searchEl.value));
  searchEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && results[0]) pick(results[0]);
    if (e.key === "Escape") closeSearch();
  });
  resultsEl.addEventListener("mousedown", (e) => {
    const li = e.target.closest("li[data-i]");
    if (!li) return;
    e.preventDefault();
    pick(results[+li.dataset.i]);
  });
  document.addEventListener("mousedown", (e) => {
    if (e.target.closest(".search")) return;
    resultsEl.hidden = true;
    if (!searchEl.value.trim()) searchBox.classList.remove("open");
  });

  // 初始：整个上海铺满
  // 初始镜头：上海核心区（人民广场一带）
  map.jumpTo({ center: CORE_CENTER, zoom: mobile() ? 10.8 : 11.6 });

  // 容器尺寸跟随视口（组件初始化时可能测量不准）
  map.resize();
  window.addEventListener("resize", () => map.resize());
}

main().catch((err) => {
  console.error(err);
  const status = document.getElementById("status");
  status.textContent = "加载失败：" + err.message + "（请用 python3 server.py 启动本地服务后访问 web/index.html）";
  status.hidden = false;
});
