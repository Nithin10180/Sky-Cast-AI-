"""scripts/build_static.py: the optional Vercel bundle must be complete and policy-equivalent to the API server."""
import importlib.util
import json
import re
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "build_static.py"


@pytest.fixture(scope="module")
def bs():
    import sys
    sys.path.insert(0, str(SCRIPT.parent))
    spec = importlib.util.spec_from_file_location("build_static", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_bundle_contains_every_page_static_assets_and_vercel_config(bs, tmp_path):
    out = tmp_path / "dist"
    pages = bs.build(out, "https://skycast-demo.onrender.com")
    assert len(pages) == 25 and "index.html" in pages and "intelligence.html" in pages and "intelligence/adaptive-ai.html" in pages and "air-quality.html" in pages and "lab.html" in pages
    for p in pages:
        html = (out / p).read_text(encoding="utf-8")
        assert "{{" not in html and "{%" not in html and "/static/js/pages/" in html
    assert (out / "static" / "js" / "pages" / "overview.js").exists() and (out / "static" / "vendor" / "chart.umd.js").exists()
    assert (out / "sw.js").exists()
    cfg = json.loads((out / "vercel.json").read_text())
    assert cfg["cleanUrls"] is True
    assert cfg["rewrites"] == [{"source": "/api/:path*", "destination": "https://skycast-demo.onrender.com/api/:path*"}]


def test_vercel_headers_match_the_api_servers_csp(bs, tmp_path, client):
    bs.build(tmp_path / "d", "https://x.onrender.com")
    cfg = json.loads((tmp_path / "d" / "vercel.json").read_text())
    csp = next(h["value"] for h in cfg["headers"][0]["headers"] if h["key"] == "Content-Security-Policy")
    assert csp == client.get("/").headers["content-security-policy"], "one CSP for both deployments"
    assert "script-src 'self'" in csp and "connect-src 'self'" in csp


@pytest.mark.parametrize("bad", ["http://x.onrender.com", "https://x.onrender.com/api", "x.onrender.com", "https://", "javascript:alert(1)"])
def test_api_origin_is_validated(bs, tmp_path, bad):
    with pytest.raises(SystemExit):
        bs.build(tmp_path / "d", bad)


# ---- deployment files ---------------------------------------------------------------------------------------------

ROOT = Path(__file__).resolve().parent.parent


def test_render_blueprint_cannot_incur_cost():
    text = (ROOT / "render.yaml").read_text()
    assert re.search(r"^\s+plan:\s*free\s*$", text, re.M) and "plan: starter" not in text
    for forbidden in ("databases:", "disk:", "type: worker", "type: cron", "type: redis", "type: keyvalue", "numInstances", "scaling"):
        assert forbidden not in text, forbidden
    assert "healthCheckPath: /api/health" in text and "autoDeploy: false" in text


def test_dockerfile_is_single_worker_non_root_and_never_trains():
    text = (ROOT / "Dockerfile").read_text()
    assert "--workers 1" in text and "USER skycast" in text and "COPY artifacts" in text
    assert "--no-access-log" in text, "request URLs contain visitor coordinates; keep them out of host logs"
    assert "train_models" not in text and "download_data" not in text, "no training or data download at build/start time"


def test_requirements_keep_heavy_offline_packages_out_of_the_runtime_image():
    runtime = (ROOT / "requirements.txt").read_text().lower()
    for heavy in ("matplotlib", "seaborn", "pyarrow", "xgboost", "pytest", "torch", "tensorflow"):
        assert heavy not in runtime, heavy
    assert "tzdata" in runtime and "scikit-learn" in runtime
    assert all("==" in ln for ln in runtime.splitlines() if ln.strip() and not ln.startswith("#")), "runtime pins must be exact"
