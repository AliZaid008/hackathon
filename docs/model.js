// Runs the exported Random Forest pipeline in the browser.
// Mirrors the notebook: fixed cleaning limits -> features -> median impute + missing flags
// -> standard scaling -> one-hot -> average of 400 trees.

(function (root) {
  const CITY = {
    "baghdad": "Baghdad", "بغداد": "Baghdad", "basra": "Basra", "البصرة": "Basra",
    "erbil": "Erbil", "أربيل": "Erbil", "اربيل": "Erbil", "najaf": "Najaf", "النجف": "Najaf",
    "karbala": "Karbala", "كربلاء": "Karbala", "nineveh": "Nineveh", "نينوى": "Nineveh", "mosul": "Nineveh",
    "sulaymaniyah": "Sulaymaniyah", "السليمانية": "Sulaymaniyah",
  };
  const PAY = {
    qicard: "QiCard", zaincash: "ZainCash", asiahawala: "AsiaHawala",
    fibcard: "FIB_Card", mastercardrafidain: "MasterCard_Rafidain",
  };

  const isNum = (v) => typeof v === "number" && Number.isFinite(v);

  function toNum(v) {
    if (v === null || v === undefined || v === "") return NaN;
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  }

  function normCity(v) {
    if (v === null || v === undefined || v === "") return null;
    const k = String(v).trim();
    return CITY[k.toLowerCase()] || k;
  }

  function normPay(v) {
    if (v === null || v === undefined || v === "") return null;
    const k = String(v).toLowerCase().replace(/[^a-z0-9]/g, "");
    return PAY[k] || String(v).trim();
  }

  // returns {x: feature vector, notes: list of cleaning actions taken}
  function prepare(M, raw) {
    const notes = [];
    const r = {};
    for (const f of M.num_features) r[f] = toNum(raw[f]);

    for (const [col, [lo, hi]] of Object.entries(M.limits)) {
      if (isNum(r[col]) && (r[col] < lo || r[col] > hi)) {
        notes.push(`${col} = ${r[col].toLocaleString()} is outside ${lo.toLocaleString()}–${hi.toLocaleString()}, treated as missing`);
        r[col] = NaN;
      }
    }
    r.Log_Amount = isNum(r.Amount_IQD) ? Math.log1p(r.Amount_IQD) : NaN;
    r.Is_Night = isNum(r.Hour_of_Day) && r.Hour_of_Day >= 0 && r.Hour_of_Day <= 5 ? 1 : 0;

    const nums = M.num_features.map((f, i) => {
      if (isNum(r[f])) return r[f];
      if (f !== "Log_Amount") notes.push(`${f} missing, filled with training median ${M.medians[i].toLocaleString()}`);
      return M.medians[i];
    });
    const flags = M.flag_features.map((i) => (isNum(r[M.num_features[i]]) ? 0 : 1));
    const block = nums.concat(flags).map((v, i) => (v - M.scale_mean[i]) / M.scale_std[i]);

    const cats = {
      City: normCity(raw.City),
      Payment_Method: normPay(raw.Payment_Method),
      Merchant_Category: raw.Merchant_Category ? String(raw.Merchant_Category).trim() : null,
      Device_Type: raw.Device_Type ? String(raw.Device_Type).trim() : null,
    };
    const onehot = [];
    M.cat_features.forEach((f, j) => {
      const v = cats[f] || "Unknown";
      M.categories[j].forEach((c) => onehot.push(c === v ? 1 : 0));
    });
    return { x: block.concat(onehot), notes };
  }

  function treeProba(t, x) {
    let n = 0;
    while (t.l[n] !== -1) n = Math.fround(x[t.f[n]]) <= t.t[n] ? t.l[n] : t.r[n];
    return t.p[n];
  }

  function predict(M, raw) {
    const { x, notes } = prepare(M, raw);
    const votes = M.trees.map((t) => treeProba(t, x));
    const p = votes.reduce((a, b) => a + b, 0) / votes.length;
    const fraudTrees = votes.filter((v) => v >= 0.5).length;
    return { p, fraud: p >= 0.5, fraudTrees, total: votes.length, notes };
  }

  const api = { prepare, predict };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.FraudModel = api;
})(typeof window !== "undefined" ? window : globalThis);
