import { useMemo, useRef, useState, type ChangeEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim, fileToBase64 } from "@hatch/space-sdk/client";
import { api, type ApiResponse } from "./api";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();

type Report = ApiResponse<typeof api, "listReports">["reports"][number];
type Sentiment = "Positive" | "Negative" | "Neutral" | "Mixed";

interface ArticleMeta { index: number; headline: string; url: string; source: string; dateHint: string; snippet: string }
interface StockPayload {
  provider: "muse" | "gemini"; company: string; ticker: string; sector: string;
  overallSentiment: Sentiment; score: number; executiveSummary: string; interpretation: string;
  positiveCatalysts: string[]; negativeCatalysts: string[]; upcomingEvents: string[];
  opportunities: string[]; risks: string[]; takeaways: string[];
  counts: { Positive: number; Negative: number; Neutral: number; Mixed: number; total: number; positivePct: number; negativePct: number };
  articles: Array<{
    index: number; summary: string; whyItMatters: string; impact: string;
    sentiment: Sentiment; intensity: string; horizon: string;
    opportunities: string[]; risks: string[]; meta: ArticleMeta;
  }>;
  quote: { price: number | null; currency: string | null; changePercent: number | null; week52High: number | null; week52Low: number | null; marketStatus: string | null; asOf: string | null } | null;
  retrievedAt: string;
}
interface PortfolioStockOut {
  ticker: string; company: string; sentiment: Sentiment; score: number;
  latestImportantNews: string; keyRisk: string;
  positiveDevelopments: string[]; negativeDevelopments: string[]; risks: string[]; upcomingEvents: string[];
  quantity: number | null; avgPrice: number | null; invested: number | null;
  articles: ArticleMeta[];
}
interface PortfolioPayload {
  provider: "muse" | "gemini"; retrievedAt: string; executiveSummary: string;
  sectorDevelopments: string[];
  counts: { Positive: number; Negative: number; Neutral: number; Mixed: number; total: number; positivePct: number; negativePct: number };
  totalAnalyzed: number; averageScore: number;
  strongestPositive: Array<{ ticker: string; company: string; score: number }>;
  strongestNegative: Array<{ ticker: string; company: string; score: number }>;
  totalInvested: number | null;
  stocks: PortfolioStockOut[];
  failed: Array<{ ticker: string; name: string; error: string }>;
}
interface HoldingRow {
  name: string; ticker: string; company: string; sector: string;
  confidence: "high" | "medium" | "low";
  quantity: number | null; avgPrice: number | null; invested: number | null;
  duplicate: boolean; include: boolean;
}

const SENT_COLOR: Record<Sentiment, string> = {
  Positive: "var(--pos)", Negative: "var(--neg)", Neutral: "var(--neu)", Mixed: "var(--mix)",
};

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}
function inr(n: number): string {
  return "₹" + Math.round(n).toLocaleString("en-IN");
}
function parsePayload<T>(report: Report | null | undefined): T | null {
  if (!report?.payload) return null;
  try { return JSON.parse(report.payload) as T; } catch { return null; }
}

function ProviderBadge({ provider }: { provider: "muse" | "gemini" }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold"
      style={{
        color: provider === "muse" ? "var(--accent)" : "var(--gemini)",
        borderColor: provider === "muse" ? "var(--accent)" : "var(--gemini)",
      }}
    >
      <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: provider === "muse" ? "var(--accent)" : "var(--gemini)" }} />
      {provider === "muse" ? "MUSE" : "GEMINI"}
    </span>
  );
}

function SentimentPill({ sentiment }: { sentiment: Sentiment }) {
  const arrow = sentiment === "Positive" ? "▲" : sentiment === "Negative" ? "▼" : sentiment === "Mixed" ? "◆" : "●";
  return (
    <span className="font-mono text-xs font-semibold" style={{ color: SENT_COLOR[sentiment] }}>
      {arrow} {sentiment.toUpperCase()}
    </span>
  );
}

function ScoreGauge({ score, sentiment }: { score: number; sentiment: Sentiment }) {
  const pct = Math.max(0, Math.min(100, score));
  return (
    <div className="flex items-center gap-4">
      <div className="relative h-24 w-24 shrink-0">
        <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
          <circle cx="50" cy="50" r="42" fill="none" stroke="var(--border)" strokeWidth="9" />
          <circle
            cx="50" cy="50" r="42" fill="none" strokeWidth="9" strokeLinecap="round"
            stroke={SENT_COLOR[sentiment]}
            strokeDasharray={`${(pct / 100) * 264} 264`}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-mono text-3xl font-bold leading-none" style={{ color: SENT_COLOR[sentiment] }}>{pct}</span>
          <span className="font-mono text-[10px] text-[var(--dim)]">/ 100</span>
        </div>
      </div>
      <div>
        <div className="font-mono text-xs text-[var(--dim)]">NEWS SENTIMENT SCORE</div>
        <div className="text-2xl font-bold" style={{ color: SENT_COLOR[sentiment] }}>{sentiment}</div>
        <div className="mt-1 max-w-[220px] text-xs text-[var(--dim)]">
          Sentiment of the retrieved news flow — not a price prediction or investment advice.
        </div>
      </div>
    </div>
  );
}

function CountsBar({ counts }: { counts: StockPayload["counts"] }) {
  const total = Math.max(1, counts.total);
  const seg = (n: number, color: string) =>
    n > 0 ? <div key={color} style={{ width: `${(n / total) * 100}%`, background: color }} className="h-full" /> : null;
  return (
    <div>
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface2)]">
        {seg(counts.Positive, "var(--pos)")}
        {seg(counts.Mixed, "var(--mix)")}
        {seg(counts.Neutral, "var(--neu)")}
        {seg(counts.Negative, "var(--neg)")}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs">
        <span style={{ color: "var(--pos)" }}>▲ {counts.Positive} positive ({counts.positivePct}%)</span>
        <span style={{ color: "var(--neg)" }}>▼ {counts.Negative} negative ({counts.negativePct}%)</span>
        <span style={{ color: "var(--neu)" }}>● {counts.Neutral} neutral</span>
        <span style={{ color: "var(--mix)" }}>◆ {counts.Mixed} mixed</span>
      </div>
    </div>
  );
}

function BulletList({ title, items, color }: { title: string; items: string[]; color?: string }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h4 className="font-mono text-xs font-semibold tracking-wide" style={{ color: color ?? "var(--dim)" }}>{title}</h4>
      <ul className="mt-1.5 space-y-1.5 text-sm leading-snug">
        {items.map((item, i) => (
          <li key={i} className="flex gap-2">
            <span style={{ color: color ?? "var(--dim)" }}>▸</span>
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <h3 className="border-b border-[var(--border)] pb-1.5 font-mono text-xs font-bold tracking-widest text-[var(--dim)]">{title}</h3>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function downloadCsv(filename: string, rows: string[][]) {
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

/* ---------------- stock report ---------------- */

function StockReportView({ report, payload, compare }: { report: Report; payload: StockPayload; compare: Report | null }) {
  const comparePayload = parsePayload<StockPayload>(compare);
  const q = payload.quote;
  return (
    <article className="mt-5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-2xl font-bold">{payload.ticker}</span>
            <ProviderBadge provider={payload.provider} />
          </div>
          <div className="mt-0.5 text-sm text-[var(--dim)]">
            {payload.company}{payload.sector ? ` · ${payload.sector}` : ""}
          </div>
          <div className="mt-1 font-mono text-xs text-[var(--dim)]">
            News retrieved {fmtDate(payload.retrievedAt)} · {payload.counts.total} articles analyzed
          </div>
        </div>
        {q?.price != null && (
          <div className="text-right">
            <div className="font-mono text-2xl font-bold">{inr(q.price)}</div>
            <div className="font-mono text-xs" style={{ color: (q.changePercent ?? 0) >= 0 ? "var(--pos)" : "var(--neg)" }}>
              {q.changePercent != null ? `${q.changePercent >= 0 ? "▲" : "▼"} ${Math.abs(q.changePercent).toFixed(2)}%` : ""}
              {q.marketStatus ? ` · ${q.marketStatus}` : ""}
            </div>
            {q.week52Low != null && q.week52High != null && (
              <div className="font-mono text-xs text-[var(--dim)]">52w {inr(q.week52Low)} – {inr(q.week52High)}</div>
            )}
          </div>
        )}
      </div>

      <div className="mt-5 grid gap-5 sm:grid-cols-2">
        <ScoreGauge score={payload.score} sentiment={payload.overallSentiment} />
        <div className="self-center">
          <CountsBar counts={payload.counts} />
          {comparePayload && compare && (
            <div className="mt-3 rounded-[var(--radius)] bg-[var(--surface2)] p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs text-[var(--dim)]">OTHER PROVIDER, SAME STOCK</span>
                <ProviderBadge provider={compare.provider} />
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-xl font-bold" style={{ color: SENT_COLOR[comparePayload.overallSentiment] }}>
                  {comparePayload.score}/100
                </span>
                <SentimentPill sentiment={comparePayload.overallSentiment} />
                <span className="text-xs text-[var(--dim)]">{fmtDate(compare.createdAt)}</span>
              </div>
            </div>
          )}
        </div>
      </div>

      <Section title="EXECUTIVE SUMMARY">
        <p className="text-[15px] leading-relaxed">{payload.executiveSummary}</p>
        <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">{payload.interpretation}</p>
      </Section>

      <div className="mt-6 grid gap-6 sm:grid-cols-2">
        <BulletList title="▲ MAJOR POSITIVE CATALYSTS" items={payload.positiveCatalysts} color="var(--pos)" />
        <BulletList title="▼ MAJOR NEGATIVE CATALYSTS" items={payload.negativeCatalysts} color="var(--neg)" />
        <BulletList title="OPPORTUNITIES" items={payload.opportunities} color="var(--pos)" />
        <BulletList title="RISKS" items={payload.risks} color="var(--neg)" />
        <BulletList title="IMPORTANT UPCOMING EVENTS" items={payload.upcomingEvents} color="var(--mix)" />
        <BulletList title="KEY TAKEAWAYS" items={payload.takeaways} />
      </div>

      <Section title={`LATEST NEWS — ARTICLE BY ARTICLE (${payload.articles.length})`}>
        <div className="space-y-3">
          {payload.articles.map((a) => (
            <div key={a.index} className="rounded-[var(--radius)] border border-[var(--border)] p-3.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-[var(--dim)]">
                <SentimentPill sentiment={a.sentiment} />
                <span>{a.intensity} intensity</span>
                <span>{a.horizon}</span>
                <span className="ml-auto">{a.meta.source} · {a.meta.dateHint}</span>
              </div>
              <a href={a.meta.url} target="_blank" rel="noreferrer" className="mt-1.5 block font-semibold leading-snug underline-offset-2 hover:underline">
                {a.meta.headline}
              </a>
              <p className="mt-2 text-sm leading-relaxed">{a.summary}</p>
              <p className="mt-2 text-sm leading-relaxed"><span className="font-mono text-xs text-[var(--dim)]">WHY IT MATTERS </span>{a.whyItMatters}</p>
              <p className="mt-1.5 text-sm leading-relaxed"><span className="font-mono text-xs text-[var(--dim)]">IMPACT </span>{a.impact}</p>
              {(a.opportunities.length > 0 || a.risks.length > 0) && (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <BulletList title="OPPORTUNITIES" items={a.opportunities} color="var(--pos)" />
                  <BulletList title="RISKS" items={a.risks} color="var(--neg)" />
                </div>
              )}
              <a href={a.meta.url} target="_blank" rel="noreferrer" className="mt-2.5 inline-block font-mono text-xs text-[var(--accent)] underline-offset-2 hover:underline">
                Read at {a.meta.source} ↗
              </a>
            </div>
          ))}
        </div>
      </Section>

      <div className="mt-5 flex flex-wrap gap-2">
        <button
          type="button"
          className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-xs font-semibold"
          onClick={() => downloadCsv(`${payload.ticker}-${payload.provider}-news.csv`, [
            ["Headline", "Source", "Date hint", "URL", "Sentiment", "Intensity", "Horizon", "Summary"],
            ...payload.articles.map((a) => [a.meta.headline, a.meta.source, a.meta.dateHint, a.meta.url, a.sentiment, a.intensity, a.horizon, a.summary]),
          ])}
        >
          EXPORT NEWS CSV
        </button>
        <span className="self-center font-mono text-xs text-[var(--dim)]">Report #{report.id} · generated by {payload.provider === "muse" ? "Muse" : "Google Gemini"}</span>
      </div>
    </article>
  );
}

/* ---------------- portfolio report ---------------- */

function PortfolioReportView({ report, payload }: { report: Report; payload: PortfolioPayload }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [sortByScore, setSortByScore] = useState(true);
  const stocks = useMemo(
    () => [...payload.stocks].sort((a, b) => (sortByScore ? b.score - a.score : a.ticker.localeCompare(b.ticker))),
    [payload.stocks, sortByScore],
  );
  return (
    <article className="mt-5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-2xl font-bold">PORTFOLIO</span>
            <ProviderBadge provider={payload.provider} />
          </div>
          <div className="mt-1 font-mono text-xs text-[var(--dim)]">
            {payload.totalAnalyzed} stocks analyzed · news retrieved {fmtDate(payload.retrievedAt)}
            {payload.totalInvested != null ? ` · invested ${inr(payload.totalInvested)}` : ""}
          </div>
        </div>
        <div className="text-right">
          <div className="font-mono text-2xl font-bold">{payload.averageScore}<span className="text-sm text-[var(--dim)]">/100</span></div>
          <div className="font-mono text-xs text-[var(--dim)]">AVG NEWS SENTIMENT</div>
        </div>
      </div>

      <div className="mt-4"><CountsBar counts={payload.counts} /></div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-[var(--radius)] bg-[var(--surface2)] p-3">
          <div className="font-mono text-xs font-semibold" style={{ color: "var(--pos)" }}>▲ STRONGEST POSITIVE</div>
          {payload.strongestPositive.map((s) => (
            <div key={s.ticker} className="mt-1 flex justify-between text-sm">
              <span><span className="font-mono font-semibold">{s.ticker}</span> <span className="text-[var(--dim)]">{s.company}</span></span>
              <span className="font-mono font-bold" style={{ color: "var(--pos)" }}>{s.score}</span>
            </div>
          ))}
        </div>
        <div className="rounded-[var(--radius)] bg-[var(--surface2)] p-3">
          <div className="font-mono text-xs font-semibold" style={{ color: "var(--neg)" }}>▼ STRONGEST NEGATIVE</div>
          {payload.strongestNegative.map((s) => (
            <div key={s.ticker} className="mt-1 flex justify-between text-sm">
              <span><span className="font-mono font-semibold">{s.ticker}</span> <span className="text-[var(--dim)]">{s.company}</span></span>
              <span className="font-mono font-bold" style={{ color: "var(--neg)" }}>{s.score}</span>
            </div>
          ))}
        </div>
      </div>

      {payload.executiveSummary && (
        <Section title="PORTFOLIO EXECUTIVE SUMMARY">
          <p className="text-[15px] leading-relaxed">{payload.executiveSummary}</p>
          <div className="mt-3"><BulletList title="SECTOR-WIDE DEVELOPMENTS" items={payload.sectorDevelopments} color="var(--mix)" /></div>
        </Section>
      )}

      {payload.failed.length > 0 && (
        <div className="mt-4 rounded-[var(--radius)] border p-3 text-sm" style={{ borderColor: "var(--mix)" }}>
          <span className="font-mono text-xs font-semibold" style={{ color: "var(--mix)" }}>NOT ANALYZED </span>
          {payload.failed.map((f) => `${f.ticker || f.name} (${f.error})`).join("; ")}
        </div>
      )}

      <Section title="HOLDINGS BY NEWS SENTIMENT">
        <div className="mb-2 flex gap-2">
          <button type="button" aria-pressed={sortByScore} onClick={() => setSortByScore(true)}
            className={`rounded-full border px-3 py-1 font-mono text-xs font-semibold ${sortByScore ? "border-[var(--accent)] text-[var(--accent)]" : "border-[var(--border)] text-[var(--dim)]"}`}>
            BY SCORE
          </button>
          <button type="button" aria-pressed={!sortByScore} onClick={() => setSortByScore(false)}
            className={`rounded-full border px-3 py-1 font-mono text-xs font-semibold ${!sortByScore ? "border-[var(--accent)] text-[var(--accent)]" : "border-[var(--border)] text-[var(--dim)]"}`}>
            A–Z
          </button>
        </div>
        <div className="space-y-2">
          {stocks.map((s) => (
            <div key={s.ticker} className="rounded-[var(--radius)] border border-[var(--border)]">
              <button
                type="button"
                aria-expanded={expanded === s.ticker}
                aria-label={`${s.ticker} ${s.company} details`}
                className="flex w-full items-center gap-3 p-3 text-left"
                onClick={() => setExpanded(expanded === s.ticker ? null : s.ticker)}
              >
                <span className="font-mono text-xl font-bold" style={{ color: SENT_COLOR[s.sentiment] }}>{s.score}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">
                    <span className="font-mono font-bold">{s.ticker}</span>{" "}
                    <span className="text-[var(--dim)]">{s.company}</span>
                    {s.invested != null && <span className="font-mono text-xs text-[var(--dim)]"> · {inr(s.invested)}</span>}
                  </span>
                  <span className="block truncate text-sm text-[var(--dim)]">{s.latestImportantNews}</span>
                </span>
                <SentimentPill sentiment={s.sentiment} />
              </button>
              {expanded === s.ticker && (
                <div className="border-t border-[var(--border)] p-3.5">
                  <p className="text-sm"><span className="font-mono text-xs" style={{ color: "var(--neg)" }}>KEY RISK </span>{s.keyRisk}</p>
                  <div className="mt-3 grid gap-4 sm:grid-cols-2">
                    <BulletList title="▲ POSITIVE DEVELOPMENTS" items={s.positiveDevelopments} color="var(--pos)" />
                    <BulletList title="▼ NEGATIVE DEVELOPMENTS" items={s.negativeDevelopments} color="var(--neg)" />
                    <BulletList title="RISKS" items={s.risks} color="var(--neg)" />
                    <BulletList title="UPCOMING EVENTS" items={s.upcomingEvents} color="var(--mix)" />
                  </div>
                  {s.articles.length > 0 && (
                    <div className="mt-3">
                      <h4 className="font-mono text-xs font-semibold text-[var(--dim)]">SOURCES</h4>
                      <ul className="mt-1.5 space-y-1 text-sm">
                        {s.articles.map((a) => (
                          <li key={a.index}>
                            <a href={a.url} target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">{a.headline}</a>
                            <span className="font-mono text-xs text-[var(--dim)]"> — {a.source} · {a.dateHint}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </Section>

      <div className="mt-5 flex flex-wrap gap-2">
        <button
          type="button"
          className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-xs font-semibold"
          onClick={() => downloadCsv(`portfolio-${payload.provider}-analysis.csv`, [
            ["Stock", "Ticker", "Sentiment", "Score", "Latest important news", "Key risk", "Quantity", "Avg price", "Invested"],
            ...payload.stocks.map((s) => [s.company, s.ticker, s.sentiment, String(s.score), s.latestImportantNews, s.keyRisk,
              s.quantity != null ? String(s.quantity) : "", s.avgPrice != null ? String(s.avgPrice) : "", s.invested != null ? String(Math.round(s.invested)) : ""]),
          ])}
        >
          EXPORT PORTFOLIO CSV
        </button>
        <span className="self-center font-mono text-xs text-[var(--dim)]">Report #{report.id} · generated by {payload.provider === "muse" ? "Muse" : "Google Gemini"}</span>
      </div>
    </article>
  );
}

/* ---------------- CSV parsing ---------------- */

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

function num(v: string | undefined): number | null {
  if (!v) return null;
  const n = Number(v.replace(/[₹,\s]/g, ""));
  return Number.isFinite(n) && n !== 0 ? n : null;
}

function holdingsFromCsv(text: string): Array<{ name: string; ticker: string; quantity: number | null; avgPrice: number | null; invested: number | null }> {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];
  const headerIdx = rows.findIndex((r) => r.some((c) => /stock|symbol|ticker|company|instrument|scrip|name/i.test(c)));
  const header = headerIdx >= 0 ? (rows[headerIdx] as string[]).map((c) => c.toLowerCase()) : [];
  const col = (patterns: RegExp[]) => header.findIndex((h) => patterns.some((p) => p.test(h)));
  const nameCol = Math.max(0, col([/stock|company|instrument|scrip|name/]));
  const tickerCol = col([/symbol|ticker|nse|bse/]);
  const qtyCol = col([/qty|quantity|shares|units/]);
  const avgCol = col([/avg|average|buy price|purchase/]);
  const invCol = col([/invest/]);
  const dataRows = headerIdx >= 0 ? rows.slice(headerIdx + 1) : rows;
  return dataRows
    .map((r) => ({
      name: (r[nameCol] ?? "").trim(),
      ticker: tickerCol >= 0 && tickerCol !== nameCol ? (r[tickerCol] ?? "").trim().toUpperCase() : "",
      quantity: qtyCol >= 0 ? num(r[qtyCol]) : null,
      avgPrice: avgCol >= 0 ? num(r[avgCol]) : null,
      invested: invCol >= 0 ? num(r[invCol]) : null,
    }))
    .filter((h) => h.name.length >= 2 && !/^(total|grand total|subtotal)$/i.test(h.name));
}

/* ---------------- provider buttons ---------------- */

function ProviderButtons({
  onClaude, onGemini, claudeBusy, geminiBusy, disabled, portfolio,
}: {
  onClaude: () => void; onGemini: () => void;
  claudeBusy: boolean; geminiBusy: boolean; disabled?: boolean; portfolio?: boolean;
}) {
  const label = portfolio ? "GET PORTFOLIO ANALYSIS USING" : "GET USING";
  return (
    <div className="grid gap-2.5 sm:grid-cols-2">
      <button
        type="button" disabled={disabled || claudeBusy || geminiBusy} onClick={onClaude}
        className="rounded-[var(--radius)] px-4 py-3.5 font-mono text-sm font-bold tracking-wide disabled:opacity-40"
        style={{ background: "var(--accent)", color: "var(--on-accent)" }}
      >
        {claudeBusy ? "● MUSE ANALYZING…" : `${label} MUSE API`}
      </button>
      <button
        type="button" disabled={disabled || claudeBusy || geminiBusy} onClick={onGemini}
        className="rounded-[var(--radius)] border-2 px-4 py-3.5 font-mono text-sm font-bold tracking-wide disabled:opacity-40"
        style={{ borderColor: "var(--gemini)", color: "var(--gemini)", background: "transparent" }}
      >
        {geminiBusy ? "● GEMINI ANALYZING…" : `${label} GEMINI API`}
      </button>
    </div>
  );
}

function RunningNote({ provider, detail }: { provider: "muse" | "gemini"; detail: string }) {
  return (
    <div className="mt-4 flex items-start gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
      <span className="live-dot mt-1.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full"
        style={{ background: provider === "muse" ? "var(--accent)" : "var(--gemini)" }} />
      <div className="text-sm">
        <span className="font-semibold">{provider === "muse" ? "Muse" : "Gemini"} is working.</span>{" "}
        <span className="text-[var(--dim)]">{detail}</span>
      </div>
    </div>
  );
}

function ErrorNote({ title, message }: { title: string; message: string }) {
  return (
    <div className="mt-4 rounded-[var(--radius)] border p-4 text-sm" style={{ borderColor: "var(--neg)" }} role="alert">
      <span className="font-mono text-xs font-bold" style={{ color: "var(--neg)" }}>{title} </span>
      {message}
    </div>
  );
}

const QUICK = ["RELIANCE", "TCS", "HDFCBANK", "INFY", "ITC", "SBIN", "TATAMOTORS", "ADANIENT"];
type Tab = "dashboard" | "stock" | "portfolio" | "watchlist" | "history" | "settings";

export function App() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("stock");
  const [query, setQuery] = useState("");
  const [queryError, setQueryError] = useState("");
  const [stockReportId, setStockReportId] = useState<number | null>(null);
  const [portfolioReportId, setPortfolioReportId] = useState<number | null>(null);
  const [holdings, setHoldings] = useState<HoldingRow[]>([]);
  const [fileNote, setFileNote] = useState("");
  const [extractionId, setExtractionId] = useState<number | null>(null);
  const [claudeProgress, setClaudeProgress] = useState<{ done: number; total: number; current: string } | null>(null);
  const [manualName, setManualName] = useState("");
  const [watchInput, setWatchInput] = useState("");
  const [manualError, setManualError] = useState("");
  const [watchError, setWatchError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const dashboard = useQuery({ queryKey: ["dashboard"], queryFn: () => api.getDashboard({}) });
  const reports = dashboard.data?.reports ?? [];

  const stockReport = useQuery({
    queryKey: ["report", stockReportId],
    queryFn: () => api.getReport({ id: stockReportId as number }),
    enabled: stockReportId != null,
    refetchInterval: (q) => (q.state.data?.report?.status === "running" ? 4000 : false),
  });
  const portfolioReport = useQuery({
    queryKey: ["report", portfolioReportId],
    queryFn: () => api.getReport({ id: portfolioReportId as number }),
    enabled: portfolioReportId != null,
    refetchInterval: (q) => (q.state.data?.report?.status === "running" ? 5000 : false),
  });
  const extraction = useQuery({
    queryKey: ["extraction", extractionId],
    queryFn: () => api.getExtraction({ id: extractionId as number }),
    enabled: extractionId != null,
    refetchInterval: (q) => (q.state.data?.extraction?.status === "running" ? 4000 : false),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const resolveRows = useMutation({
    mutationFn: (rows: Array<{ name: string; ticker: string; quantity: number | null; avgPrice: number | null; invested: number | null }>) =>
      api.resolveHoldings({ rows }),
    onSuccess: (data) => {
      setHoldings(data.holdings.map((h) => ({ ...h, include: h.ticker !== "" && !h.duplicate })));
      setFileNote(`${data.holdings.filter((h) => h.ticker).length} of ${data.holdings.length} holdings identified. Review below — fix any flagged ticker before analyzing.`);
    },
    onError: (e) => setFileNote(`Could not resolve holdings: ${e instanceof Error ? e.message : String(e)}`),
  });

  // When an Excel extraction finishes, feed its rows into resolution once.
  const extractionStatus = extraction.data?.extraction?.status;
  const extractionRows = extraction.data?.extraction?.rows;
  const handledExtraction = useRef<number | null>(null);
  if (extractionId != null && extractionStatus === "done" && extractionRows && handledExtraction.current !== extractionId) {
    handledExtraction.current = extractionId;
    try {
      const rows = JSON.parse(extractionRows) as Array<{ name: string; ticker?: string; quantity?: number | null; avgPrice?: number | null; invested?: number | null }>;
      setTimeout(() => resolveRows.mutate(rows.map((r) => ({
        name: r.name, ticker: r.ticker ?? "", quantity: r.quantity ?? null, avgPrice: r.avgPrice ?? null, invested: r.invested ?? null,
      }))), 0);
    } catch { /* surfaced via fileNote below */ }
  }

  const claudeStock = useMutation({
    mutationFn: (q: string) => api.analyzeStockClaude({ query: q }),
    onSuccess: (d) => { setStockReportId(d.report.id); invalidate(); },
    onError: () => {},
  });
  const geminiStock = useMutation({
    mutationFn: (q: string) => api.startStockGemini({ query: q }),
    onSuccess: (d) => { setStockReportId(d.report.id); invalidate(); },
    onError: () => {},
  });

  const runStock = (provider: "muse" | "gemini") => {
    if (!query.trim()) { setQueryError("Enter a company name or NSE/BSE ticker first — e.g. RELIANCE, TCS, HDFC Bank."); return; }
    setQueryError("");
    setStockReportId(null);
    if (provider === "muse") claudeStock.mutate(query.trim());
    else geminiStock.mutate(query.trim());
  };

  const includedHoldings = holdings.filter((h) => h.include && h.ticker.trim() !== "");
  const [portfolioError, setPortfolioError] = useState("");

  const runPortfolioClaude = async () => {
    if (includedHoldings.length === 0) { setPortfolioError("No holdings selected. Upload a portfolio and tick at least one identified stock."); return; }
    setPortfolioError("");
    setPortfolioReportId(null);
    const results: Array<{ result: PortfolioStockOut; articles: ArticleMeta[] }> = [];
    setClaudeProgress({ done: 0, total: includedHoldings.length, current: "" });
    try {
      for (const h of includedHoldings) {
        setClaudeProgress({ done: results.length, total: includedHoldings.length, current: h.ticker });
        const r = await api.analyzePortfolioStockClaude({ name: h.company || h.name, ticker: h.ticker.trim().toUpperCase() });
        results.push({
          result: { ...r.result, quantity: h.quantity, avgPrice: h.avgPrice, invested: h.invested, articles: r.articles },
          articles: r.articles,
        });
      }
      setClaudeProgress({ done: results.length, total: includedHoldings.length, current: "consolidating" });
      const saved = await api.savePortfolioClaude({
        holdings: includedHoldings.map((h) => ({ name: h.company || h.name, ticker: h.ticker.trim().toUpperCase(), quantity: h.quantity, avgPrice: h.avgPrice, invested: h.invested })),
        results: results.map((r) => ({ result: r.result, articles: r.articles })),
      });
      setPortfolioReportId(saved.report.id);
      invalidate();
    } catch (e) {
      setPortfolioError(`Muse portfolio analysis failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setClaudeProgress(null);
    }
  };

  const geminiPortfolio = useMutation({
    mutationFn: () => api.startPortfolioGemini({
      holdings: includedHoldings.map((h) => ({ name: h.company || h.name, ticker: h.ticker.trim().toUpperCase(), quantity: h.quantity, avgPrice: h.avgPrice, invested: h.invested })),
    }),
    onSuccess: (d) => { setPortfolioReportId(d.report.id); invalidate(); },
    onError: (e) => setPortfolioError(`Gemini portfolio analysis could not start: ${e instanceof Error ? e.message : String(e)}`),
  });

  const runPortfolioGemini = () => {
    if (includedHoldings.length === 0) { setPortfolioError("No holdings selected. Upload a portfolio and tick at least one identified stock."); return; }
    if (includedHoldings.length > 60) { setPortfolioError("Gemini portfolio runs cover up to 60 holdings at a time. Untick some holdings or split the file."); return; }
    setPortfolioError("");
    setPortfolioReportId(null);
    geminiPortfolio.mutate();
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setHoldings([]);
    setPortfolioReportId(null);
    if (/\.csv$/i.test(file.name)) {
      const text = await file.text();
      const rows = holdingsFromCsv(text);
      if (rows.length === 0) { setFileNote("No holdings found in that CSV. It needs a column with stock names or tickers."); return; }
      setFileNote(`Read ${rows.length} rows from ${file.name}. Identifying tickers…`);
      resolveRows.mutate(rows);
    } else if (/\.(xlsx|xls)$/i.test(file.name)) {
      setFileNote(`Uploading ${file.name} — extracting holdings from the spreadsheet…`);
      try {
        const { dataBase64 } = await fileToBase64(file);
        const r = await api.uploadPortfolioFile({ fileName: file.name, dataBase64 });
        handledExtraction.current = null;
        setExtractionId(r.extractionId);
      } catch (err) {
        setFileNote(`Upload failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else {
      setFileNote("Please upload an .xlsx, .xls or .csv portfolio file.");
    }
  };

  const addWatch = useMutation({
    mutationFn: (ticker: string) => api.addWatchlist({ ticker, company: "" }),
    onSuccess: () => { setWatchInput(""); invalidate(); },
    onError: () => {},
  });
  const removeWatch = useMutation({
    mutationFn: (id: number) => api.removeWatchlist({ id }),
    onSuccess: invalidate, onError: () => {},
  });
  const deleteReport = useMutation({
    mutationFn: (id: number) => api.deleteReport({ id }),
    onSuccess: invalidate, onError: () => {},
  });

  const openReport = (r: Report) => {
    if (r.kind === "stock") { setStockReportId(r.id); setTab("stock"); }
    else { setPortfolioReportId(r.id); setTab("portfolio"); }
  };

  const currentStock = stockReport.data?.report ?? null;
  const currentPortfolio = portfolioReport.data?.report ?? null;
  const compareReport = currentStock
    ? reports.find((r) => r.kind === "stock" && r.status === "done" && r.ticker === currentStock.ticker && r.provider !== currentStock.provider) ?? null
    : null;
  const geminiPortfolioProgress = (() => {
    if (currentPortfolio?.status !== "running" || !currentPortfolio.payload) return null;
    try {
      const p = JSON.parse(currentPortfolio.payload) as { stocks?: Array<{ result: unknown; error: string | null }> };
      if (!p.stocks) return null;
      const done = p.stocks.filter((s) => s.result || s.error).length;
      return { done, total: p.stocks.length };
    } catch { return null; }
  })();

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: "dashboard", label: "Dashboard" },
    { id: "stock", label: "Stock Analyzer" },
    { id: "portfolio", label: "Portfolio" },
    { id: "watchlist", label: "Watchlist" },
    { id: "history", label: "History" },
    { id: "settings", label: "Providers" },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto w-full max-w-4xl px-4 pb-16">
        <header className="pt-5">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="font-mono text-sm font-bold tracking-widest" style={{ color: "var(--accent)" }}>▚ BEST ANALYZER</span>
            <span className="font-mono text-xs text-[var(--dim)]">INDIAN EQUITY NEWS INTELLIGENCE · NSE / BSE</span>
          </div>
          <nav aria-label="Sections" className="mt-4 flex flex-wrap gap-1.5 pb-1">
            {tabs.map((t) => (
              <button
                key={t.id} type="button" aria-pressed={tab === t.id} onClick={() => setTab(t.id)}
                className={`shrink-0 rounded-full border px-3.5 py-1.5 font-mono text-xs font-semibold ${
                  tab === t.id ? "border-[var(--accent)] text-[var(--accent)]" : "border-[var(--border)] text-[var(--dim)]"
                }`}
              >
                {t.label.toUpperCase()}
              </button>
            ))}
          </nav>
        </header>

        {tab === "dashboard" && (
          <section className="mt-6">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                <div className="font-mono text-3xl font-bold">{reports.filter((r) => r.status === "done").length}</div>
                <div className="font-mono text-xs text-[var(--dim)]">REPORTS GENERATED</div>
              </div>
              <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                <div className="font-mono text-3xl font-bold">{dashboard.data?.watchlist.length ?? 0}</div>
                <div className="font-mono text-xs text-[var(--dim)]">WATCHLIST STOCKS</div>
              </div>
              <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                <div className="font-mono text-lg font-bold" style={{ color: "var(--gemini)" }}>
                  {dashboard.data?.lastGemini ? dashboard.data.lastGemini.status.toUpperCase() : "NOT RUN YET"}
                </div>
                <div className="font-mono text-xs text-[var(--dim)]">
                  LAST GEMINI JOB{dashboard.data?.lastGemini ? ` · ${fmtDate(dashboard.data.lastGemini.at)}` : ""}
                </div>
              </div>
            </div>
            <Section title="RECENT REPORTS">
              {reports.length === 0 ? (
                <p className="text-sm text-[var(--dim)]">No reports yet. Run your first stock or portfolio analysis — every report is saved here with its provider and sources.</p>
              ) : (
                <ReportList reports={reports.slice(0, 8)} onOpen={openReport} onDelete={(id) => deleteReport.mutate(id)} />
              )}
            </Section>
          </section>
        )}

        {tab === "stock" && (
          <section className="mt-6">
            <h2 className="text-xl font-bold">Individual Stock Analyzer</h2>
            <p className="mt-1 text-sm text-[var(--dim)]">
              Enter an Indian company name or NSE/BSE ticker. Latest news is retrieved first from sources like
              Moneycontrol, Economic Times, Mint and exchange announcements — then the provider you pick analyzes only that retrieved news.
            </p>
            <div className="mt-4">
              <label htmlFor="stock-query" className="font-mono text-xs font-semibold text-[var(--dim)]">COMPANY NAME OR TICKER</label>
              <input
                id="stock-query" value={query} {...FIELDS.analyzeStockClaude.query}
                onChange={(e) => { setQuery(e.target.value); setQueryError(""); }}
                onKeyDown={(e) => { if (e.key === "Enter") runStock("muse"); }}
                placeholder="e.g. RELIANCE, TCS, HDFC Bank, Infosys…"
                className="mt-1.5 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 font-mono text-base outline-none focus:border-[var(--accent)]"
              />
              {queryError && <p className="mt-1.5 text-sm" style={{ color: "var(--neg)" }} role="alert">{queryError}</p>}
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {QUICK.map((t) => (
                  <button key={t} type="button" onClick={() => setQuery(t)}
                    className="rounded-full border border-[var(--border)] px-2.5 py-1 font-mono text-xs text-[var(--dim)]">
                    {t}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-4">
              <ProviderButtons
                onClaude={() => runStock("muse")} onGemini={() => runStock("gemini")}
                claudeBusy={claudeStock.isPending}
                geminiBusy={geminiStock.isPending || currentStock?.status === "running"}
              />
              <p className="mt-2 font-mono text-xs text-[var(--dim)]">
                Muse runs inside this space · Gemini runs on Google's API through your secure connection (takes a minute or two). Neither substitutes for the other.
              </p>
            </div>

            {claudeStock.isPending && <RunningNote provider="muse" detail="Retrieving the latest news and analyzing sentiment…" />}
            {claudeStock.isError && !claudeStock.isPending && (
              <ErrorNote title="MUSE ERROR" message={claudeStock.error instanceof Error ? claudeStock.error.message : "The Muse analysis failed. Try again."} />
            )}
            {geminiStock.isError && !geminiStock.isPending && (
              <ErrorNote title="GEMINI ERROR" message={geminiStock.error instanceof Error ? geminiStock.error.message : "The Gemini job could not be started."} />
            )}
            {currentStock?.status === "running" && (
              <RunningNote provider="gemini" detail={`Gemini is analyzing the retrieved ${currentStock.ticker} news. This page updates automatically when the report lands.`} />
            )}
            {currentStock?.status === "error" && (
              <ErrorNote title={`${currentStock.provider.toUpperCase()} ERROR`} message={currentStock.error ?? "The analysis failed."} />
            )}
            {currentStock?.status === "done" && parsePayload<StockPayload>(currentStock) && (
              <>
                <StockReportView report={currentStock} payload={parsePayload<StockPayload>(currentStock) as StockPayload} compare={compareReport} />
                <button
                  type="button"
                  className="mt-3 rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-xs font-semibold"
                  onClick={() => addWatch.mutate(currentStock.ticker)}
                >
                  + ADD {currentStock.ticker} TO WATCHLIST
                </button>
              </>
            )}
          </section>
        )}

        {tab === "portfolio" && (
          <section className="mt-6">
            <h2 className="text-xl font-bold">My Portfolio Analyzer</h2>
            <p className="mt-1 text-sm text-[var(--dim)]">
              Upload your holdings as Excel (.xlsx / .xls) or CSV — any column layout. Holdings are extracted,
              tickers identified and flagged where unsure, and you review everything before either provider
              analyzes the latest news for every selected stock.
            </p>

            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" aria-label="Upload portfolio file" onChange={onFile} />
            <button
              type="button" onClick={() => fileRef.current?.click()}
              className="mt-4 w-full rounded-[var(--radius)] border-2 border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-6 text-center"
            >
              <span className="font-mono text-sm font-bold" style={{ color: "var(--accent)" }}>⇪ UPLOAD PORTFOLIO</span>
              <span className="mt-1 block text-xs text-[var(--dim)]">.xlsx · .xls · .csv — stock names, tickers, quantity, average price if you have them</span>
            </button>

            <form
              className="mt-3 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!manualName.trim()) { setManualError("Type a company name or ticker to add it."); return; } setManualError("");
                resolveRows.mutate([
                  ...holdings.map((h) => ({ name: h.name, ticker: h.ticker, quantity: h.quantity, avgPrice: h.avgPrice, invested: h.invested })),
                  { name: manualName.trim(), ticker: "", quantity: null, avgPrice: null, invested: null },
                ]);
                setManualName("");
              }}
            >
              <input
                aria-label="Add a holding manually" value={manualName}
                onChange={(e) => setManualName(e.target.value)}
                placeholder="…or add a holding manually, e.g. Tata Steel"
                className="min-w-0 flex-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
              />
              <button type="submit" className="rounded-[var(--radius)] border border-[var(--border)] px-4 font-mono text-xs font-bold">ADD</button>
            </form>
            {manualError && <p className="mt-1.5 text-sm" style={{ color: "var(--neg)" }} role="alert">{manualError}</p>}

            {(fileNote || resolveRows.isPending || extraction.data?.extraction?.status === "running") && (
              <p className="mt-3 text-sm text-[var(--dim)]" role="status">
                {extraction.data?.extraction?.status === "running"
                  ? `Extracting holdings from ${extraction.data.extraction.fileName}…`
                  : resolveRows.isPending ? "Identifying tickers…" : fileNote}
              </p>
            )}
            {extraction.data?.extraction?.status === "error" && (
              <ErrorNote title="EXTRACTION ERROR" message={extraction.data.extraction.error ?? "That file could not be read. Try CSV export from your broker."} />
            )}

            {holdings.length > 0 && (
              <>
                <Section title={`REVIEW HOLDINGS — ${includedHoldings.length} OF ${holdings.length} SELECTED`}>
                  <div className="space-y-2">
                    {holdings.map((h, i) => (
                      <div key={i} className="flex flex-wrap items-center gap-2.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3">
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox" checked={h.include} aria-label={`Include ${h.name}`}
                            className="h-5 w-5 accent-[var(--accent)]"
                            onChange={(e) => setHoldings(holdings.map((x, j) => (j === i ? { ...x, include: e.target.checked } : x)))}
                          />
                        </label>
                        <div className="min-w-[140px] flex-1">
                          <div className="truncate text-sm font-semibold">{h.company || h.name}</div>
                          <div className="font-mono text-xs text-[var(--dim)]">
                            {h.quantity != null ? `Qty ${h.quantity}` : ""}{h.avgPrice != null ? ` · avg ${inr(h.avgPrice)}` : ""}
                            {h.invested != null ? ` · ${inr(h.invested)}` : ""}
                            {h.duplicate ? " · duplicate" : ""}
                          </div>
                        </div>
                        <input
                          aria-label={`Ticker for ${h.name}`} value={h.ticker}
                          onChange={(e) => setHoldings(holdings.map((x, j) => (j === i ? { ...x, ticker: e.target.value.toUpperCase(), include: e.target.value.trim() !== "" } : x)))}
                          placeholder="TICKER?"
                          className="w-28 rounded-[var(--radius)] border bg-[var(--bg)] px-2.5 py-1.5 font-mono text-sm font-bold outline-none"
                          style={{ borderColor: h.confidence === "low" || !h.ticker ? "var(--mix)" : "var(--border)" }}
                        />
                        <span className="font-mono text-xs" style={{ color: h.confidence === "high" ? "var(--pos)" : h.confidence === "medium" ? "var(--mix)" : "var(--neg)" }}>
                          {h.confidence === "high" ? "● identified" : h.confidence === "medium" ? "◆ check ticker" : "▼ confirm ticker"}
                        </span>
                        <button
                          type="button" aria-label={`Remove ${h.name}`}
                          className="px-2 font-mono text-sm text-[var(--dim)]"
                          onClick={() => setHoldings(holdings.filter((_, j) => j !== i))}
                        >✕</button>
                      </div>
                    ))}
                  </div>
                </Section>

                <div className="mt-5">
                  <ProviderButtons
                    portfolio
                    onClaude={() => void runPortfolioClaude()} onGemini={runPortfolioGemini}
                    claudeBusy={claudeProgress != null}
                    geminiBusy={geminiPortfolio.isPending || currentPortfolio?.status === "running"}
                    disabled={includedHoldings.length === 0}
                  />
                  <p className="mt-2 font-mono text-xs text-[var(--dim)]">
                    Every selected holding gets its own news retrieval + sentiment analysis. Gemini runs stock by stock and can take several minutes for a large portfolio.
                  </p>
                </div>
              </>
            )}

            {portfolioError && <ErrorNote title="PORTFOLIO ERROR" message={portfolioError} />}
            {claudeProgress && (
              <RunningNote provider="muse" detail={`Analyzing ${claudeProgress.current} — ${claudeProgress.done} of ${claudeProgress.total} holdings done.`} />
            )}
            {currentPortfolio?.status === "running" && (
              <RunningNote provider="gemini" detail={geminiPortfolioProgress
                ? `Gemini has finished ${geminiPortfolioProgress.done} of ${geminiPortfolioProgress.total} holdings. This page updates automatically.`
                : "Gemini is analyzing your holdings stock by stock. This page updates automatically."} />
            )}
            {currentPortfolio?.status === "error" && (
              <ErrorNote title="GEMINI ERROR" message={currentPortfolio.error ?? "The Gemini portfolio analysis failed."} />
            )}
            {currentPortfolio?.status === "done" && parsePayload<PortfolioPayload>(currentPortfolio) && (
              <PortfolioReportView report={currentPortfolio} payload={parsePayload<PortfolioPayload>(currentPortfolio) as PortfolioPayload} />
            )}
          </section>
        )}

        {tab === "watchlist" && (
          <section className="mt-6">
            <h2 className="text-xl font-bold">Watchlist</h2>
            <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!watchInput.trim()) { setWatchError("Type a ticker to watch, e.g. RELIANCE."); return; } setWatchError(""); addWatch.mutate(watchInput.trim().toUpperCase()); }}>
              <input
                aria-label="Ticker to watch" value={watchInput} {...FIELDS.addWatchlist.ticker}
                onChange={(e) => setWatchInput(e.target.value)}
                placeholder="Ticker, e.g. RELIANCE"
                className="min-w-0 flex-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 font-mono text-sm outline-none focus:border-[var(--accent)]"
              />
              <button type="submit" className="rounded-[var(--radius)] px-4 font-mono text-xs font-bold" style={{ background: "var(--accent)", color: "var(--on-accent)" }}>
                ADD
              </button>
            </form>
            {watchError && <p className="mt-1.5 text-sm" style={{ color: "var(--neg)" }} role="alert">{watchError}</p>}
            <div className="mt-4 space-y-2">
              {(dashboard.data?.watchlist ?? []).length === 0 && (
                <p className="text-sm text-[var(--dim)]">Nothing watched yet. Add tickers here, or from any stock report.</p>
              )}
              {(dashboard.data?.watchlist ?? []).map((w) => {
                const latest = reports.find((r) => r.kind === "stock" && r.status === "done" && r.ticker === w.ticker);
                const p = parsePayload<StockPayload>(latest);
                return (
                  <div key={w.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3.5">
                    <div className="min-w-[140px] flex-1">
                      <span className="font-mono font-bold">{w.ticker}</span>{" "}
                      <span className="text-sm text-[var(--dim)]">{w.company}</span>
                      {p && latest && (
                        <div className="mt-0.5 flex items-center gap-2 font-mono text-xs">
                          <span style={{ color: SENT_COLOR[p.overallSentiment] }}>{p.score}/100 {p.overallSentiment}</span>
                          <ProviderBadge provider={latest.provider} />
                          <span className="text-[var(--dim)]">{fmtDate(latest.createdAt)}</span>
                        </div>
                      )}
                    </div>
                    <button type="button" className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 font-mono text-xs font-semibold"
                      onClick={() => { setQuery(w.ticker); setTab("stock"); }}>
                      ANALYZE
                    </button>
                    <button type="button" aria-label={`Remove ${w.ticker} from watchlist`} className="px-2 font-mono text-sm text-[var(--dim)]"
                      onClick={() => removeWatch.mutate(w.id)}>✕</button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {tab === "history" && (
          <section className="mt-6">
            <h2 className="text-xl font-bold">Analysis History</h2>
            <p className="mt-1 text-sm text-[var(--dim)]">Every report keeps its provider, retrieval time and sources. Open one to compare Muse vs Gemini on the same stock.</p>
            <div className="mt-4">
              {reports.length === 0
                ? <p className="text-sm text-[var(--dim)]">No analyses yet.</p>
                : <ReportList reports={reports} onOpen={openReport} onDelete={(id) => deleteReport.mutate(id)} />}
            </div>
          </section>
        )}

        {tab === "settings" && (
          <section className="mt-6">
            <h2 className="text-xl font-bold">Providers & API Configuration</h2>
            <div className="mt-4 space-y-3">
              <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold" style={{ color: "var(--accent)" }}>MUSE API</span>
                  <span className="font-mono text-xs" style={{ color: "var(--pos)" }}>● CONNECTED</span>
                </div>
                <p className="mt-2 text-sm text-[var(--dim)]">
                  Runs on Muse's own runtime model inside this space. No key to configure, nothing to paste.
                  The <span className="font-mono">GET USING MUSE API</span> buttons execute this provider.
                </p>
              </div>
              <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold" style={{ color: "var(--gemini)" }}>GOOGLE GEMINI API</span>
                  <span className="font-mono text-xs" style={{ color: "var(--pos)" }}>● CONNECTED SECURELY</span>
                </div>
                <p className="mt-2 text-sm text-[var(--dim)]">
                  Connected through Muse's secure credential store (secure Gemini connector), model
                  <span className="font-mono"> gemini-flash-latest</span>. The key never enters this app, its
                  frontend or its logs — Gemini calls are made server-side through the connection, which is
                  why Gemini reports take a minute or two to land.
                  {dashboard.data?.lastGemini
                    ? ` Last Gemini job: ${dashboard.data.lastGemini.status}, ${fmtDate(dashboard.data.lastGemini.at)}.`
                    : " No Gemini job has run yet."}
                </p>
              </div>
              <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                <span className="font-mono font-bold">NEWS RETRIEVAL</span>
                <p className="mt-2 text-sm text-[var(--dim)]">
                  Independent of both providers: latest articles are retrieved first (Moneycontrol, Economic
                  Times, Business Standard, Mint, CNBC-TV18, Reuters, Financial Express, NSE/BSE announcements
                  and other sources as available), deduplicated, and only then handed to the provider you chose.
                  Article links and dates in every report come from the retrieval layer, never from the model.
                  If retrieval finds nothing, the analysis stops and says so instead of inventing news.
                </p>
              </div>
              <p className="font-mono text-xs text-[var(--dim)]">
                Sentiment scores describe the tone of retrieved news flow. They are not predictions of future
                stock performance and not investment advice.
              </p>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

function ReportList({ reports, onOpen, onDelete }: { reports: Report[]; onOpen: (r: Report) => void; onDelete: (id: number) => void }) {
  return (
    <div className="space-y-2">
      {reports.map((r) => {
        const stock = r.kind === "stock" && r.status === "done" ? parsePayload<StockPayload>(r) : null;
        const port = r.kind === "portfolio" && r.status === "done" ? parsePayload<PortfolioPayload>(r) : null;
        return (
          <div key={r.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3.5">
            <button type="button" onClick={() => onOpen(r)} className="min-w-[180px] flex-1 text-left" aria-label={`Open ${r.kind} report ${r.ticker || r.company}`}>
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-bold">{r.kind === "stock" ? r.ticker : "PORTFOLIO"}</span>
                <ProviderBadge provider={r.provider} />
                {r.status === "running" && <span className="live-dot font-mono text-xs" style={{ color: "var(--mix)" }}>● RUNNING</span>}
                {r.status === "error" && <span className="font-mono text-xs" style={{ color: "var(--neg)" }}>ERROR</span>}
              </span>
              <span className="mt-0.5 block truncate text-sm text-[var(--dim)]">
                {r.company} · {fmtDate(r.createdAt)}
                {stock ? ` · ${stock.score}/100 ${stock.overallSentiment}` : ""}
                {port ? ` · avg ${port.averageScore}/100 across ${port.totalAnalyzed} stocks` : ""}
              </span>
            </button>
            <button type="button" aria-label={`Delete report ${r.id}`} className="px-2 font-mono text-sm text-[var(--dim)]" onClick={() => onDelete(r.id)}>✕</button>
          </div>
        );
      })}
    </div>
  );
}
