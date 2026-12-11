#!/usr/bin/env python3
"""本地静态服务器（支持 HTTP Range，maps.black / PMTiles 必需）。

用法：
    python3 server.py [端口]      # 默认 8000，绑定 0.0.0.0（局域网可访问）
本机打开：
    http://localhost:8000/web/index.html
局域网其它设备打开：
    http://<本机局域网IP>:8000/web/index.html

说明：
    maps.black 的 pmtiles 读取依赖 HTTP Range 请求；
    标准库 `python -m http.server` 不支持 Range，所以提供本脚本。
"""

import http.server
import mimetypes
import os
import re
import socket
import socketserver
import sys
import urllib.parse

ROOT = os.path.dirname(os.path.abspath(__file__))

# pmtiles / pbf 等扩展名映射到正确的 MIME 类型
mimetypes.add_type("application/vnd.pmtiles", ".pmtiles")
mimetypes.add_type("application/x-protobuf", ".pbf")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("image/webp", ".webp")

RANGE_RE = re.compile(r"bytes=(\d*)-(\d*)")


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    # ---------- 工具 ----------
    def _send_common(self):
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Range")
        self.send_header("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length")

    def _send_head_for(self, path):
        """复用 SimpleHTTPRequestHandler 的路径解析与缓存逻辑。"""
        old = self.path
        self.path = path
        try:
            return self.send_head()
        finally:
            self.path = old

    # ---------- GET（带 Range 支持） ----------
    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        # 根路径跳转到前端页面
        if path == "/":
            self.send_response(302)
            self.send_header("Location", "/web/index.html")
            self._send_common()
            self.end_headers()
            return

        fs_path = self.translate_path(path)
        if os.path.isdir(fs_path) and not path.endswith("/"):
            self.send_response(301)
            self.send_header("Location", path + "/")
            self._send_common()
            self.end_headers()
            return

        if not os.path.exists(fs_path) or os.path.isdir(fs_path):
            # 交给父类返回 404 / 目录列表
            super().do_GET()
            return

        ctype = self.guess_type(fs_path)
        length = os.path.getsize(fs_path)

        # 解析 Range 头
        range_header = self.headers.get("Range")
        start, end = None, length - 1
        if range_header:
            m = RANGE_RE.search(range_header)
            if m:
                if m.group(1):
                    start = int(m.group(1))
                if m.group(2):
                    end = min(int(m.group(2)), length - 1)
                if start is None:
                    # 后缀范围 bytes=-N
                    start = max(0, length - (int(m.group(2)) or 0))
                    end = length - 1
                if start >= length or start > end:
                    self.send_error(416, "Requested Range Not Satisfiable")
                    return

        if start is not None:
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{end}/{length}")
            self.send_header("Content-Length", str(end - start + 1))
            self.send_header("Content-Type", ctype)
            self.send_header("Last-Modified", self.date_time_string(os.path.getmtime(fs_path)))
            self._send_common()
            self.end_headers()
            with open(fs_path, "rb") as f:
                f.seek(start)
                remaining = end - start + 1
                while remaining > 0:
                    chunk = f.read(min(64 * 1024, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        else:
            self.send_response(200)
            self.send_header("Content-Length", str(length))
            self.send_header("Content-Type", ctype)
            self.send_header("Last-Modified", self.date_time_string(os.path.getmtime(fs_path)))
            self._send_common()
            self.end_headers()
            with open(fs_path, "rb") as f:
                while True:
                    chunk = f.read(64 * 1024)
                    if not chunk:
                        break
                    self.wfile.write(chunk)

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


def _is_lan_ipv4(ip):
    """判断是否为 RFC1918 私有地址（10/8、172.16/12、192.168/16）。"""
    parts = ip.split(".")
    if len(parts) != 4:
        return False
    try:
        a, b = int(parts[0]), int(parts[1])
    except ValueError:
        return False
    return a == 10 or (a == 172 and 16 <= b <= 31) or (a == 192 and b == 168)


def lan_ips():
    """探测本机局域网 IP（仅保留 RFC1918 私有地址，去重排序）。"""
    ips = set()
    # 方式 1：UDP 连接公网地址探测默认出网网卡 IP（不会真正发包）
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        if _is_lan_ipv4(ip):
            ips.add(ip)
    except OSError:
        pass
    finally:
        s.close()
    # 方式 2：枚举主机名对应的所有 IPv4 网卡地址
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if _is_lan_ipv4(ip):
                ips.add(ip)
    except OSError:
        pass
    return sorted(ips)


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.ThreadingTCPServer(("0.0.0.0", port), Handler) as httpd:
        print("本地地图服务已启动（maps.black 已自托管，无需外网）", flush=True)
        print(f"  本机访问：   http://localhost:{port}/web/index.html", flush=True)
        ips = lan_ips()
        if ips:
            for ip in ips:
                print(f"  局域网访问： http://{ip}:{port}/web/index.html", flush=True)
        else:
            print("  未检测到局域网 IP（如已连接局域网，请手动用本机 IP 访问）", flush=True)
        print("（如局域网打不开，请检查 macOS「系统设置 → 网络 → 防火墙」是否放行 Python）", flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n已停止")


if __name__ == "__main__":
    main()
