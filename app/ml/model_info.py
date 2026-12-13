"""Plain-language descriptions of each algorithm, shown in the ML Prediction Lab and served by /api/models."""
from __future__ import annotations

MODEL_INFO: dict[str, dict] = {
    "persistence": {
        "label": "Persistence baseline", "family": "baseline",
        "summary": "Predicts that the temperature will stay exactly as it is now.",
        "how_it_works": "Forecast(t+h) = Temperature(t). No learning at all. It is surprisingly hard to beat at 1-3 hours, "
                        "which is why every ML model here is scored against it.",
        "strengths": ["Zero cost, zero training", "A strict honesty check for the learned models"],
        "weaknesses": ["Ignores the day/night cycle, so it degrades quickly beyond a few hours"],
        "settings": "None.",
    },
    "linear_regression": {
        "label": "Linear Regression", "family": "linear",
        "summary": "Fits one straight-line (linear) relationship between the input features and the expected temperature change.",
        "how_it_works": "Finds the weights that minimise the squared error between predicted and actual temperature change. "
                        "Inputs are standardised first so the weights are comparable.",
        "strengths": ["Fast and tiny", "Easy to interpret: each weight is a feature's linear effect", "Strong baseline for smooth patterns"],
        "weaknesses": ["Cannot capture non-linear interactions (e.g. cloud cover x time of day)"],
        "settings": "StandardScaler + ordinary least squares.",
    },
    "decision_tree": {
        "label": "Decision Tree", "family": "tree",
        "summary": "Learns a flowchart of yes/no questions about the features (e.g. 'is the 24 h temperature change above 2 °C?').",
        "how_it_works": "Recursively splits the data on the feature/threshold that most reduces squared error. Each leaf predicts the "
                        "average temperature change of the training rows that landed there.",
        "strengths": ["Captures non-linear rules and interactions", "Needs no scaling"],
        "weaknesses": ["One tree is unstable and overfits easily, so depth and leaf size are restricted"],
        "settings": "max_depth and min_samples_leaf chosen on the validation split.",
    },
    "random_forest": {
        "label": "Random Forest", "family": "ensemble (bagging)",
        "summary": "Averages many decision trees, each trained on a different random sample and feature subset.",
        "how_it_works": "Bootstrap sampling and random feature selection make the trees disagree in useful ways; averaging them "
                        "cancels much of the individual overfitting. Forest size is capped (few, shallow trees with large leaves) "
                        "so the saved model stays small enough for a 512 MB host.",
        "strengths": ["Robust, handles non-linear relationships", "Usually the strongest 'default' tabular model"],
        "weaknesses": ["Larger than a single tree", "Cannot extrapolate beyond the temperatures it saw in training"],
        "settings": "40 trees (20 in --fast), max_depth 10-14, min_samples_leaf 20-50, max_features 0.5.",
    },
    "gradient_boosting": {
        "label": "Gradient Boosting", "family": "ensemble (boosting)",
        "summary": "Builds small trees one after another, each correcting the mistakes of the ones before it.",
        "how_it_works": "Starts from a constant prediction, then repeatedly fits a shallow tree to the current residual errors and "
                        "adds a fraction (the learning rate) of it to the model.",
        "strengths": ["Often the most accurate tree model", "Compact because the trees are shallow"],
        "weaknesses": ["Sequential training is slower", "Sensitive to learning rate and number of trees"],
        "settings": "80 trees (40 in --fast), max_depth 2-3, learning_rate 0.05-0.1, subsample 0.8.",
    },
    "xgboost": {
        "label": "XGBoost (optional)", "family": "ensemble (boosting)",
        "summary": "A fast, regularised implementation of gradient boosting. Optional: needs requirements-ml.txt and ENABLE_XGBOOST.",
        "how_it_works": "Same boosting idea as Gradient Boosting with second-order optimisation, L1/L2 regularisation and histogram-based splits.",
        "strengths": ["Fast training", "Strong regularisation"],
        "weaknesses": ["Extra dependency that is not needed for the core app"],
        "settings": "hist tree method, 150 trees, max_depth 3-5.",
    },
}
