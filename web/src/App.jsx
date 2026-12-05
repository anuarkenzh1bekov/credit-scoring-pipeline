import { useCallback, useEffect, useMemo, useState } from "react";
import { getApplications, getModelInfo, getStats, score } from "./api.js";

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
function Tiles({ apps }) {
  const s = useMemo(() => {
    if (!apps?.length) return null;
    const approved = apps.filter((a) => a.decision === "approve").length;
    return { n: apps.length, approved, rejected: apps.length - approved, avg: apps.reduce((t, a) => t + a.probability_of_default, 0) / apps.length };
  }, [apps]);
  const tiles = [
    ["Scored", s ? String(s.n) : "–", "applications"],
    ["Approved", s ? String(s.approved) : "–", s ? pct(s.approved / s.n, 0) + " of scored" : ""],
    ["Rejected", s ? String(s.rejected) : "–", s ? pct(s.rejected / s.n, 0) + " of scored" : ""],
    ["Average PD", s ? pct(s.avg, 2) : "–", "most recent 50"],
  ];
  return (
    <div className="tiles">
      {tiles.map(([label, value, note]) => (
        <div className="tile" key={label}>
          <span className="tile-label">{label}</span>
          <strong className="tile-num"><Num text={value} /></strong>
          <span className="tile-note">{note || (apps ? "Score one to start" : "Loading…")}</span>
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

function Dashboard({ apps, stats, threshold }) {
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
        <div className="tabs" role="group" aria-label="Filter by decision">
          {[["all", "All"], ["approve", "Approved"], ["reject", "Rejected"]].map(([k, l]) => (
            <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>
      </div>

      <div className="card history-card">
        {apps == null && <p className="state">Loading applications…</p>}
        {apps?.length === 0 && <p className="state">No applications yet</p>}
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

/* ---------------- App ---------------- */
export default function App() {
  const [info, setInfo] = useState(null);
  const [infoErr, setInfoErr] = useState(null);
  const [apps, setApps] = useState(null);
  const [stats, setStats] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(() => (location.hash === "#/decisions" ? "decisions" : "score"));

  useEffect(() => {
    const on = () => { setPage(location.hash === "#/decisions" ? "decisions" : "score"); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  useEffect(() => { getModelInfo().then(setInfo).catch((e) => setInfoErr(e.message)); }, []);

  const load = useCallback(() => {
    getApplications().then(setApps).catch(() => setApps(null));
    getStats().then(setStats).catch(() => setStats(null));
  }, []);
  useEffect(() => { load(); }, [load]);

  const onResult = (r) => { setResult(r); load(); };

  return (
    <div className="page">
      <header className="nav">
        <span className="brand">Credit Scoring Desk</span>
        <nav className="nav-links" aria-label="Sections">
          <a href="#/" aria-current={page === "score" ? "page" : undefined}>New application</a>
          <a href="#/decisions" aria-current={page === "decisions" ? "page" : undefined}>Recent decisions</a>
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
                <Tiles apps={apps} />
                <ModelCard info={info} error={infoErr} />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="page-top"><Tiles apps={apps} /></div>
            <Dashboard apps={apps} stats={stats} threshold={info?.threshold} />
          </>
        )}
      </main>

    </div>
  );
}

