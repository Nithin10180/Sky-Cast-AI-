"""Train and evaluate models offline (run on your own computer, never on the free host).

Examples:
  python scripts/train_models.py --cities all-ml                 # Linear, Tree, Forest, Gradient Boosting
  python scripts/train_models.py --cities bengaluru --fast       # quick smoke run
  python scripts/train_models.py --models linear_regression decision_tree random_forest
  python scripts/train_models.py --refit-full                    # refit chosen params on train+validation for deployment
"""
import _bootstrap  # noqa: F401
from app.ml.train import main

if __name__ == "__main__":
    raise SystemExit(main())
