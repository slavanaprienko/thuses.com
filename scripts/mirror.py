"""Mirror the live WordPress site into mirror/, keeping every URL path.

Pages are saved as <path>/index.html (or the exact file for non-HTML URLs),
so the static site can be served with the same links. Run once; the mirror is
the source of truth for scripts/build.py.
"""
import html
import re
import ssl
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

HOST = "thuses.com"
ROOT = Path(__file__).resolve().parent.parent / "mirror"
UA = "Mozilla/5.0 (Macintosh) site-archiver"
try:
    import certifi
    CTX = ssl.create_default_context(cafile=certifi.where())
except ImportError:
    CTX = ssl.create_default_context()
SKIP = re.compile(
    r"/(wp-admin|wp-json|wp-login\.php|xmlrpc\.php|feed|comments/feed|embed|trackback)(/|$)"
    r"|/wp-content/plugins/.*\.php|\?|#"
)
ASSET_EXT = re.compile(r"\.(css|js|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|eot|otf|pdf|mp4|txt|xml)$", re.I)


def norm(url, base):
    url = html.unescape(url.strip())
    if url.startswith(("mailto:", "javascript:", "data:", "tel:")):
        return None
    u = urllib.parse.urljoin(base, url)
    p = urllib.parse.urlsplit(u)
    if p.hostname not in (HOST, "www." + HOST):
        return None
    path = p.path or "/"
    full = f"https://{HOST}{path}"
    if p.query and not ASSET_EXT.search(path):
        return None  # ?p=, ?replytocom= and the like are duplicates
    return full


def local_path(url):
    path = urllib.parse.unquote(urllib.parse.urlsplit(url).path)
    if path.endswith("/"):
        return ROOT / path.lstrip("/") / "index.html"
    if ASSET_EXT.search(path):
        return ROOT / path.lstrip("/")
    return ROOT / path.lstrip("/") / "index.html"


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60, context=CTX) as r:
        return r.status, r.headers.get("Content-Type", ""), r.read(), r.geturl()


def main():
    seeds = ["https://thuses.com/"]
    for sm in ["post", "page", "category", "post_tag", "author"]:
        _, _, body, _ = fetch(f"https://{HOST}/{sm}-sitemap.xml")
        seeds += re.findall(r"<loc>([^<]+)</loc>", body.decode())
    queue, seen, failed, redirects = [], set(), [], []
    for s in seeds:
        n = norm(s, s)
        if n and n not in seen:
            seen.add(n)
            queue.append(n)
    while queue:
        url = queue.pop(0)
        if SKIP.search(urllib.parse.urlsplit(url).path):
            continue
        out = local_path(url)
        if out.exists():
            body = out.read_bytes()
            ctype = "text/html" if out.suffix == ".html" else ""
        else:
            try:
                status, ctype, body, final = fetch(url)
            except Exception as e:  # noqa: BLE001
                failed.append(f"{url}\t{e}")
                continue
            if final.rstrip("/") != url.rstrip("/"):
                redirects.append(f"{url}\t{final}")
                n = norm(final, final)
                if n and n not in seen:
                    seen.add(n)
                    queue.append(n)
                continue
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(body)
            time.sleep(0.15)
        text = None
        if "html" in ctype or out.suffix == ".html":
            text = body.decode("utf-8", "replace")
            refs = re.findall(r"""(?:href|src)\s*=\s*["']([^"']+)["']""", text)
            refs += re.findall(r"""srcset\s*=\s*["']([^"']+)["']""", text)
            refs = [x for r in refs for x in re.split(r",\s+", r)]
            refs = [r.split()[0] for r in refs if r.strip()]
        elif out.suffix == ".css":
            text = body.decode("utf-8", "replace")
            refs = re.findall(r"""url\(\s*['"]?([^'")]+)['"]?\s*\)""", text)
        else:
            refs = []
        for r in refs:
            n = norm(r, url)
            if n and n not in seen and not SKIP.search(urllib.parse.urlsplit(n).path):
                seen.add(n)
                queue.append(n)
        print(f"{len(seen) - len(queue):5d}/{len(seen):5d} {url}", flush=True)
    (ROOT / "_failed.txt").write_text("\n".join(failed) + "\n")
    (ROOT / "_redirects.txt").write_text("\n".join(redirects) + "\n")
    print(f"done: {len(seen)} urls, {len(failed)} failed, {len(redirects)} redirects")


if __name__ == "__main__":
    sys.exit(main())
