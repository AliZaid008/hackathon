# Raqib: fraud detection for Iraqi e-payments

**Track 2: Smart Fraud Detection in Electronic Payments**
Data & AI Hackathon, College of Artificial Intelligence, University of Baghdad

**Live demo:** https://alizaid008.github.io/hackathon/

![Checking one transaction, with the reasons it was flagged](screenshots/checker.jpg)

![The 120 test payments: fraud sits in its own corner](screenshots/results.jpg)

A Random Forest that flags fraudulent card, wallet and hawala payments (QiCard, ZainCash, FIB, AsiaHawala, Rafidain MasterCard) in a small, imbalanced and deliberately messy dataset.

## Results

| Metric (fraud class) | 5-fold CV ×5 shuffles | 20% hold-out |
|---|---|---|
| **F1-score** | **1.000** (±0.000) | **1.000** |
| Precision | 1.000 | 1.000 |
| Recall | 1.000 | 1.000 |
| ROC-AUC | 1.000 | 1.000 |
| Accuracy | — | 1.000 |

On the test file the model flags **17 of 120** transactions as fraud (14.2%, close to the 15% fraud rate in training).

## Repository

```
├── fraud_detection_track2.ipynb   # full pipeline: EDA → cleaning → modelling → submission
├── submission_track2.csv          # Transaction_ID, Is_Fraud (120 rows)
├── data/                          # original train/test CSVs from the organisers
├── figures/                       # charts saved by the notebook
├── docs/                          # web demo (GitHub Pages)
│   ├── index.html
│   ├── model.js                   # the trained forest, re-implemented in JavaScript
│   ├── model.json                 # exported by the last notebook cell
│   ├── upload.js, stress-test.html # Upload tab and bonus report
│   ├── samples/, vendor/          # sample files, Excel reader (SheetJS)
│   └── *.csv                      # prediction downloads for the Results tab
├── bonus_synthetic_test/          # bonus: stress test on synthetic data (separate)
└── requirements.txt
```

Run it:

```bash
pip install -r requirements.txt
jupyter notebook fraud_detection_track2.ipynb   # Run All, about 1 minute
```

The notebook rewrites `submission_track2.csv`, the figures and everything the web demo loads from `docs/`.

## Data cleaning

The training file has 615 rows and 12 columns, 92 of them fraud (15%). Problems found and how they were handled:

| Problem | Count | Fix |
|---|---|---|
| Exact duplicate rows | 15 | Dropped (training only; every test row needs a prediction) |
| City written 27 ways (`BAGHDAD`, `baghdad`, `"Baghdad "`, `بغداد`, …) | 7 real cities | Trim, lower-case, map English and Arabic names to one spelling |
| Payment method written 18 ways (`Zain Cash`, `ZAINCASH`, `Qi_Card`, …) | 5 real methods | Keep letters only, lower-case, map |
| Placeholder or negative amounts (999,999,999 · 500,000,000 · −25,000) | 9 | Valid range 1 to 50M IQD, otherwise missing |
| Impossible distances (25,000 · 18,500 · −50 km) | 9 | Valid range 0 to 2,000 km, otherwise missing |
| Impossible account ages (99,999 · 45,000 · −15 days) | 7 | Valid range 0 to 7,300 days, otherwise missing |
| Hour outside 0–23 | 0 | Rule kept in case the test file has one |
| Missing values (≈27 per column) | — | Median for numbers, `"Unknown"` for device, plus a 0/1 "was missing" flag |

The limits are fixed rules, not values learned from the data, so train and test are cleaned the same way. Missing values are filled inside the scikit-learn pipeline, so the medians come only from the training fold and nothing leaks into validation.

The "was missing" flags matter. TXN-5487 is a fraud whose amount was the 500,000,000 placeholder. Once that amount is cleared, the plain logistic regression misses it, while the models with missing flags catch it.

## What separates fraud from normal

| Median | Normal (510) | Fraud (90) |
|---|---|---|
| Amount | 128,800 IQD | 2,407,650 IQD |
| Distance from home | 8.3 km | 459.8 km |
| Transactions in last hour | 1 | 9 |
| Account age | 924 days | 68 days |
| Hour | 14:00 | 04:00 |
| Foreign IP | 5% | 63% |

City, payment method and merchant carry almost no signal (together under 2% of the forest's importance).

## Encoding, scaling, imbalance

- Numeric features plus `Log_Amount` and `Is_Night` (00:00–05:59): median imputation with missing flags, then `StandardScaler`
- Categorical features: `OneHotEncoder(handle_unknown="ignore")`
- 10 input columns become 37 model features
- Imbalance (15% fraud): compared `class_weight="balanced"` against `SMOTE`, with SMOTE applied only inside the training fold through an `imblearn` pipeline

## Model selection

Six candidates, scored with stratified 5-fold cross-validation repeated over 5 random shuffles (25 folds):

| Model | F1 | Precision | Recall | ROC-AUC |
|---|---|---|---|---|
| **Random Forest, balanced + missing flags** | **1.000** | **1.000** | **1.000** | **1.000** |
| Random Forest + SMOTE + missing flags | 0.999 | 1.000 | 0.998 | 1.000 |
| Logistic Regression, balanced + missing flags | 0.998 | 1.000 | 0.996 | 1.000 |
| Logistic Regression + SMOTE + missing flags | 0.995 | 1.000 | 0.991 | 1.000 |
| Logistic Regression, balanced | 0.994 | 1.000 | 0.989 | 1.000 |
| Gradient Boosting + missing flags | 0.981 | 0.994 | 0.969 | 0.991 |

All six scored 1.000 on the single 80/20 hold-out split. With only 18 fraud cases in that split, the repeated cross-validation decided.

**Final model:** `RandomForestClassifier(n_estimators=400, class_weight="balanced", random_state=42)`, refit on all 600 clean rows, decision threshold 0.5. The logistic regression gives the same 17 test predictions and is kept in the notebook because its weights are easy to read.

Most important features: distance from home (26%), amount (25%), transactions in the last hour (23%), account age (13%).

A note on the perfect score: the fraud pattern in this dataset is very clear (see the medians above), so near-perfect separation is expected rather than a sign of leakage. Duplicates are removed before splitting, all preprocessing is fitted inside each fold, and the test file shares no IDs with training.

## Web demo

`docs/index.html` is a static page (no server), hosted on GitHub Pages and built to work on phones. It has four tabs:

- **Checker**: pick an example or enter a transaction, and the trained forest scores it live in the browser. You see the fraud probability, how many of the 400 trees vote fraud, and which signals look suspicious. Values outside the same real-world limits used in cleaning (for example a negative distance) are rejected with a message instead of being scored. An empty field counts as missing and is filled from the training data.
- **Upload**: drop in a CSV or Excel file (same columns as the hackathon data) and every row is cleaned and scored in the browser. If the file has an `Is_Fraud` column, the page also shows accuracy, precision, recall, F1 and the confusion matrix. The scored file can be downloaded with a probability and cleaning notes for each row. Samples and a template are included.
- **Results**: summary of the 120 test predictions with charts, plus downloads of `submission_track2.csv` and a detailed CSV with each fraud probability.
- **Data**: what was cleaned, and charts comparing normal and fraud payments (amount, distance, account age, burst size, hour of day).
- **Model**: the six candidates compared, final scores, and feature importance.

The forest runs in plain JavaScript from `model.json`. On all 120 test rows its probabilities match scikit-learn's exactly. The notebook regenerates `model.json` and both CSV downloads.

## Bonus: stress test on synthetic data

`bonus_synthetic_test/` is extra work, kept separate from the hackathon files. The model is still trained only on the real training set. `synthetic_stress_test.ipynb` builds made-up transactions from the real per-class patterns and tests the model on them. Report page: [stress-test.html](https://alizaid008.github.io/hackathon/stress-test.html).

| Test | Result (Random Forest) |
|---|---|
| 5,000 look-alike transactions | accuracy 1.000, 0 mistakes |
| Same, as a messy file (28 city spellings, placeholders, 1,371 blanks, duplicates) | accuracy 1.000 |
| Fraud hiding one warning sign (six cases) | at least 99.7% of fraud caught |
| Fraud at 15% / 5% / 1% of 10,000 payments | F1 1.000 at every rate, at most 1 false alarm |
| Fraud with half its signs disguised | 61.6% caught, precision still 1.000 |

When fraud is disguised, the model misses it rather than raising false alarms. At full disguise, fraud is identical to a normal payment in all 10 columns, so no model trained on these columns could catch it.

To publish: Settings → Pages → Source: *Deploy from a branch* → `main` / `/docs`.
