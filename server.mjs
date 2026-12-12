#!/usr/bin/env node
/**
 * 本地静态服务器（零依赖，Node 内置模块）。支持 HTTP Range，maps.black / PMTiles 必需。
 *
 * 用法（项目根目录）：
 *   ./server.sh            # 默认 8000（或 npm start）
 *   ./server.sh 8080       # 指定端口
 *   PORT=8080 npm start    # 或用环境变量（部署平台常用）
 *
 * 只对外暴露 web/ 和 data/，不会暴露 .env、.git、源码等其它文件。
 */

import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream";
import { fileURLToPath } from "node:url";

// server.mjs 位于项目根目录，它就是静态文件的根
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || Number(process.argv[2]) || 8000;
const HOST = "0.0.0.0";
const ALLOWED_DIRS = new Set(["web", "data"]);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".geojson": "application/geo+json; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".pmtiles": "application/vnd.pmtiles",
  ".pbf": "application/x-protobuf",
};

// ---------- 工具 ----------

/** 把 URL 路径映射到磁盘路径，且结果必须落在 ROOT/<topDir> 之内 */
function resolveSafe(urlPath, topDir) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const base = path.join(ROOT, topDir);
  // 解码后可能出现 ".."，必须在解码之后再次校验，而不是只检查原始路径
  const full = path.join(ROOT, path.posix.normalize("/" + decoded));
  if (full !== base && !full.startsWith(base + path.sep)) return null;
  return full;
}

/** 返回 { start, end }、"unsat"（416）或 null（忽略 Range，走 200） */
function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  const [, s, e] = m;
  if (s === "" && e === "") return null;

  let start;
  let end;
  if (s === "") {
    // 后缀范围：bytes=-N
    const n = Number(e);
    if (n === 0) return "unsat";
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(s);
    end = e === "" ? size - 1 : Math.min(Number(e), size - 1);
  }
  if (start >= size || start > end) return "unsat";
  return { start, end };
}

function sendText(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

function redirect(res, location, status = 302) {
  res.writeHead(status, { Location: location });
  res.end();
}

function serveFile(req, res, filePath, stat) {
  const common = {
    "Content-Type": MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Last-Modified": stat.mtime.toUTCString(),
    "Cache-Control": "no-cache",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Range",
    "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length",
  };
  const isHead = req.method === "HEAD";

  const range = req.headers.range ? parseRange(req.headers.range, stat.size) : null;

  if (range === "unsat") {
    res.writeHead(416, { ...common, "Content-Range": `bytes */${stat.size}` });
    return res.end();
  }

  if (range) {
    res.writeHead(206, {
      ...common,
      "Content-Range": `bytes ${range.start}-${range.end}/${stat.size}`,
      "Content-Length": range.end - range.start + 1,
    });
    if (isHead) return res.end();
    return pipeline(fs.createReadStream(filePath, range), res, () => {});
  }

  res.writeHead(200, { ...common, "Content-Length": stat.size });
  if (isHead) return res.end();
  return pipeline(fs.createReadStream(filePath), res, () => {});
}

function isLanIPv4(ip) {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some(Number.isNaN)) return false;
  return p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168);
}

function lanIPv4() {
  const ips = new Set();
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list ?? []) {
      const isV4 = ni.family === "IPv4" || ni.family === 4;
      if (isV4 && isLanIPv4(ni.address)) ips.add(ni.address);
    }
  }
  return [...ips].sort();
}

// ---------- 服务 ----------

const server = http.createServer(async (req, res) => {
  res.on("finish", () => {
    console.log(`${new Date().toISOString()} ${req.method} ${req.url} ${res.statusCode}`);
  });

  try {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" });
      return res.end();
    }

    const { pathname } = new URL(req.url, "http://localhost");

    if (pathname === "/") return redirect(res, "/web/index.html");

    const topDir = pathname.split("/")[1];
    if (!ALLOWED_DIRS.has(topDir)) return sendText(res, 404, "Not Found");

    let filePath = resolveSafe(pathname, topDir);
    if (!filePath) return sendText(res, 404, "Not Found");

    let stat = await fsp.stat(filePath).catch(() => null);
    if (!stat) return sendText(res, 404, "Not Found");

    if (stat.isDirectory()) {
      if (!pathname.endsWith("/")) return redirect(res, pathname + "/", 301);
      filePath = path.join(filePath, "index.html");
      stat = await fsp.stat(filePath).catch(() => null);
    }

    if (!stat || !stat.isFile()) return sendText(res, 404, "Not Found");
    return serveFile(req, res, filePath, stat);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) sendText(res, 500, "Internal Server Error");
    else res.end();
  }
});

server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`端口 ${PORT} 已被占用，请换一个：npm start -- 8080`);
  } else {
    console.error(err);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log("本地地图服务已启动（maps.black 已自托管，无需外网）");
  console.log(`  本机访问：   http://localhost:${PORT}/web/index.html`);
  const ips = lanIPv4();
  if (ips.length) {
    for (const ip of ips) console.log(`  局域网访问： http://${ip}:${PORT}/web/index.html`);
  } else {
    console.log("  未检测到局域网 IP（如已连接局域网，请手动用本机 IP 访问）");
  }
  console.log("（如局域网打不开，请检查 macOS「系统设置 → 网络 → 防火墙」是否放行 Node）");
});

process.on("SIGINT", () => {
  console.log("\n已停止");
  server.close(() => process.exit(0));
});
