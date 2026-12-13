"""Generate evaluation figures (docs/figures/*.png) and docs/RESULTS.md from the saved artifacts.

Needs: pip install -r requirements-ml.txt
"""
import _bootstrap  # noqa: F401
import argparse
from pathlib import Path

from app.config import get_settings
from app.ml.report import make_figures


def main() -> int:
    s = get_settings()
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--artifacts-dir", type=Path, default=s.artifacts_dir)
    ap.add_argument("--data-dir", type=Path, default=s.data_dir / "raw")
    ap.add_argument("--out", type=Path, default=Path(__file__).resolve().parent.parent / "docs" / "figures")
    a = ap.parse_args()
    try:
        files = make_figures(a.artifacts_dir, a.data_dir, a.out)
    except ImportError as e:  # matplotlib/seaborn are offline-only extras, never installed on the host
        print(f"Missing plotting library ({e.name}). Install the offline extras first:  pip install -r requirements-ml.txt")
        return 1
    if not files:
        print("No trained artifacts found. Run scripts/train_models.py first.")
        return 1
    print(f"Wrote {len(files)} figures to {a.out} and {a.out.parent / 'RESULTS.md'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
