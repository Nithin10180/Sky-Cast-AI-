"""Build a static copy of the frontend for the OPTIONAL Vercel split deployment (Vercel = pages, Render = API).

    python scripts/build_static.py --api-origin https://YOUR-SERVICE.onrender.com
    cd dist ; npx vercel --prod          # (or connect the repo and set the output directory to dist)

What it does: renders every Jinja page to dist/<page>.html, copies app/static to dist/static, and writes
dist/vercel.json with (1) a rewrite sending /api/* to your Render service, so the browser only ever talks to the
Vercel origin (no CORS needed), and (2) the same security headers/CSP the API server sends.
The single-service Render deployment does NOT need this script.
"""
import _bootstrap  # noqa: F401
import argparse
import json
import re
import shutil
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, select_autoescape

from app import __version__
from app.config import get_settings
from app.main import INTELLIGENCE_ROUTES, PAGES, _static_hash, content_security_policy

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "app"


def vercel_config(api_origin: str) -> dict:
    return {
        "$schema": "https://openapi.vercel.sh/vercel.json",
        "cleanUrls": True,
        "trailingSlash": False,
        "rewrites": [{"source": "/api/:path*", "destination": f"{api_origin}/api/:path*"}],
        "headers": [
            {"source": "/(.*)", "headers": [
                {"key": "Content-Security-Policy", "value": content_security_policy()},
                {"key": "X-Content-Type-Options", "value": "nosniff"},
                {"key": "X-Frame-Options", "value": "DENY"},
                {"key": "Referrer-Policy", "value": "strict-origin-when-cross-origin"},
                {"key": "Permissions-Policy", "value": "geolocation=(self), camera=(), microphone=()"}]},
            {"source": "/static/(.*)", "headers": [{"key": "Cache-Control", "value": "public, max-age=86400"}]},
        ],
    }


def build(out: Path, api_origin: str, github_url: str = "") -> list[str]:
    if not re.fullmatch(r"https://[A-Za-z0-9.-]+(:\d+)?", api_origin):
        raise SystemExit("--api-origin must look like https://your-service.onrender.com (https, no path, no trailing slash)")
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    env = Environment(loader=FileSystemLoader(APP / "templates"), autoescape=select_autoescape(["html"]))
    written = []
    asset_v = _static_hash()
    for path, template, key in PAGES:
        name = "index.html" if path == "/" else f"{path.lstrip('/')}.html"
        html = env.get_template(template).render(
            active=key, version=__version__, asset_v=asset_v, github_url=github_url, pages=PAGES,
            intel_view="hub", intel_title="SkyCast Intelligence", intel_category=None,
        )
        (out / name).write_text(html, encoding="utf-8")
        written.append(name)
    for path, view, title, cat in INTELLIGENCE_ROUTES:
        if path == "/intelligence":
            continue
        name = f"{path.lstrip('/')}.html"
        target = out / name
        target.parent.mkdir(parents=True, exist_ok=True)
        html = env.get_template("intelligence.html").render(
            active="intelligence", version=__version__, asset_v=asset_v, github_url=github_url, pages=PAGES,
            intel_view=view, intel_title=title, intel_category=cat,
        )
        target.write_text(html, encoding="utf-8")
        written.append(name)
    shutil.copytree(APP / "static", out / "static")
    shutil.copy2(APP / "static" / "sw.js", out / "sw.js")
    (out / "vercel.json").write_text(json.dumps(vercel_config(api_origin), indent=2), encoding="utf-8")
    return written


def main() -> int:
    ap = argparse.ArgumentParser(description="Build the static Vercel bundle into dist/.")
    ap.add_argument("--api-origin", required=True, help="your Render service origin, e.g. https://skycast-ai.onrender.com")
    ap.add_argument("--out", type=Path, default=ROOT / "dist")
    ap.add_argument("--github-url", default=get_settings().github_url)
    a = ap.parse_args()
    pages = build(a.out, a.api_origin.rstrip("/"), a.github_url)
    print(f"Wrote {len(pages)} pages + static assets + vercel.json to {a.out}")
    print(f"/api/* will be proxied to {a.api_origin}. Deploy with:  cd {a.out.name} ; npx vercel --prod")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
