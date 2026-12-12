# bar_map — 上海 16 区酒吧 POI 采集与可视化

基于高德 Web 服务 API，产出两份数据：

1. **上海 16 个区的行政边界**（GeoJSON + CSV）
2. **上海 16 个区的酒吧列表**（名称 / 地址 / 经纬度 / 类型 / 电话），每区一份 CSV

## 用法

```bash
# 1. 配置 key（.env，二选一）
AMAP_KEY=你的Web服务Key
AMAP_SECRET=你的安全密钥     # 仅当该 Key 开了「数字签名」校验时需要

# 2. 跑
uv run main.py
```

## 启动前端（maps.black 已自托管到本地）

底图不再依赖外网，maps.black 的组件 / 样式 / 字体 / 上海区瓦片都已下载到
`web/vendor/maps.black/`。由于 PMTiles 读取依赖 **HTTP Range 请求**，
而普通静态服务器（如 `python -m http.server`）不支持 Range，请用仓库自带的 `script/server.mjs`（Node 内置模块，零依赖）：

```bash
npm start                    # 默认 8000
npm start -- 8080            # 指定端口
PORT=8080 npm start          # 或用环境变量
```

只对外开放 `web/` 和 `data/`，不会暴露 `.env`、`.git`、源码等文件。

然后浏览器打开： <http://localhost:8000/web/index.html>

前端地图以**静安为视觉焦点区**（更深填充 + 更大标签），其余 15 区同样加载。

服务绑定 `0.0.0.0`，局域网内其它设备（手机/平板/另一台电脑）也可访问：
启动后控制台会打印本机局域网 IP，例如 <http://192.168.1.23:8000/web/index.html>。
（如局域网打不开，请放行 macOS「系统设置 → 网络 → 防火墙」中的 Node。）

`web/vendor/maps.black/` 内含：

| 文件 | 说明 |
|---|---|
| `maps.black-component.js` / `maps.black.js` | maps.black 组件与 MapLibre 运行时 |
| `resourcetiles-minimal.pmtiles` | 样式、字体等资源（官方 37 MB） |
| `openstreetmap-openmaptiles.pmtiles` | 上海区 OpenMapTiles 矢量底图（官方全球包的裁剪，约 51 MB） |

如需换更大的范围或换底图样式，可重新从官方全球包裁剪（源文件约 89 GB，
`pmtiles extract` 支持远程裁剪，只下载所需区域）：

```bash
pmtiles extract \
  https://v1.maps.black/openstreetmap-openmaptiles.pmtiles \
  web/vendor/maps.black/openstreetmap-openmaptiles.pmtiles \
  --bbox=120.80,30.63,122.29,31.92 --maxzoom=14
```

约 35 秒，产出：

| 文件 | 内容 |
|---|---|
| `data/shanghai_districts.geojson` | 16 区边界，MultiPolygon，可直接拖进 kepler.gl / QGIS / Leaflet |
| `data/shanghai_districts.csv` | 区名、adcode、中心点、边界点数 |
| `data/<拼音>_bars.csv`（如 `jingan_bars.csv`，16 区各一份） | id, name, address, lng, lat, type, tel, matched, wgs84_lng, wgs84_lat |

每份 CSV 同时带两套坐标：

- `lng` / `lat`：**高德原生 GCJ-02**（配高德/腾讯底图直接用）
- `wgs84_lng` / `wgs84_lat`：已转好的 **WGS-84**（配 OSM / Mapbox / kepler.gl；前端 `app.js` 直接读这两列）

`data/shanghai_districts.geojson` 仍是 GCJ-02（前端 `app.js` 运行时再转 WGS-84）。

## 酒吧召回策略

- `types=080304`（体育休闲服务 > 娱乐场所 > 酒吧）—— 主力，约 2806/3056
- 关键词补漏：`清吧` `静吧` `cocktail` `鸡尾酒` `威士忌` —— 很多鸡尾酒吧被错标成咖啡厅/餐饮，约 247/3056
- 手动补录：`data/overrides.csv`（3 条，`matched == "manual"`）
- 按 POI `id` 去重，并按区名 / `adcode` 过滤掉矩形区域里误入的邻区数据
- `matched` 列记录命中来源（`type:080304` / `kw:xxx` / `manual`），想要「纯酒吧」就筛 `matched == "type:080304"`

## 踩过的高德 API 坑（都在代码里处理了）

| 坑 | 处理 |
|---|---|
| `v5` 响应里的 `count` 不可靠（返回本页条数，不是总数） | 改用「第 8 页仍满载 = 被截断」判断 |
| 单区域最多 8 页 × 25 = 200 条，第 9 页起返回空 | 截断时按矩形四叉树递归拆分（最多 3 层） |
| `subdistrict=2` 批量查询时，深层区县**不返回** `polyline` | 先拿区清单，再逐个 adcode 查边界 |
| 上海多一层 `上海城区`（adcode 310100）中间节点 | 递归展平，只取 `level == "district"` |
| 行政区划接口只有 v3（无 v5）；POI 才是 v5 | `v3/config/district` + `v5/place/polygon` |
| Key 的 IP 白名单填 `0.0.0.0` 不等于放开全部 | 留空，或改用数字签名 |

## 限流

Web 服务默认 3 QPS，封装里固定 0.35s 间隔 + 限流退避重试（`amap.py`）。
