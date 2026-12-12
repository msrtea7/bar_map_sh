"""上海酒吧 POI 采集：每个区一份 CSV。

用法：
    uv run scripts/main.py                       # 抓全部 16 个区
    uv run scripts/main.py 长宁 杨浦 黄浦 徐汇     # 只抓指定区（区名 / adcode / 拼音都行）
    uv run scripts/main.py --force               # 忽略已有 CSV，重抓
    uv run scripts/main.py --skip-districts      # 不动 data/shanghai_districts.*
    uv run scripts/main.py --reproject           # 不调 API，给已有 CSV 应用 data/overrides.csv 并补 WGS-84 两列

输出（每区一份）：
    data/<拼音>_bars.csv
      id, name, address, lng, lat, type, tel, matched, wgs84_lng, wgs84_lat
      lng/lat = 高德原生 GCJ-02（配高德/腾讯底图）
      wgs84_* = 已转 WGS-84（配 OSM / maps.black / kepler.gl 底图）
    data/shanghai_districts.geojson/.csv 行政区划边界
"""

import json
import math
import sys
from pathlib import Path

import pandas as pd

from amap import get

# 以脚本位置为基准（scripts/ 的上一级 = 项目根），不依赖当前工作目录
DATA = Path(__file__).resolve().parent.parent / "data"

# adcode -> (区名, 文件名拼音)
DISTRICTS = {
    "310101": ("黄浦区", "huangpu"),
    "310104": ("徐汇区", "xuhui"),
    "310105": ("长宁区", "changning"),
    "310106": ("静安区", "jingan"),
    "310107": ("普陀区", "putuo"),
    "310109": ("虹口区", "hongkou"),
    "310110": ("杨浦区", "yangpu"),
    "310112": ("闵行区", "minhang"),
    "310113": ("宝山区", "baoshan"),
    "310114": ("嘉定区", "jiading"),
    "310115": ("浦东新区", "pudong"),
    "310116": ("金山区", "jinshan"),
    "310117": ("松江区", "songjiang"),
    "310118": ("青浦区", "qingpu"),
    "310120": ("奉贤区", "fengxian"),
    "310151": ("崇明区", "chongming"),
}
# (关键词, 类型码)：080304 = 体育休闲服务>娱乐场所>酒吧；其余关键词补漏（清吧/鸡尾酒吧常被错分类）
QUERIES = [("", "080304"), ("清吧", ""), ("静吧", ""), ("cocktail", ""), ("鸡尾酒", ""), ("威士忌", "")]


# ---------- 坐标系：高德 GCJ-02 -> WGS-84（与 web/app.js 同一套算法） ----------
PI_ = math.pi
AXIS = 6378245.0
EE = 0.00669342162296594323


def _out_of_china(lng, lat):
    return lng < 72.004 or lng > 137.8347 or lat < 0.8293 or lat > 55.8271


def _tlat(x, y):
    r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
    r += ((20 * math.sin(6 * x * PI_) + 20 * math.sin(2 * x * PI_)) * 2) / 3
    r += ((20 * math.sin(y * PI_) + 40 * math.sin((y / 3) * PI_)) * 2) / 3
    r += ((160 * math.sin((y / 12) * PI_) + 320 * math.sin((y * PI_) / 30)) * 2) / 3
    return r


def _tlng(x, y):
    r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
    r += ((20 * math.sin(6 * x * PI_) + 20 * math.sin(2 * x * PI_)) * 2) / 3
    r += ((20 * math.sin(x * PI_) + 40 * math.sin((x / 3) * PI_)) * 2) / 3
    r += ((150 * math.sin((x / 12) * PI_) + 300 * math.sin((x / 30) * PI_)) * 2) / 3
    return r


def gcj02_to_wgs84(lng, lat):
    """高德坐标 -> WGS-84（OSM / maps.black 底图用这个），偏移量在上海约 500m。"""
    if _out_of_china(lng, lat):
        return round(lng, 7), round(lat, 7)
    dlat, dlng = _tlat(lng - 105, lat - 35), _tlng(lng - 105, lat - 35)
    rad = lat / 180 * PI_
    magic = 1 - EE * math.sin(rad) ** 2
    sq = math.sqrt(magic)
    dlat = (dlat * 180) / (((AXIS * (1 - EE)) / (magic * sq)) * PI_)
    dlng = (dlng * 180) / ((AXIS / sq) * math.cos(rad) * PI_)
    return round(lng - dlng, 7), round(lat - dlat, 7)


def _rings(polyline: str):
    """高德 polyline: 'lng,lat;lng,lat|...' -> [[[lng,lat], ...], ...]"""
    return [
        [[float(v) for v in pt.split(",")] for pt in ring.split(";") if pt]
        for ring in polyline.split("|")
        if ring
    ]


def _districts(nodes):
    """展平行政区划树，只保留区县级节点（兼容"市辖区"中间层）。"""
    for n in nodes:
        if n.get("level") == "district":
            yield n
        elif n.get("districts"):
            yield from _districts(n["districts"])


# ---------- 1) 上海行政区划 ----------
def fetch_districts():
    # 先用 subdistrict=2 拿到区清单（上海有 "上海城区" 这层中间 city 节点，必须穿两层）
    top = get("/v3/config/district", keywords="上海", subdistrict=2, extensions="base")["districts"][0]
    nodes = list(_districts(top.get("districts", [])))

    # 再逐个区查 polyline：批量查询时深层节点不返边界，只有单区查询才有
    rows, feats = [], []
    for n in nodes:
        d = get("/v3/config/district", keywords=n["adcode"], subdistrict=0, extensions="all")["districts"][0]
        rings = _rings(d.get("polyline") or "")
        lng, lat = (float(v) for v in d["center"].split(","))
        rows.append(
            {
                "name": d["name"],
                "adcode": d["adcode"],
                "center_lng": lng,
                "center_lat": lat,
                "points": sum(len(r) for r in rings),
                "rings": len(rings),
            }
        )
        feats.append(
            {
                "type": "Feature",
                "properties": {"name": d["name"], "adcode": d["adcode"]},
                "geometry": {"type": "MultiPolygon", "coordinates": [[r] for r in rings]},
            }
        )
    df = pd.DataFrame(rows)
    df.to_csv(DATA / "shanghai_districts.csv", index=False)
    (DATA / "shanghai_districts.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": feats}, ensure_ascii=False)
    )
    return df


# ---------- 2) 按区抓酒吧 ----------
def _bbox(polyline: str):
    pts = [p for ring in _rings(polyline) for p in ring]
    lngs, lats = [p[0] for p in pts], [p[1] for p in pts]
    return min(lngs), min(lats), max(lngs), max(lats)


def _poly(b):
    x0, y0, x1, y1 = b
    return f"{x0},{y0}|{x1},{y0}|{x1},{y1}|{x0},{y1}"


PAGE_CAP = 25            # 高德 page_size 上限
PAGE_MAX = 8             # 单次查询最多 8 页 = 200 条
SPLIT_AT = 75            # 返回 >= 75 条就认为可能被截断，继续拆分（实测大矩形会在 90~100 条处静默截断）
MAX_DEPTH = 4
MIN_CELL = 1.5e-3        # 约 150m，再小就停


def _search(bbox, keywords: str, types: str):
    """翻页抓取矩形内 POI。

    两种截断都要处理：
    1) 第 8 页仍满 25 条 -> 分页被截断；
    2) 大矩形会在 90~100 条左右静默截断（第 4 页只回 18 条就没有了），靠条数阈值 SPLIT_AT 兜住。
    注意：v5 响应里的 count 字段不可靠（返回的是本页条数），不能用它判断是否截断。
    """
    pois, page = [], 1
    while page <= PAGE_MAX:
        r = get(
            "/v5/place/polygon",
            polygon=_poly(bbox),
            keywords=keywords,
            types=types,
            page_size=PAGE_CAP,
            page_num=page,
            show_fields="business",
        )
        got = r.get("pois") or []
        pois += got
        if len(got) < PAGE_CAP:
            break
        page += 1
    capped = page > PAGE_MAX or len(pois) >= SPLIT_AT
    return pois, capped


def _collect(bbox, keywords: str, types: str, depth: int = 0):
    """可能被截断时四叉树递归拆分（最多 MAX_DEPTH 层，且区块过小就停）。"""
    pois, capped = _search(bbox, keywords, types)
    x0, y0, x1, y1 = bbox
    small = (x1 - x0) < MIN_CELL or (y1 - y0) < MIN_CELL
    if capped and depth < MAX_DEPTH and not small:
        mx, my = (x0 + x1) / 2, (y0 + y1) / 2
        for sub in ((x0, y0, mx, my), (mx, y0, x1, my), (x0, my, mx, y1), (mx, my, x1, y1)):
            pois += _collect(sub, keywords, types, depth + 1)
    return pois


def fetch_bars(adcode: str):
    """抓一个区的酒吧，返回 DataFrame（同时写 data/<拼音>_bars.csv）。"""
    name, slug = DISTRICTS[adcode]
    d = get("/v3/config/district", keywords=adcode, subdistrict=0, extensions="all")["districts"][0]
    name = d["name"]
    bbox = _bbox(d["polyline"])

    seen, rows = set(), []
    for keywords, types in QUERIES:
        pois = _collect(bbox, keywords, types)
        tag = f"kw:{keywords}" if keywords else f"type:{types}"
        print(f"    {keywords or types or '酒吧'}: {len(pois)}", flush=True)
        for p in pois:
            if p["id"] in seen:
                continue
            # 矩形区域会圈进邻区 POI：按 adcode（有就优先）或区名过滤
            if (p.get("adcode") or adcode) != adcode or p.get("adname") != name:
                continue
            seen.add(p["id"])
            lng, lat = (float(v) for v in p["location"].split(","))
            address = p.get("address") or ""
            rows.append(
                {
                    "id": p["id"],
                    "name": p["name"],
                    "address": "" if address == "[]" else address,
                    "lng": lng,
                    "lat": lat,
                    "type": p.get("type", ""),
                    "tel": (p.get("business") or {}).get("tel", ""),
                    "matched": tag,
                }
            )
    df = pd.DataFrame(rows, columns=["id", "name", "address", "lng", "lat", "type", "tel", "matched"])
    df = apply_overrides(df, adcode)
    df = df.sort_values("name").reset_index(drop=True)
    df = add_wgs84(df)
    df.to_csv(DATA / f"{slug}_bars.csv", index=False)
    return df


# ---------- 手动覆盖：data/overrides.csv（以高德 POI id 为主键） ----------
OVERRIDES = DATA / "overrides.csv"
ADCODE_BY_NAME = {name: adcode for adcode, (name, _) in DISTRICTS.items()}


def apply_overrides(df: pd.DataFrame, adcode: str) -> pd.DataFrame:
    """按 overrides.csv 增删改。

    add    : 不存在则新增（需 name/lng/lat）；已存在则用非空字段覆盖。只处理 district 所在区。
    update : 同 add，但该 id 必须已存在。
    remove : 按 id 删除，所有区都检查，重跑后不会复活。
    """
    if not OVERRIDES.exists():
        return df
    ov = pd.read_csv(OVERRIDES, dtype=str).fillna("")
    cols = list(df.columns)
    for _, o in ov.iterrows():
        pid, action = o["poi_id"].strip(), o["action"].strip()
        if not pid:
            continue
        if action == "remove":
            df = df[df["id"] != pid]
            continue
        if ADCODE_BY_NAME.get(o["district"].strip()) != adcode:
            continue
        if action not in ("add", "update"):
            raise ValueError(f"overrides.csv 未知 action：{action}（{pid}）")
        exists = (df["id"] == pid).any()
        if action == "update" and not exists:
            raise ValueError(f"overrides.csv 的 update 找不到 id：{pid}")
        fields = {"name": o["name"], "address": o["address"], "type": o["type"], "tel": o["tel"]}
        if exists:
            i = df.index[df["id"] == pid][0]
            for k, v in fields.items():
                if v:
                    df.loc[i, k] = v
            for k in ("lng", "lat"):
                if o[k]:
                    df.loc[i, k] = float(o[k])
        else:
            row = {"id": pid, "matched": "manual", **fields, "lng": float(o["lng"]), "lat": float(o["lat"])}
            df = pd.concat([df, pd.DataFrame([row])[cols]], ignore_index=True)
    return df


def add_wgs84(df: pd.DataFrame) -> pd.DataFrame:
    """补两列 WGS-84 坐标；lng/lat 保留高德原生 GCJ-02，不改旧含义。"""
    pts = [gcj02_to_wgs84(lng, lat) for lng, lat in zip(df["lng"], df["lat"])]
    df["wgs84_lng"] = [p[0] for p in pts]
    df["wgs84_lat"] = [p[1] for p in pts]
    return df


def reproject(adcodes):
    """不调 API，只给已有 CSV 补 wgs84 两列。"""
    for adcode in adcodes:
        name, slug = DISTRICTS[adcode]
        path = DATA / f"{slug}_bars.csv"
        if not path.exists():
            print(f"  {name}：还没有 CSV，跳过", flush=True)
            continue
        str_cols = {c: str for c in ("id", "name", "address", "type", "tel", "matched")}
        df = pd.read_csv(path, dtype=str_cols).drop(columns=["wgs84_lng", "wgs84_lat"], errors="ignore")
        df["lng"], df["lat"] = df["lng"].astype(float), df["lat"].astype(float)
        df = apply_overrides(df, adcode)
        add_wgs84(df).to_csv(path, index=False)
        print(f"  {name}：{len(df)} 条 -> {path}", flush=True)


def _resolve(arg: str):
    """参数 -> adcode：支持区名/简称、adcode、拼音。"""
    key = arg.strip()
    for adcode, (name, slug) in DISTRICTS.items():
        if key in (adcode, name, name.rstrip("区"), slug):
            return adcode
    for adcode, (name, slug) in DISTRICTS.items():
        if key and key in name:
            return adcode
    raise SystemExit(f"未知的区：{arg}（可用：{'、'.join(n for n, _ in DISTRICTS.values())}）")


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("-")]
    force = "--force" in sys.argv
    DATA.mkdir(exist_ok=True)

    if not args:
        adcodes = list(DISTRICTS)  # 默认全部 16 区
    else:
        adcodes = list(dict.fromkeys(_resolve(a) for a in args))

    if "--reproject" in sys.argv:
        print(f"[1] 补 WGS-84 坐标：{len(adcodes)} 个区...", flush=True)
        reproject(adcodes)
        print("完成", flush=True)
        return

    if "--skip-districts" not in sys.argv:
        print("[1] 上海行政区划...", flush=True)
        df = fetch_districts()
        print(f"    {len(df)} 个区：{'、'.join(df['name'])}", flush=True)

    print(f"[2] 抓 {len(adcodes)} 个区的酒吧...", flush=True)
    total = 0
    for i, adcode in enumerate(adcodes, 1):
        name, slug = DISTRICTS[adcode]
        out = DATA / f"{slug}_bars.csv"
        if out.exists() and not force:
            n = len(pd.read_csv(out))
            total += n
            print(f"  [{i}/{len(adcodes)}] {name}：已有 {n} 条，跳过（--force 重抓）", flush=True)
            continue
        print(f"  [{i}/{len(adcodes)}] {name}（{adcode}）", flush=True)
        df = fetch_bars(adcode)
        total += len(df)
        print(f"    -> {out}：{len(df)} 条", flush=True)
    print(f"完成，共 {total} 条", flush=True)


if __name__ == "__main__":
    main()
