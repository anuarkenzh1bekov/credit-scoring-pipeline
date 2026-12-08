import { useCallback, useEffect, useMemo, useState } from "react";
import { getApplications, getModelInfo, getMonitoring, getPsi, getStats, score } from "./api.js";

const pageOf = () => (location.hash === "#/decisions" ? "decisions" : location.hash === "#/monitoring" ? "monitoring" : "score");
const pct = (v, d = 1) => `${(v * 100).toFixed(d)}%`;

const FIELDS = [
  { key: "age", label: "Age", hint: "18–120", step: 1, int: true, min: 18 },
  { key: "monthly_income", label: "Monthly income", hint: "USD, optional", step: 1, optional: true },
  { key: "revolving_utilization", label: "Revolving utilization", hint: "0.35 = 35%", step: "any" },
  { key: "debt_ratio", label: "Debt ratio", hint: "Debt / income", step: "any" },
  { key: "open_credit_lines", label: "Open credit lines", hint: "Loans and cards", step: 1, int: true },
  { key: "real_estate_loans", label: "Real estate loans", hint: "Mortgages, HELOC", step: 1, int: true },
  { key: "late_30_59", label: "Late 30–59 days", hint: "Times", step: 1 },
  { key: "late_60_89", label: "Late 60–89 days", hint: "Times", step: 1, int: true },
  { key: "late_90", label: "Late 90+ days", hint: "Times", step: 1, int: true },
  { key: "dependents", label: "Dependents", hint: "Optional", step: 1, int: true, optional: true },
];

const rnd = (min, max) => min + Math.random() * (max - min);
const int = (min, max) => String(Math.round(rnd(min, max)));
const dec = (min, max, d = 2) => rnd(min, max).toFixed(d);
// ~70% clean borrowers, ~30% risky ones, so both decisions show up
function randomExample() {
  const risky = Math.random() < 0.3;
  const late = (p) => (risky && Math.random() < p ? int(1, 4) : "0");
  return {
    age: int(21, 75),
    monthly_income: int(1500, 12000),
    revolving_utilization: risky ? dec(0.6, 1.2) : dec(0.01, 0.5),
    debt_ratio: risky ? dec(0.5, 1.5) : dec(0.05, 0.4),
    open_credit_lines: int(1, 15),
    real_estate_loans: int(0, 3),
    late_30_59: late(0.7),
    late_60_89: late(0.5),
    late_90: late(0.5),
    dependents: int(0, 4),
  };
}

const Arrow = (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 12 12 4M5.5 4H12v6.5" />
  </svg>
);

const Num = ({ text }) => <>{text}</>;

function useCountUp(target, ms = 800) {
  const [v, setV] = useState(target ?? 0);
  useEffect(() => {
    if (target == null) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setV(target); return; }
    const t0 = performance.now();
    let raf;
    const tick = (t) => {
      const p = Math.min(1, (t - t0) / ms);
      setV(target * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

/* ---------------- Hero ---------------- */
function scallop() {
  // wavy rosette outline for the grade badge
  const pts = [], n = 120, R = 58, r = 4.5, lobes = 12;
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * Math.PI * 2, rad = R + r * Math.cos(lobes * t);
    pts.push(`${i ? "L" : "M"}${(64 + rad * Math.cos(t)).toFixed(1)} ${(64 + rad * Math.sin(t)).toFixed(1)}`);
  }
  return pts.join("") + "Z";
}
const SCALLOP = scallop();

function gradeOf(pd, thr) {
  const x = pd / thr;
  return x < 0.35 ? "A" : x < 0.65 ? "B" : x < 1 ? "C" : x < 1.6 ? "D" : "F";
}

function Gauge({ pd, threshold, tone, scale }) {
  const idle = pd == null;
  const score = idle ? null : Math.round(100 * (1 - Math.min(1, pd / scale)));
  const grade = idle || !threshold ? "–" : gradeOf(pd, threshold);
  return (
    <div className={`gauge ${tone}`}>
      <div className="g-score"><b>{idle ? "–" : score}</b><span>%</span></div>
      <div className="g-bar"><i style={{ left: `${idle ? 0 : score}%` }} /></div>
      <div className="g-cap"><span>Higher score means lower default risk.</span></div>
      <div className="g-grade" role="img" aria-label={`Grade ${grade}`}>
        <svg viewBox="0 0 128 128" aria-hidden="true"><path d={SCALLOP} /></svg>
        <em>{grade}</em><small>Your Grade</small>
      </div>
    </div>
  );
}

function ResultCard({ result, info, busy }) {
  const pd = result?.probability_of_default;
  const shown = useCountUp(pd);
  const threshold = result?.threshold ?? info?.threshold;
  const scale = Math.max(0.25, (threshold ?? 0.1) * 3);
  const tone = !result ? "idle" : result.decision === "approve" ? "ok" : "bad";
  return (
    <aside className="result" aria-label="Latest score">
      <div className={`stage ${tone}`}>
        <div className="stage-top">
          <span>Credit score</span>
          <span className="result-ver">{info ? info.version : "offline"}</span>
        </div>
        <Gauge pd={pd} threshold={threshold} tone={tone} scale={scale} />
      </div>
      <div className="result-body">
        <div className="result-foot">
          {busy ? <span className="result-hint">Scoring…</span> : result ? (
            <span className={`verdict ${tone}`}>{result.decision === "approve" ? "Approved" : "Rejected"}</span>
          ) : (
            <span className="result-hint">Submit an application to see a decision</span>
          )}
          {pd != null && threshold != null && <span className="result-meta" aria-live="polite">PD {pct(shown, 2)} · reject at ≥ {pct(threshold, 0)}</span>}
        </div>
      </div>
    </aside>
  );
}

function Hero({ result, info, busy }) {
  return (
    <section className="hero">
      <div className="hero-copy">
        <h1>Default risk for a loan application</h1>
        <p>Enter a borrower’s profile. The model returns a default probability and a decision.</p>
      </div>
      <ResultCard result={result} info={info} busy={busy} />
    </section>
  );
}

/* ---------------- Form ---------------- */
function ScoreForm({ onResult, onBusy }) {
  const [vals, setVals] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    const payload = {};
    for (const f of FIELDS) {
      const raw = (vals[f.key] ?? "").trim();
      if (raw === "") {
        if (!f.optional) { setError(`${f.label} is required.`); return; }
        payload[f.key] = null;
      } else {
        const n = Number(raw);
        if (Number.isNaN(n)) { setError(`${f.label} must be a number.`); return; }
        payload[f.key] = n;
      }
    }
    setBusy(true);
    onBusy(true);
    try { onResult(await score(payload)); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); onBusy(false); }
  };

  return (
    <section className="card form-card" id="score" aria-labelledby="form-h">
      <header className="card-head">
        <div>
          <h2 id="form-h">New application</h2>
          <p className="sub">Income and dependents are optional</p>
        </div>
        <button type="button" className="chip-btn" onClick={() => setVals(randomExample())}>Fill example</button>
      </header>
      <form onSubmit={submit} noValidate>
        <div className="fields">
          {FIELDS.map((f) => (
            <label className="field" key={f.key}>
              <span>{f.label}</span>
              <input
                type="number" inputMode={f.int ? "numeric" : "decimal"} step={f.step} min={f.min ?? 0}
                value={vals[f.key] ?? ""} placeholder={f.hint}
                onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value }))}
              />
            </label>
          ))}
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="submit" type="submit" disabled={busy}>
          {busy ? "Scoring…" : "Get decision"} <span className="submit-ic">{Arrow}</span>
        </button>
      </form>
    </section>
  );
}

/* ---------------- Stat tiles + black model card ---------------- */
function Tiles({ stats, loading }) {
  const s = stats && stats.total > 0 ? stats : null;
  const tiles = [
    ["Scored", s ? s.total.toLocaleString() : "–", "applications"],
    ["Approved", s ? s.approved.toLocaleString() : "–", s ? pct(s.approved / s.total, 0) + " of scored" : ""],
    ["Rejected", s ? s.rejected.toLocaleString() : "–", s ? pct(s.rejected / s.total, 0) + " of scored" : ""],
    ["Average PD", s && s.avg_probability != null ? pct(s.avg_probability, 2) : "–", s ? "all applications" : ""],
  ];
  return (
    <div className="tiles">
      {tiles.map(([label, value, note]) => (
        <div className="tile" key={label}>
          <span className="tile-label">{label}</span>
          <strong className="tile-num"><Num text={value} /></strong>
          <span className="tile-note">{note || (loading ? "Loading…" : "No applications yet")}</span>
        </div>
      ))}
    </div>
  );
}

function ModelCard({ info, error }) {
  const entries = info ? Object.entries(info.metrics ?? {}) : [];
  return (
    <section className="card dark model" aria-labelledby="model-h">
      <header className="card-head">
        <h2 id="model-h">Model quality</h2>
        <span className="chip-dark">{info ? info.version : "—"}</span>
      </header>
      {error && <p className="state-dark">Can’t load model info. {error}</p>}
      {!info && !error && <div className="skeleton-stack">{[0, 1].map((i) => <div key={i} className="skeleton dark-sk" />)}</div>}
      {info && (
        <>
          <p className="dark-big"><Num text={pct(info.threshold, 1)} /><span> reject threshold</span></p>
          <ul className="metrics">
            {entries.map(([k, v]) => (
              <li key={k}>
                <span>{k.replace(/_/g, " ")}</span>
                <strong>{typeof v === "number" ? v.toFixed(3) : String(v)}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/* ---------------- Dashboard ---------------- */
const fmtTime = (iso) => new Date(iso.endsWith("Z") || iso.includes("+") ? iso : iso + "Z").toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

function SourceSwitch({ source, setSource }) {
  return (
    <div className="tabs" role="group" aria-label="Application source">
      {[["web", "Web"], ["batch", "Batch"]].map(([k, l]) => (
        <button key={k} aria-pressed={source === k} onClick={() => setSource(k)}>{l}</button>
      ))}
    </div>
  );
}

function Dashboard({ apps, stats, threshold, source, setSource }) {
  const [tab, setTab] = useState("all");
  const [hover, setHover] = useState(null);
  const rows = useMemo(() => (apps ?? []).filter((a) => tab === "all" || a.decision === tab), [apps, tab]);
  const bars = useMemo(() => [...rows].reverse(), [rows]);
  const max = Math.max(0.01, ...bars.map((a) => a.probability_of_default), threshold ?? 0) * 1.1;
  const daily = stats?.daily ?? [];

  return (
    <section className="history" id="dashboard" aria-labelledby="dash-h">
      <div className="history-head">
        <h2 id="dash-h">Recent decisions</h2>
        <div className="head-tools">
          <SourceSwitch source={source} setSource={setSource} />
          <div className="tabs" role="group" aria-label="Filter by decision">
          {[["all", "All"], ["approve", "Approved"], ["reject", "Rejected"]].map(([k, l]) => (
            <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>
          ))}
          </div>
        </div>
      </div>

      <div className="card history-card">
        {apps == null && <p className="state">Loading applications…</p>}
        {apps?.length === 0 && <p className="state">No {source} applications yet</p>}
        {apps?.length > 0 && (
          <>
            <div className="chart-head">
              <strong className="chart-total"><Num text={String(rows.length)} /></strong>
              <span className="sub">default probability per application, oldest → newest</span>
            </div>
            <div className="bars" onMouseLeave={() => setHover(null)}>
              {threshold != null && (
                <div className="thr" style={{ bottom: `${(threshold / max) * 100}%` }}><b>reject ≥ {pct(threshold, 0)}</b></div>
              )}
              {bars.map((a) => (
                <button
                  key={a.id}
                  className={`bar ${a.decision === "reject" ? "rej" : ""} ${hover === a.id ? "on" : ""}`}
                  style={{ height: `${Math.max(1, (a.probability_of_default / max) * 100)}%` }}
                  aria-label={`#${a.id}: ${pct(a.probability_of_default, 2)}, ${a.decision}`}
                  onMouseEnter={() => setHover(a.id)} onFocus={() => setHover(a.id)} onBlur={() => setHover(null)}
                >
                  {hover === a.id && <span className="tip">#{a.id} · {pct(a.probability_of_default, 2)}</span>}
                </button>
              ))}
            </div>

            {daily.length > 0 && (
              <div className="table-wrap">
                <table>
                  <caption className="sr">Daily totals</caption>
                  <thead><tr><th>Day</th><th className="num">Scored</th><th className="num">Approved</th><th className="num">Approval rate</th></tr></thead>
                  <tbody>
                    {daily.slice(-7).reverse().map((d) => (
                      <tr key={d.day}><td>{d.day}</td><td className="num">{d.total}</td><td className="num">{d.approved}</td><td className="num strong">{pct(d.approval_rate, 1)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="table-wrap">
              <table>
                <thead><tr><th>ID</th><th>Time</th><th className="num">Age</th><th className="num">Income</th><th className="num">Late 90+</th><th className="num">PD</th><th>Decision</th></tr></thead>
                <tbody>
                  {rows.map((a) => (
                    <tr key={a.id}>
                      <td className="mute">#{a.id}</td>
                      <td>{fmtTime(a.created_at)}</td>
                      <td className="num">{a.age}</td>
                      <td className="num">{a.monthly_income == null ? <span className="mute">–</span> : a.monthly_income.toLocaleString()}</td>
                      <td className="num">{a.late_90}</td>
                      <td className="num strong">{pct(a.probability_of_default, 2)}</td>
                      <td><span className={`pill ${a.decision === "approve" ? "ok" : "bad"}`}>{a.decision === "approve" ? "Approved" : "Rejected"}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/* ---------------- Monitoring ---------------- */
const shortDay = (d) => new Date(d + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });

function LineChart({ days, series, domain, fmt, refs = [], label }) {
  const [hover, setHover] = useState(null);
  const W = 640, H = 240, L = 44, R = 16, T = 16, B = 28;
  const [lo, hi] = domain;
  const n = days.length;
  const x = (i) => (n === 1 ? (L + W - R) / 2 : L + (i / (n - 1)) * (W - L - R));
  const y = (v) => T + (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (H - T - B);
  const ticks = [0, 0.5, 1].map((t) => lo + t * (hi - lo));
  const step = Math.max(1, Math.ceil(n / 7));
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" />
            <text x={L - 8} y={y(t) + 4} textAnchor="end" className="axis">{fmt(t)}</text>
          </g>
        ))}
        {refs.map((r) => (
          <g key={r.label}>
            <line x1={L} x2={W - R} y1={y(r.value)} y2={y(r.value)} className="ref" />
            <text x={W - R} y={y(r.value) - 4} textAnchor="end" className="axis">{r.label}</text>
          </g>
        ))}
        {days.map((d, i) => i % step === 0 && (
          <text key={d} x={x(i)} y={H - 8} textAnchor="middle" className="axis">{shortDay(d)}</text>
        ))}
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} className="cursor" />}
        {series.map((s) => {
          const pts = s.values.map((v, i) => (v == null ? null : [x(i), y(v)]));
          const path = pts.reduce((acc, p, i) => (p ? acc + `${pts[i - 1] ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}` : acc), "");
          return (
            <g key={s.name} style={{ color: s.color }}>
              <path d={path} className="line" />
              {pts.map((p, i) => p && <circle key={i} cx={p[0]} cy={p[1]} r={hover === i ? 5 : 3} className="dot" />)}
            </g>
          );
        })}
        {days.map((d, i) => (
          <rect key={d} x={x(i) - (W - L - R) / Math.max(1, n - 1) / 2} y={T} width={(W - L - R) / Math.max(1, n - 1)} height={H - T - B}
            fill="transparent" onMouseEnter={() => setHover(i)} />
        ))}
      </svg>
      <div className="legend">
        {series.map((s) => (
          <span key={s.name}>
            <i style={{ background: s.color }} />{s.name}
            {hover != null && <b>{s.values[hover] == null ? "–" : fmt(s.values[hover])}</b>}
          </span>
        ))}
        {hover != null && <span className="legend-day">{shortDay(days[hover])}</span>}
      </div>
    </div>
  );
}

const PSI_COLOR = { stable: "ok", warning: "warn", alert: "bad" };

function MonitoringPage() {
  const [mon, setMon] = useState(null);
  const [psi, setPsi] = useState(null);
  const [err, setErr] = useState(null);

  useEffect(() => {
    Promise.all([getMonitoring(), getPsi()])
      .then(([m, p]) => { setMon(m); setPsi(p); })
      .catch((e) => setErr(e.message));
  }, []);

  if (err) return <div className="card"><p className="state">Can’t load monitoring. {err}</p></div>;
  if (!mon || !psi) return <div className="card"><p className="state">Loading monitoring…</p></div>;
  if (!mon.length) return <div className="card"><p className="state">No batch data yet. Monitoring appears after the first batch is scored.</p></div>;

  const days = mon.map((d) => d.day);
  const last = mon.at(-1);
  const lastPsi = psi.at(-1);
  const features = psi.length ? Object.keys(psi[0].psi) : [];
  const pick = (k) => mon.map((d) => d[k]);
  const psiMax = Math.max(0.3, ...psi.map((d) => d.max_psi)) * 1.1;
  const cards = [
    ["Latest day", shortDay(last.day), `${last.scored.toLocaleString()} scored`],
    ["Approval rate", pct(last.approval_rate, 1), "latest batch"],
    ["ROC AUC", last.roc_auc == null ? "–" : last.roc_auc.toFixed(3), last.roc_auc == null ? "no outcomes yet" : `${last.with_outcome} with outcome`],
    ["Max PSI", lastPsi ? lastPsi.max_psi.toFixed(3) : "–", lastPsi ? lastPsi.status : ""],
  ];

  return (
    <>
      <div className="page-top"><div className="tiles">
        {cards.map(([label, value, note]) => (
          <div className="tile" key={label}>
            <span className="tile-label">{label}</span>
            <strong className="tile-num">{value}</strong>
            <span className="tile-note">{note}</span>
          </div>
        ))}
      </div></div>

      <div className="mon-grid">
        <section className="card" aria-labelledby="m1">
          <h2 id="m1">Rates by day</h2>
          <p className="sub">Approval, default and bad rate among approved</p>
          <LineChart days={days} domain={[0, 1]} fmt={(v) => pct(v, 0)} label="Approval, default and bad rates by day" series={[
            { name: "Approval rate", color: "#0a6a3c", values: pick("approval_rate") },
            { name: "Default rate", color: "#b3261e", values: pick("default_rate") },
            { name: "Bad rate (approved)", color: "#c27a14", values: pick("bad_rate_approved") },
          ]} />
        </section>

        <section className="card" aria-labelledby="m2">
          <h2 id="m2">Model quality</h2>
          <p className="sub">ROC AUC on applications with known outcome</p>
          <LineChart days={days} domain={[0.5, 1]} fmt={(v) => v.toFixed(2)} label="ROC AUC by day" series={[
            { name: "ROC AUC", color: "#1a1a19", values: pick("roc_auc") },
          ]} />
        </section>

        <section className="card" aria-labelledby="m3">
          <h2 id="m3">Average default probability</h2>
          <p className="sub">Mean PD of each daily batch</p>
          <LineChart days={days} domain={[0, Math.max(0.1, ...mon.map((d) => d.avg_pd)) * 1.2]} fmt={(v) => pct(v, 1)} label="Average PD by day" series={[
            { name: "Avg PD", color: "#1a1a19", values: pick("avg_pd") },
          ]} />
        </section>

        <section className="card" aria-labelledby="m4">
          <h2 id="m4">Feature drift (PSI)</h2>
          <p className="sub">Worst feature per day. Under 0.1 stable, over 0.25 alert</p>
          <LineChart days={psi.map((d) => d.day)} domain={[0, psiMax]} fmt={(v) => v.toFixed(2)} label="Maximum PSI by day"
            refs={[{ value: 0.1, label: "0.10" }, { value: 0.25, label: "0.25" }]}
            series={[{ name: "Max PSI", color: "#b3261e", values: psi.map((d) => d.max_psi) }]} />
        </section>
      </div>

      <section className="card psi-card" aria-labelledby="m5">
        <h2 id="m5">PSI by feature</h2>
        <div className="table-wrap">
          <table>
            <caption className="sr">PSI per feature and day</caption>
            <thead>
              <tr><th>Feature</th>{psi.map((d) => <th key={d.day} className="num">{shortDay(d.day)}</th>)}</tr>
            </thead>
            <tbody>
              {features.map((f) => (
                <tr key={f}>
                  <td className="mute">{f.replace(/_/g, " ")}</td>
                  {psi.map((d) => {
                    const v = d.psi[f];
                    return <td key={d.day} className={`num psi-cell ${v >= 0.25 ? "bad" : v >= 0.1 ? "warn" : ""}`}>{v.toFixed(3)}</td>;
                  })}
                </tr>
              ))}
              <tr>
                <td className="strong">Status</td>
                {psi.map((d) => <td key={d.day} className="num"><span className={`pill ${PSI_COLOR[d.status]}`}>{d.status}</span></td>)}
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

/* ---------------- App ---------------- */
export default function App() {
  const [info, setInfo] = useState(null);
  const [infoErr, setInfoErr] = useState(null);
  const [apps, setApps] = useState(null);
  const [stats, setStats] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState("web");
  const [page, setPage] = useState(() => pageOf());

  useEffect(() => {
    const on = () => { setPage(pageOf()); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  useEffect(() => { getModelInfo().then(setInfo).catch((e) => setInfoErr(e.message)); }, []);

  // score page counts web applications; decisions page follows the switch
  const view = page === "decisions" ? source : "web";
  const load = useCallback(() => {
    getApplications(view).then(setApps).catch(() => setApps(null));
    getStats(view).then(setStats).catch(() => setStats(null));
  }, [view]);
  useEffect(() => { setApps(null); setStats(null); load(); }, [load]);

  const onResult = (r) => { setResult(r); load(); };

  return (
    <div className="page">
      <header className="nav">
        <span className="brand">Credit Scoring Desk</span>
        <nav className="nav-links" aria-label="Sections">
          <a href="#/" aria-current={page === "score" ? "page" : undefined}>New application</a>
          <a href="#/decisions" aria-current={page === "decisions" ? "page" : undefined}>Recent decisions</a>
          <a href="#/monitoring" aria-current={page === "monitoring" ? "page" : undefined}>Monitoring</a>
        </nav>
        <span className={`status ${infoErr ? "down" : info ? "up" : ""}`}><i />{infoErr ? "API offline" : info ? "API online" : "Connecting"}</span>
      </header>

      <main id="top">
        {page === "score" ? (
          <>
            <Hero result={result} info={info} busy={busy} />
            <div className="overlap">
              <ScoreForm onResult={onResult} onBusy={setBusy} />
              <div className="side">
                <Tiles stats={stats} loading={stats == null} />
                <ModelCard info={info} error={infoErr} />
              </div>
            </div>
          </>
        ) : page === "monitoring" ? (
          <MonitoringPage />
        ) : (
          <>
            <div className="page-top"><Tiles stats={stats} loading={stats == null} /></div>
            <Dashboard apps={apps} stats={stats} threshold={info?.threshold} source={source} setSource={setSource} />
          </>
        )}
      </main>

    </div>
  );
}

