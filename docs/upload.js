// Batch scoring for the Upload tab: read a CSV or Excel file, clean and score every row
// with the same model as the checker, and offer the results as a CSV download.
(function () {
  const $ = (s) => document.querySelector(s);
  const REQUIRED = ["Hour_of_Day", "City", "Payment_Method", "Merchant_Category", "Device_Type",
    "Amount_IQD", "Distance_From_Home_km", "Tx_Count_Last_1H", "Account_Age_Days", "Is_Foreign_IP"];
  // other spellings we accept for column names (the brief itself uses some of these)
  const ALIASES = {
    transactionid: "Transaction_ID", id: "Transaction_ID", txnid: "Transaction_ID",
    hourofday: "Hour_of_Day", hour: "Hour_of_Day", city: "City",
    paymentmethod: "Payment_Method", payment: "Payment_Method", merchantcategory: "Merchant_Category", merchant: "Merchant_Category",
    devicetype: "Device_Type", device: "Device_Type", amountiqd: "Amount_IQD", amount: "Amount_IQD",
    distancefromhomekm: "Distance_From_Home_km", distancekm: "Distance_From_Home_km", distance: "Distance_From_Home_km",
    txcountlast1h: "Tx_Count_Last_1H", txcount1h: "Tx_Count_Last_1H", txcount: "Tx_Count_Last_1H",
    accountagedays: "Account_Age_Days", accountage: "Account_Age_Days",
    isforeignip: "Is_Foreign_IP", foreignip: "Is_Foreign_IP", isfraud: "Is_Fraud", fraud: "Is_Fraud", label: "Is_Fraud",
  };
  const key = (h) => String(h).replace(/^﻿/, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  let lastOut = null, lastName = "results";

  function parseCSV(text) {
    text = text.replace(/^﻿/, "");
    const rows = []; let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') q = false;
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(cell); cell = "";
        if (row.some((v) => v !== "")) rows.push(row);
        row = [];
      } else cell += c;
    }
    row.push(cell);
    if (row.some((v) => v !== "")) rows.push(row);
    return rows;
  }

  function loadSheetJS() {
    if (window.XLSX) return Promise.resolve();
    // local copy first, the same version from cdnjs as a backup
    const tryLoad = (src) => new Promise((ok, fail) => {
      const s = document.createElement("script");
      s.src = src; s.onload = ok; s.onerror = fail;
      document.head.appendChild(s);
    });
    return tryLoad("vendor/xlsx.full.min.js")
      .catch(() => tryLoad("https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js"))
      .catch(() => { throw new Error("Could not load the Excel reader. Save the file as CSV and try again."); });
  }

  async function readFile(file) {
    const name = file.name.toLowerCase();
    if (name.endsWith(".csv") || name.endsWith(".txt")) return parseCSV(await file.text());
    if (/\.(xlsx|xlsm|xls)$/.test(name)) {
      await loadSheetJS();
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      return XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: "" })
        .filter((r) => r.some((v) => v !== "" && v !== null));
    }
    throw new Error("Use a .csv, .xlsx or .xls file.");
  }

  function toLabel(v) {
    const s = String(v ?? "").trim().toLowerCase();
    if (["1", "1.0", "yes", "true", "fraud"].includes(s)) return 1;
    if (["0", "0.0", "no", "false", "normal"].includes(s)) return 0;
    return null;
  }

  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (v, d = 0) => (v === "" || v === null || v === undefined || Number.isNaN(Number(v))) ? esc(v) : Number(v).toLocaleString("en-US", { maximumFractionDigits: d });
  const csvCell = (v) => { const s = String(v ?? ""); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

  function score(rows, fileName) {
    const M = window.RAQIB_MODEL;
    if (rows.length < 2) throw new Error("The file has no data rows.");
    const header = rows[0].map((h) => String(h).trim());
    const map = {};
    header.forEach((h, i) => { const k = ALIASES[key(h)]; if (k && !(k in map)) map[k] = i; });
    const missing = REQUIRED.filter((c) => !(c in map));
    if (missing.length) throw new Error("Missing column" + (missing.length > 1 ? "s" : "") + ": " + missing.join(", ") + ". Download the template to see the expected layout.");

    const hasLabel = "Is_Fraud" in map && rows.slice(1).some((r) => toLabel(r[map.Is_Fraud]) !== null);
    const seen = new Set(); let dups = 0, cleaned = 0;
    const out = rows.slice(1).map((r, i) => {
      const raw = {};
      REQUIRED.forEach((c) => (raw[c] = r[map[c]]));
      raw.Is_Foreign_IP = toLabel(raw.Is_Foreign_IP) ?? Number(raw.Is_Foreign_IP);
      const sig = REQUIRED.map((c) => raw[c]).join("|") + "|" + (map.Transaction_ID !== undefined ? r[map.Transaction_ID] : "");
      if (seen.has(sig)) dups++; else seen.add(sig);
      const res = FraudModel.predict(M, raw);
      if (res.notes.length) cleaned++;
      return { id: map.Transaction_ID !== undefined && r[map.Transaction_ID] !== "" ? r[map.Transaction_ID] : "row " + (i + 2),
        row: r, raw, p: res.p, fraud: res.fraud, notes: res.notes, label: hasLabel ? toLabel(r[map.Is_Fraud]) : null };
    });
    lastOut = { header, out, hasLabel };
    lastName = fileName.replace(/\.[^.]+$/, "") + "_scored.csv";
    render(out, hasLabel, dups, cleaned, fileName);
  }

  function render(out, hasLabel, dups, cleaned, fileName) {
    const n = out.length, flagged = out.filter((o) => o.fraud).length;
    $("#upName").textContent = fileName;
    $("#upRows").textContent = n.toLocaleString("en-US");
    $("#upFraud").textContent = flagged.toLocaleString("en-US");
    $("#upFraudPct").textContent = (flagged / n * 100).toFixed(1) + "% of rows";
    $("#upClean").textContent = cleaned.toLocaleString("en-US");
    $("#upDup").textContent = dups ? `${dups} duplicate row${dups > 1 ? "s" : ""} found (still scored)` : "no duplicate rows";

    const acc = $("#upAcc");
    const labelled = out.filter((o) => o.label !== null);
    if (hasLabel && labelled.length) {
      let tp = 0, fp = 0, fn = 0, tn = 0;
      labelled.forEach((o) => { if (o.fraud && o.label) tp++; else if (o.fraud) fp++; else if (o.label) fn++; else tn++; });
      const prec = tp + fp ? tp / (tp + fp) : 0, rec = tp + fn ? tp / (tp + fn) : 0, f1 = prec + rec ? 2 * prec * rec / (prec + rec) : 0;
      const cards = [["Accuracy", (tp + tn) / labelled.length], ["Precision", prec], ["Recall", rec], ["F1-score", f1]];
      acc.innerHTML = `<h3>Your file has an Is_Fraud column, so here is how the model did</h3>
        <p class="sub">${labelled.length.toLocaleString("en-US")} labelled rows compared with the model's verdict</p>
        <div class="acc-grid">${cards.map(([k, v]) => `<div><b>${v.toFixed(3)}</b><span>${k}</span></div>`).join("")}</div>
        <div class="cm">
          <div class="cm-c ok"><b>${tp}</b><span>fraud caught</span></div>
          <div class="cm-c bad"><b>${fn}</b><span>fraud missed</span></div>
          <div class="cm-c bad"><b>${fp}</b><span>false alarms</span></div>
          <div class="cm-c ok"><b>${tn}</b><span>normal, correctly passed</span></div>
        </div>`;
      acc.hidden = false;
    } else acc.hidden = true;

    const top = out.filter((o) => o.fraud).sort((a, b) => b.p - a.p);
    const shown = top.slice(0, 50);
    $("#upTable").innerHTML = shown.length ? shown.map((o) => `<tr>
      <td><code>${esc(o.id)}</code></td><td><span class="tag-f">${(o.p * 100).toFixed(0)}%</span></td>
      <td>${esc(o.raw.City)}</td><td class="num">${fmt(o.raw.Amount_IQD)}</td><td class="num">${fmt(o.raw.Distance_From_Home_km, 1)}</td>
      <td class="num">${fmt(o.raw.Tx_Count_Last_1H)}</td><td class="num">${fmt(o.raw.Account_Age_Days)}</td>
      ${hasLabel ? `<td>${o.label === 1 ? "✓ fraud" : o.label === 0 ? "✗ normal" : "–"}</td>` : ""}</tr>`).join("")
      : `<tr><td colspan="8" class="empty">No transactions were flagged as fraud.</td></tr>`;
    $("#upLabelHead").hidden = !hasLabel;
    $("#upTableNote").textContent = top.length > 50 ? `Showing the 50 most suspicious of ${top.length} flagged. The download has every row.` : `${top.length} flagged. The download has every row.`;
    $("#upResults").hidden = false;
    $("#upError").textContent = "";
    $("#upResults").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function download() {
    if (!lastOut) return;
    const { header, out } = lastOut;
    const lines = [header.concat(["Predicted_Is_Fraud", "Fraud_Probability", "Cleaning_Notes"]).map(csvCell).join(",")];
    out.forEach((o) => lines.push(o.row.concat([o.fraud ? 1 : 0, o.p.toFixed(4), o.notes.join("; ").replace(/_/g, " ")]).map(csvCell).join(",")));
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = lastName;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  async function handle(fileOrUrl, name) {
    const status = $("#upStatus");
    $("#upError").textContent = "";
    status.textContent = "Reading " + name + "…";
    try {
      let rows;
      if (typeof fileOrUrl === "string") {
        const res = await fetch(fileOrUrl);
        if (!res.ok) throw new Error("Could not load the sample file.");
        const blob = await res.blob();
        rows = await readFile(new File([blob], name));
      } else rows = await readFile(fileOrUrl);
      status.textContent = `Scoring ${Math.max(0, rows.length - 1).toLocaleString("en-US")} rows…`;
      await new Promise((r) => setTimeout(r, 30));
      score(rows, name);
      status.textContent = "";
    } catch (e) {
      status.textContent = "";
      $("#upError").textContent = e.message;
      $("#upResults").hidden = true;
    }
  }

  window.RaqibUpload = {
    init() {
      const drop = $("#drop"), input = $("#upFile");
      input.addEventListener("change", () => { if (input.files[0]) handle(input.files[0], input.files[0].name); input.value = ""; });
      ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
      ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
      drop.addEventListener("drop", (e) => { const f = e.dataTransfer.files[0]; if (f) handle(f, f.name); });
      document.querySelectorAll("[data-sample]").forEach((b) => b.addEventListener("click", () => handle("samples/" + b.dataset.sample, b.dataset.sample)));
      $("#upDownload").addEventListener("click", download);
    },
  };
})();
