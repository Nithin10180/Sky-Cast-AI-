"""Documentation must match the code: no placeholders, real links, accurate counts, every external host costed."""
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
DOCS = [ROOT / "README.md", ROOT / "COSTS.md", ROOT / "AGENTS.md", ROOT / "artifacts" / "README.md", *sorted((ROOT / "docs").glob("*.md"))]


@pytest.mark.parametrize("path", DOCS, ids=lambda p: str(p.relative_to(ROOT)))
def test_no_placeholders_and_local_links_resolve(path):
    text = path.read_text(encoding="utf-8")
    for marker in ("@@", "TODO", "TBD", "lorem ipsum", "FIXME"):
        assert marker not in text, f"{marker} left in {path.name}"
    for target in re.findall(r"\]\((?!https?://|#|mailto:)([^)\s]+)\)", text):
        assert (path.parent / target.split("#")[0]).exists(), f"{path.name}: broken link {target}"


def test_readme_route_count_matches_the_openapi_schema(client):
    n = len(client.app.openapi()["paths"])
    claimed = int(re.search(r"\((\d+) API routes\)", (ROOT / "README.md").read_text()).group(1))
    assert claimed == n, f"README says {claimed}, the app exposes {n}"


def test_every_external_host_in_the_code_has_a_row_in_costs_md():
    costs = (ROOT / "COSTS.md").read_text().lower()
    hosts = set()
    for p in [*(ROOT / "app").rglob("*.py"), *(ROOT / "app" / "static" / "js").rglob("*.js"), *(ROOT / "app" / "templates").glob("*.html")]:
        if "vendor" in p.parts:
            continue
        hosts |= set(re.findall(r"https?://([a-z0-9.\-*{}]+)", p.read_text(encoding="utf-8").lower()))
    ignore = ("127.0.0.1", "localhost", "www.w3.org", "example.com", "example.invalid", "openapi.vercel.sh")
    families = {"open-meteo.com": "open-meteo", "komoot.io": "photon", "met.no": "met norway", "openstreetmap.org": "openstreetmap", "github.com": "github"}
    for h in sorted(hosts):
        if h.startswith(ignore):
            continue
        fam = next((v for k, v in families.items() if h.endswith(k)), None)
        assert fam and fam in costs, f"external host {h} is not documented in COSTS.md"


def test_documented_env_vars_exist_in_env_example():
    env = (ROOT / ".env.example").read_text()
    for text in (ROOT / "docs" / "DEPLOYMENT.md", ROOT / "README.md"):
        for var in set(re.findall(r"`([A-Z][A-Z0-9_]{3,})`", text.read_text())):
            if var in {"ENVIRONMENT", "NOMINATIM_CONTACT", "GITHUB_URL", "DATABASE_URL", "CORS_ORIGINS", "MODEL_CACHE_SIZE", "ENABLE_XGBOOST", "OVERLAY_TILE_URL"}:
                assert re.search(rf"^#?\s*{var}=", env, re.M), f"{var} documented but missing from .env.example"
