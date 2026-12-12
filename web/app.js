// 上海行政区划 + 酒吧分布（焦点区：静安）· 可视化
// 数据来自上级目录 ../data（需从项目根目录用 npm start 起本地服务，见 README）

// 焦点区（原静安）：数据已扩到全部 16 区，但仍以静安为视觉焦点（更深填充 + 更大字号标签）
const FOCUS_ADCODE = "310106";
const BAR_GRAY = "rgba(102, 102, 102, 0.85)";  // 酒吧点：与 style.css 的 --color-dark 同一深灰
// 每个区一种颜色（16 色，相邻区颜色不重复）；填色透明度可调
const PALETTE = ["#e07a5f", "#3d9970", "#5b8def", "#f2cc8f", "#9b6bcc", "#e9a3c9", "#4fb3bf", "#a3c45a", "#f4a259", "#6d8fa3", "#c9b458", "#8c5e58", "#78c2a4", "#b5838d", "#86a8e7", "#cbd18f"];
const CORE_CENTER = [121.47, 31.23];  // 上海核心区（WGS-84）
const FILL_OPACITY = 0.3;
const FOCUS_OPACITY = 0.42;

// ----- 酒吧点与名称标签 -----
// 点的半径随缩放变化：缩小时克制，名称才是主角（[缩放级别, 半径 px]）
const BAR_RADIUS_STOPS = [[10, 2], [13, 3], [15, 4], [17, 5]];
const BAR_RADIUS_EXPR = ["interpolate", ["linear"], ["zoom"], ...BAR_RADIUS_STOPS.flat()];
const barRadius = (z) => {
  const s = BAR_RADIUS_STOPS;
  if (z <= s[0][0]) return s[0][1];
  for (let i = 1; i < s.length; i++) {
    const [z1, r1] = s[i];
    if (z <= z1) {
      const [z0, r0] = s[i - 1];
      return r0 + ((r1 - r0) * (z - z0)) / (z1 - z0);
    }
  }
  return s[s.length - 1][1];
};
const NAME_MIN_ZOOM = 16;     // 低于此缩放级别不显示酒吧名称
const NAME_MAX_CHARS = 16;    // 名称过长时截断，保证标签宽度可预测
const LABEL_GAP = 4;          // 名称与点之间的距离（px）
const LABEL_PAD = 2;          // 名称之间的最小间隔（px）
const HIT_PX = 10;            // 点击 / 悬停的热区半径（px），手机上比点本身好点
// 候选方向（ax, ay）：ay=-1 为上方。固定优先级：上、右上、左上、右、左、下、右下、左下
const NAME_DIRS = [[0, -1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [1, 1], [-1, 1]];
const shortName = (s) => {
  const t = String(s ?? "");
  return t.length > NAME_MAX_CHARS ? t.slice(0, NAME_MAX_CHARS - 1) + "…" : t;
};
// 经纬度 → 指定缩放级别下的世界像素（MapLibre 瓦片 512px），用于与视口无关的布局计算
const worldPx = ([lng, lat], z) => {
  const sz = 512 * 2 ** z;
  const sin = Math.sin((lat * PI) / 180);
  return [((lng + 180) / 360) * sz, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * PI)) * sz];
};
const overlap = (a, b) => a[0] < b[2] + LABEL_PAD && b[0] < a[2] + LABEL_PAD && a[1] < b[3] + LABEL_PAD && b[1] < a[3] + LABEL_PAD;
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
        // 直接用 main.py 预转好的 WGS-84 坐标（CSV 的 lng/lat 是高德 GCJ-02，留给高德底图用）
        .map((r) => ({ ...r, lng: parseFloat(r.wgs84_lng), lat: parseFloat(r.wgs84_lat) }))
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
            manual: r.matched === "manual",
          },
          geometry: { type: "Point", coordinates: [r.lng, r.lat] },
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
  <div class="meta">${esc(p.category)}${p.manual ? " · 手动添加" : p.src === "kw" ? " · 关键词补漏" : ""}</div>
  ${p.address ? `<div class="addr">${esc(p.address)}</div>` : ""}
  ${p.tel ? `<div class="tel">☎ ${esc(p.tel)}</div>` : ""}`;

// 等 maps.black 组件把 MapLibre 实例暴露出来（可能已设置 el.map，也可能稍后派发 map 事件）
function waitForMap(el, timeoutMs = 20000) {
  if (el.map) return Promise.resolve(el.map);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("地图组件初始化超时（请确认已用 npm start 启动本地服务）")), timeoutMs);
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

  const focusFilter = ["==", ["get", "adcode"], FOCUS_ADCODE];
  // 区划：每区一色纯填充，无描边；焦点区（静安）略深
  map.addLayer({
    id: "district-fill", type: "fill", source: "districts",
    paint: {
      "fill-color": ["get", "color"],
      "fill-opacity": ["case", focusFilter, FOCUS_OPACITY, FILL_OPACITY],
    },
  });

  // 酒吧：点位
  const radius = BAR_RADIUS_EXPR;
  map.addLayer({
    id: "bars-kw", type: "circle", source: "bars", filter: ["==", ["get", "src"], "kw"],
    paint: { "circle-color": "#fafafa", "circle-radius": radius },
  });
  map.addLayer({
    id: "bars-main", type: "circle", source: "bars", filter: ["==", ["get", "src"], "main"],
    paint: { "circle-color": BAR_GRAY, "circle-radius": radius, "circle-opacity": 0.95 },
  });

  // ----- 区名标签（DOM，随地图移动投影） -----
  const barCount = {};
  bars.features.forEach((f) => { barCount[f.properties.adcode] = (barCount[f.properties.adcode] || 0) + 1; });
  const labelBox = document.getElementById("labels");
  const labels = districts.features.map((f) => {
    const isFocus = f.properties.adcode === FOCUS_ADCODE;
    const n = barCount[f.properties.adcode] || 0;
    const b = bboxOf(f.geometry.coordinates);
    const span = document.createElement("span");
    span.className = "lbl" + (isFocus ? " focus" : "");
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

  // ----- 酒吧名称：缩放到 NAME_MIN_ZOOM 以上才显示；每个点依次尝试 8 个方向，都挤就不显示（再放大即可） -----
  const nameLayer = document.getElementById("labels");
  const barItems = bars.features.map((f) => ({ name: shortName(f.properties.name), lngLat: f.geometry.coordinates }));
  // 从一个隐藏的探针读取字体与行高，用于离屏测量（避免每次都读布局）
  const probe = document.createElement("span");
  probe.className = "blbl";
  probe.hidden = true;
  nameLayer.appendChild(probe);
  const probeStyle = getComputedStyle(probe);
  const nameFont = `${probeStyle.fontWeight} ${probeStyle.fontSize} ${probeStyle.fontFamily}`;
  const nameH = parseFloat(probeStyle.fontSize) * 1.2;
  probe.remove();
  const measureCtx = document.createElement("canvas").getContext("2d");
  measureCtx.font = nameFont;

  const nameEls = [];   // DOM 节点池：按需创建，复用
  let shownNames = 0;
  const nameEl = (i) => {
    if (!nameEls[i]) {
      const s = document.createElement("span");
      s.className = "blbl";
      nameLayer.appendChild(s);
      nameEls[i] = s;
    }
    return nameEls[i];
  };
  const setShown = (k) => {
    for (let i = k; i < shownNames; i++) nameEls[i].hidden = true;
    shownNames = k;
  };
  // ----- 布局：按缩放级别一次性算好每个名字的方位；平移时只做显示 / 隐藏，不重排 -----
  // 名字位置只取决于「点在世界中的位置」和「缩放级别」，与视口无关；
  // 同一整数级别内布局固定，跨级别时重算一次并缓存。
  const measure = (text, font) => { measureCtx.font = font; return measureCtx.measureText(text).width; };
  // 区名标签也作为障碍参与碰撞（它们是世界坐标，所以同样稳定）
  const districtObstacles = labels.map(({ span, lngLat }) => {
    const cs = getComputedStyle(span);
    return {
      text: span.textContent,
      font: `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`,
      size: parseFloat(cs.fontSize),
      focus: span.classList.contains("focus"),
      lngLat,
    };
  });
  const CELL = 64;
  const makeGrid = () => {
    const cells = new Map();
    const range = (b) => [
      Math.floor((b[0] - LABEL_PAD) / CELL), Math.floor((b[1] - LABEL_PAD) / CELL),
      Math.floor((b[2] + LABEL_PAD) / CELL), Math.floor((b[3] + LABEL_PAD) / CELL),
    ];
    return {
      hits(b) {
        const [x0, y0, x1, y1] = range(b);
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
          const list = cells.get(`${x},${y}`);
          if (list && list.some((o) => overlap(o, b))) return true;
        }
        return false;
      },
      add(b) {
        const [x0, y0, x1, y1] = range(b);
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
          const key = `${x},${y}`;
          if (cells.has(key)) cells.get(key).push(b); else cells.set(key, [b]);
        }
      },
    };
  };
  const layoutCache = new Map();   // 整数缩放级别 -> { off, dir }，dir=-1 表示该级别不显示
  const buildLayout = (band) => {
    const off = barRadius(band) + LABEL_GAP;
    const grid = makeGrid();
    for (const o of districtObstacles) {
      const [wx, wy] = worldPx(o.lngLat, band);
      const w = measure(o.text, o.font);
      const h = o.size;
      // 焦点区的标签是 translate(-50%, -250%)，其余是 (-50%, -50%)
      const top = o.focus ? wy - 2.5 * h : wy - h / 2;
      grid.add([wx - w / 2, top, wx + w / 2, top + h]);
    }
    const dir = new Int8Array(barItems.length).fill(-1);
    // 按数据顺序占位（稳定的优先级，不依赖视口）
    barItems.forEach((it, i) => {
      const [px, py] = worldPx(it.lngLat, band);
      const w = measure(it.name, nameFont);
      const h = nameH;
      for (let d = 0; d < NAME_DIRS.length; d++) {
        const [ax, ay] = NAME_DIRS[d];
        const x1 = px + ax * off + ((ax - 1) * w) / 2;
        const y1 = py + ay * off + ((ay - 1) * h) / 2;
        const b = [x1, y1, x1 + w, y1 + h];
        if (grid.hits(b)) continue;
        grid.add(b);
        dir[i] = d;
        break;
      }
    });
    return { off, dir };
  };
  const getLayout = (band) => {
    let L = layoutCache.get(band);
    if (!L) { L = buildLayout(band); layoutCache.set(band, L); }
    return L;
  };

  const placeNames = () => {
    const zoom = map.getZoom();
    if (zoom < NAME_MIN_ZOOM) { setShown(0); return; }
    const { off, dir } = getLayout(Math.floor(zoom));
    const W = map.getCanvas().clientWidth;
    const H = map.getCanvas().clientHeight;
    const M = 80;   // 视口外多留一圈，避免边缘闪烁
    let k = 0;
    for (let i = 0; i < barItems.length; i++) {
      const d = dir[i];
      if (d < 0) continue;
      const p = map.project(barItems[i].lngLat);
      if (p.x < -M || p.y < -M || p.x > W + M || p.y > H + M) continue;
      const [ax, ay] = NAME_DIRS[d];
      const el = nameEl(k++);
      if (el.textContent !== barItems[i].name) el.textContent = barItems[i].name;
      el.style.transform = `translate(${p.x + ax * off}px, ${p.y + ay * off}px) translate(${(ax - 1) * 50}%, ${(ay - 1) * 50}%)`;
      el.hidden = false;
    }
    setShown(k);
  };
  // 每帧最多算一次（拖动 / 缩放时事件很密）
  let namesRaf = 0;
  const scheduleNames = () => {
    if (!namesRaf) namesRaf = requestAnimationFrame(() => { namesRaf = 0; placeNames(); });
  };
  map.on("move", scheduleNames);
  map.on("resize", scheduleNames);
  scheduleNames();

  // ----- 悬停提示 -----
  // 气泡锚定在酒吧的地理坐标上，地图移动 / 缩放时实时重投影，保证它跟着点走
  const tip = document.getElementById("tip");
  let tipLngLat = null;
  const placeTip = () => {
    if (!tipLngLat || tip.hidden) return;
    const p = map.project(tipLngLat);
    tip.style.left = `${p.x}px`;
    tip.style.top = `${p.y}px`;
  };
  const showTip = (html, lngLat) => {
    tip.innerHTML = html;
    tip.hidden = false;
    tipLngLat = lngLat;
    placeTip();
  };
  const hideTip = () => { tip.hidden = true; tipLngLat = null; };
  map.on("move", placeTip);
  map.on("resize", placeTip);

  // 鼠标悬停 / 触屏点击：只认酒吧点位，行政区无交互
  const BAR_LAYERS = ["bars-main", "bars-kw"];
  const inspect = (pt) => {
    // 热区内取离指针最近的点
    const hits = map.queryRenderedFeatures(
      [[pt.x - HIT_PX, pt.y - HIT_PX], [pt.x + HIT_PX, pt.y + HIT_PX]],
      { layers: BAR_LAYERS },
    );
    let bar = null;
    let best = Infinity;
    for (const f of hits) {
      const p = map.project(f.geometry.coordinates);
      const d = (p.x - pt.x) ** 2 + (p.y - pt.y) ** 2;
      if (d < best) { best = d; bar = f; }
    }
    map.getCanvas().style.cursor = bar ? "pointer" : "";
    if (bar) {
      showTip(barHtml(bar.properties), bar.geometry.coordinates);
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
      map.once("moveend", () => showTip(barHtml(r.f.properties), c));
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
  status.textContent = "加载失败：" + err.message + "（请用 npm start 启动本地服务后访问 web/index.html）";
  status.hidden = false;
});
