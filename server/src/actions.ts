// BEST ANALYZER actions.
//
// Provider architecture (genuine, never substituted):
// - MUSE buttons  -> ctx.inference.complete (Muse runtime model), synchronous.
// - GEMINI buttons -> ctx.agent.spawnTask runs the connected Google Gemini
//   connector helper (secure Gemini connector) with the retrieved news in the
//   prompt; the agent saves Gemini's structured JSON back through the
//   save* actions. No API key exists anywhere in this artifact.
// News retrieval is provider-independent: ctx.tool.web_search first, then the
// selected provider analyzes only those retrieved articles. Citations
// (headline/url/source/date hint) are re-attached server-side by index so a
// provider cannot fabricate a source link.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { desc, eq } from "drizzle-orm";
import * as schema from "./schema";

/* ---------------- shared types & schemas ---------------- */

const sentimentEnum = z.enum(["Positive", "Negative", "Neutral", "Mixed"]);

const articleMetaSchema = z.object({
  index: z.number(),
  headline: z.string(),
  url: z.string(),
  source: z.string(),
  dateHint: z.string(),
  snippet: z.string(),
});
type ArticleMeta = z.infer<typeof articleMetaSchema>;

const articleAnalysisSchema = z.object({
  index: z.number(),
  summary: z.string(),
  whyItMatters: z.string(),
  impact: z.string(),
  sentiment: sentimentEnum,
  intensity: z.enum(["Low", "Medium", "High"]),
  horizon: z.enum(["Short-term", "Medium-term", "Long-term"]),
  opportunities: z.array(z.string()),
  risks: z.array(z.string()),
});

const stockAnalysisSchema = z.object({
  company: z.string(),
  ticker: z.string(),
  sector: z.string(),
  overallSentiment: sentimentEnum,
  score: z.number().min(0).max(100),
  executiveSummary: z.string(),
  interpretation: z.string(),
  positiveCatalysts: z.array(z.string()),
  negativeCatalysts: z.array(z.string()),
  upcomingEvents: z.array(z.string()),
  opportunities: z.array(z.string()),
  risks: z.array(z.string()),
  takeaways: z.array(z.string()),
  articles: z.array(articleAnalysisSchema),
});
type StockAnalysis = z.infer<typeof stockAnalysisSchema>;

const portfolioStockSchema = z.object({
  ticker: z.string(),
  company: z.string(),
  sentiment: sentimentEnum,
  score: z.number().min(0).max(100),
  latestImportantNews: z.string(),
  keyRisk: z.string(),
  positiveDevelopments: z.array(z.string()),
  negativeDevelopments: z.array(z.string()),
  risks: z.array(z.string()),
  upcomingEvents: z.array(z.string()),
});
type PortfolioStock = z.infer<typeof portfolioStockSchema>;

const holdingSchema = z.object({
  name: z.string().min(1).max(200),
  ticker: z.string().max(30).default(""),
  quantity: z.number().nullable().default(null),
  avgPrice: z.number().nullable().default(null),
  invested: z.number().nullable().default(null),
});
type Holding = z.infer<typeof holdingSchema>;

const quoteSchema = z
  .object({
    price: z.number().nullable(),
    currency: z.string().nullable(),
    changePercent: z.number().nullable(),
    week52High: z.number().nullable(),
    week52Low: z.number().nullable(),
    marketStatus: z.string().nullable(),
    asOf: z.string().nullable(),
  })
  .nullable();

const reportOut = z.object({
  id: z.number(),
  kind: z.enum(["stock", "portfolio"]),
  provider: z.enum(["muse", "gemini"]),
  ticker: z.string(),
  company: z.string(),
  status: z.enum(["running", "done", "error"]),
  error: z.string().nullable(),
  payload: z.string().nullable(),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
});

function toReportOut(row: typeof schema.reports.$inferSelect): z.infer<typeof reportOut> {
  return {
    id: row.id,
    kind: row.kind,
    provider: row.provider,
    ticker: row.ticker,
    company: row.company,
    status: row.status,
    error: row.error,
    payload: row.payload,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  };
}

/* ---------------- ticker directory (NSE) ---------------- */

const DIRECTORY: Array<[string, string, string]> = [
  // ticker, company, sector
  ["RELIANCE", "Reliance Industries", "Energy & Conglomerate"],
  ["TCS", "Tata Consultancy Services", "IT Services"],
  ["HDFCBANK", "HDFC Bank", "Banking"],
  ["INFY", "Infosys", "IT Services"],
  ["ICICIBANK", "ICICI Bank", "Banking"],
  ["ITC", "ITC", "FMCG"],
  ["SBIN", "State Bank of India", "Banking"],
  ["BHARTIARTL", "Bharti Airtel", "Telecom"],
  ["LT", "Larsen & Toubro", "Construction & Engineering"],
  ["HINDUNILVR", "Hindustan Unilever", "FMCG"],
  ["KOTAKBANK", "Kotak Mahindra Bank", "Banking"],
  ["AXISBANK", "Axis Bank", "Banking"],
  ["BAJFINANCE", "Bajaj Finance", "NBFC"],
  ["MARUTI", "Maruti Suzuki India", "Automobile"],
  ["SUNPHARMA", "Sun Pharmaceutical Industries", "Pharma"],
  ["TITAN", "Titan Company", "Consumer Durables"],
  ["ULTRACEMCO", "UltraTech Cement", "Cement"],
  ["ASIANPAINT", "Asian Paints", "Paints"],
  ["WIPRO", "Wipro", "IT Services"],
  ["HCLTECH", "HCL Technologies", "IT Services"],
  ["ADANIENT", "Adani Enterprises", "Conglomerate"],
  ["ADANIPORTS", "Adani Ports and SEZ", "Ports"],
  ["NTPC", "NTPC", "Power"],
  ["POWERGRID", "Power Grid Corporation", "Power"],
  ["ONGC", "Oil and Natural Gas Corporation", "Oil & Gas"],
  ["TATAMOTORS", "Tata Motors", "Automobile"],
  ["TATASTEEL", "Tata Steel", "Metals"],
  ["JSWSTEEL", "JSW Steel", "Metals"],
  ["M&M", "Mahindra & Mahindra", "Automobile"],
  ["BAJAJFINSV", "Bajaj Finserv", "Financial Services"],
  ["NESTLEIND", "Nestle India", "FMCG"],
  ["TECHM", "Tech Mahindra", "IT Services"],
  ["INDUSINDBK", "IndusInd Bank", "Banking"],
  ["HDFCLIFE", "HDFC Life Insurance", "Insurance"],
  ["SBILIFE", "SBI Life Insurance", "Insurance"],
  ["DRREDDY", "Dr Reddy's Laboratories", "Pharma"],
  ["CIPLA", "Cipla", "Pharma"],
  ["APOLLOHOSP", "Apollo Hospitals Enterprise", "Healthcare"],
  ["EICHERMOT", "Eicher Motors", "Automobile"],
  ["HEROMOTOCO", "Hero MotoCorp", "Automobile"],
  ["BRITANNIA", "Britannia Industries", "FMCG"],
  ["DIVISLAB", "Divi's Laboratories", "Pharma"],
  ["GRASIM", "Grasim Industries", "Cement & Textiles"],
  ["BPCL", "Bharat Petroleum Corporation", "Oil & Gas"],
  ["IOC", "Indian Oil Corporation", "Oil & Gas"],
  ["COALINDIA", "Coal India", "Mining"],
  ["TATACONSUM", "Tata Consumer Products", "FMCG"],
  ["SHRIRAMFIN", "Shriram Finance", "NBFC"],
  ["LTIM", "LTIMindtree", "IT Services"],
  ["ADANIPOWER", "Adani Power", "Power"],
  ["ADANIGREEN", "Adani Green Energy", "Renewable Power"],
  ["VEDL", "Vedanta", "Metals & Mining"],
  ["HINDALCO", "Hindalco Industries", "Metals"],
  ["JINDALSTEL", "Jindal Steel & Power", "Metals"],
  ["BANKBARODA", "Bank of Baroda", "Banking"],
  ["PNB", "Punjab National Bank", "Banking"],
  ["CANBK", "Canara Bank", "Banking"],
  ["UNIONBANK", "Union Bank of India", "Banking"],
  ["IDFCFIRSTB", "IDFC First Bank", "Banking"],
  ["FEDERALBNK", "Federal Bank", "Banking"],
  ["BANDHANBNK", "Bandhan Bank", "Banking"],
  ["AUBANK", "AU Small Finance Bank", "Banking"],
  ["CHOLAFIN", "Cholamandalam Investment and Finance", "NBFC"],
  ["MUTHOOTFIN", "Muthoot Finance", "NBFC"],
  ["BAJAJ-AUTO", "Bajaj Auto", "Automobile"],
  ["TVSMOTOR", "TVS Motor Company", "Automobile"],
  ["ASHOKLEY", "Ashok Leyland", "Automobile"],
  ["TATAPOWER", "Tata Power Company", "Power"],
  ["SIEMENS", "Siemens India", "Capital Goods"],
  ["ABB", "ABB India", "Capital Goods"],
  ["HAVELLS", "Havells India", "Consumer Durables"],
  ["VOLTAS", "Voltas", "Consumer Durables"],
  ["DABUR", "Dabur India", "FMCG"],
  ["MARICO", "Marico", "FMCG"],
  ["GODREJCP", "Godrej Consumer Products", "FMCG"],
  ["COLPAL", "Colgate-Palmolive India", "FMCG"],
  ["PIDILITIND", "Pidilite Industries", "Chemicals"],
  ["BERGEPAINT", "Berger Paints India", "Paints"],
  ["AMBUJACEM", "Ambuja Cements", "Cement"],
  ["SHREECEM", "Shree Cement", "Cement"],
  ["DLF", "DLF", "Real Estate"],
  ["GODREJPROP", "Godrej Properties", "Real Estate"],
  ["OBEROIRLTY", "Oberoi Realty", "Real Estate"],
  ["INDIGO", "InterGlobe Aviation (IndiGo)", "Aviation"],
  ["IRCTC", "Indian Railway Catering and Tourism Corporation", "Railways"],
  ["HAL", "Hindustan Aeronautics", "Defence"],
  ["BEL", "Bharat Electronics", "Defence"],
  ["MAZDOCK", "Mazagon Dock Shipbuilders", "Defence"],
  ["ZOMATO", "Zomato (Eternal)", "Internet"],
  ["ETERNAL", "Eternal (Zomato)", "Internet"],
  ["SWIGGY", "Swiggy", "Internet"],
  ["PAYTM", "One97 Communications (Paytm)", "Fintech"],
  ["NYKAA", "FSN E-Commerce Ventures (Nykaa)", "Internet"],
  ["POLICYBZR", "PB Fintech (Policybazaar)", "Fintech"],
  ["DMART", "Avenue Supermarts (DMart)", "Retail"],
  ["TRENT", "Trent", "Retail"],
  ["JIOFIN", "Jio Financial Services", "Financial Services"],
  ["IRFC", "Indian Railway Finance Corporation", "NBFC"],
  ["PFC", "Power Finance Corporation", "NBFC"],
  ["RECLTD", "REC", "NBFC"],
  ["GAIL", "GAIL India", "Oil & Gas"],
  ["HINDPETRO", "Hindustan Petroleum Corporation", "Oil & Gas"],
  ["PETRONET", "Petronet LNG", "Oil & Gas"],
  ["NMDC", "NMDC", "Mining"],
  ["SAIL", "Steel Authority of India", "Metals"],
  ["NATIONALUM", "National Aluminium Company", "Metals"],
  ["LUPIN", "Lupin", "Pharma"],
  ["TORNTPHARM", "Torrent Pharmaceuticals", "Pharma"],
  ["ALKEM", "Alkem Laboratories", "Pharma"],
  ["ZYDUSLIFE", "Zydus Lifesciences", "Pharma"],
  ["MANKIND", "Mankind Pharma", "Pharma"],
  ["MAXHEALTH", "Max Healthcare Institute", "Healthcare"],
  ["FORTIS", "Fortis Healthcare", "Healthcare"],
  ["LTIM", "LTIMindtree", "IT Services"],
  ["PERSISTENT", "Persistent Systems", "IT Services"],
  ["COFORGE", "Coforge", "IT Services"],
  ["MPHASIS", "Mphasis", "IT Services"],
  ["OFSS", "Oracle Financial Services Software", "IT Services"],
  ["TATACOMM", "Tata Communications", "Telecom"],
  ["IDEA", "Vodafone Idea", "Telecom"],
  ["TATACHEM", "Tata Chemicals", "Chemicals"],
  ["SRF", "SRF", "Chemicals"],
  ["UPL", "UPL", "Agrochemicals"],
  ["PIIND", "PI Industries", "Agrochemicals"],
  ["INDHOTEL", "Indian Hotels Company", "Hospitality"],
  ["PAGEIND", "Page Industries", "Textiles"],
  ["BOSCHLTD", "Bosch India", "Auto Ancillary"],
  ["MOTHERSON", "Samvardhana Motherson International", "Auto Ancillary"],
  ["CUMMINSIND", "Cummins India", "Capital Goods"],
  ["THERMAX", "Thermax", "Capital Goods"],
  ["BHEL", "Bharat Heavy Electricals", "Capital Goods"],
  ["LICI", "Life Insurance Corporation of India", "Insurance"],
  ["ICICIPRULI", "ICICI Prudential Life Insurance", "Insurance"],
  ["ICICIGI", "ICICI Lombard General Insurance", "Insurance"],
  ["HDFCAMC", "HDFC Asset Management Company", "Asset Management"],
  ["SBICARD", "SBI Cards and Payment Services", "Financial Services"],
  ["CDSL", "Central Depository Services (India)", "Capital Markets"],
  ["BSE", "BSE", "Capital Markets"],
  ["MCX", "Multi Commodity Exchange of India", "Capital Markets"],
  ["ANGELONE", "Angel One", "Capital Markets"],
  ["IIFL", "IIFL Finance", "NBFC"],
  ["MANAPPURAM", "Manappuram Finance", "NBFC"],
  ["LICHSGFIN", "LIC Housing Finance", "Housing Finance"],
  ["PNBHOUSING", "Punjab National Housing Finance", "Housing Finance"],
  ["ABCAPITAL", "Aditya Birla Capital", "Financial Services"],
  ["TATATECH", "Tata Technologies", "IT Services"],
  ["KPITTECH", "KPIT Technologies", "IT Services"],
  ["DIXON", "Dixon Technologies", "Consumer Durables"],
  ["AMBER", "Amber Enterprises India", "Consumer Durables"],
  ["KAYNES", "Kaynes Technology India", "Electronics"],
  ["CGPOWER", "CG Power and Industrial Solutions", "Capital Goods"],
  ["POLYCAB", "Polycab India", "Consumer Durables"],
  ["KEI", "KEI Industries", "Consumer Durables"],
  ["SUZLON", "Suzlon Energy", "Renewable Power"],
  ["NHPC", "NHPC", "Power"],
  ["SJVN", "SJVN", "Power"],
  ["JSWENERGY", "JSW Energy", "Power"],
  ["TORNTPOWER", "Torrent Power", "Power"],
  ["CESC", "CESC", "Power"],
  ["CONCOR", "Container Corporation of India", "Logistics"],
  ["RVNL", "Rail Vikas Nigam", "Railways"],
  ["IRCON", "IRCON International", "Railways"],
  ["NBCC", "NBCC India", "Construction"],
  ["HUDCO", "Housing and Urban Development Corporation", "NBFC"],
  ["IREDA", "Indian Renewable Energy Development Agency", "NBFC"],
  ["WAAREEENER", "Waaree Energies", "Renewable Power"],
  ["PREMIERENE", "Premier Energies", "Renewable Power"],
  ["OLAELEC", "Ola Electric Mobility", "Automobile"],
  ["HYUNDAI", "Hyundai Motor India", "Automobile"],
  ["BAJAJHFL", "Bajaj Housing Finance", "Housing Finance"],
  ["NTPCGREEN", "NTPC Green Energy", "Renewable Power"],
  ["VMM", "Vishal Mega Mart", "Retail"],
  ["SWIGGY", "Swiggy", "Internet"],
];

const byTicker = new Map(DIRECTORY.map(([t, c, s]) => [t, { ticker: t, company: c, sector: s }]));

function normName(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\b(ltd|limited|india|the|company|corporation|corp)\b/g, " ").replace(/\s+/g, " ").trim();
}

interface Resolved {
  ticker: string;
  company: string;
  sector: string;
  confidence: "high" | "medium" | "low";
}

function resolveLocal(query: string): Resolved | null {
  const q = query.trim();
  if (!q) return null;
  const upper = q.toUpperCase().replace(/\.(NS|BO)$/, "");
  const exact = byTicker.get(upper);
  if (exact) return { ...exact, confidence: "high" };
  const nq = normName(q);
  if (nq.length >= 3) {
    for (const entry of byTicker.values()) {
      const nc = normName(entry.company);
      if (nc === nq || nc.startsWith(nq) || nq.startsWith(nc)) {
        return { ...entry, confidence: "high" };
      }
    }
    for (const entry of byTicker.values()) {
      const nc = normName(entry.company);
      if (nc.includes(nq) || nq.includes(nc)) return { ...entry, confidence: "medium" };
    }
  }
  // Looks like a ticker symbol itself (short, no spaces): accept as-is.
  if (/^[A-Z0-9&.\-]{2,20}$/.test(upper) && !q.includes(" ")) {
    return { ticker: upper, company: q, sector: "", confidence: "medium" };
  }
  return null;
}

/* ---------------- news retrieval ---------------- */

const PREFERRED = [
  "moneycontrol.com", "economictimes.indiatimes.com", "business-standard.com",
  "livemint.com", "cnbctv18.com", "reuters.com", "financialexpress.com",
  "nseindia.com", "bseindia.com", "sebi.gov.in", "thehindubusinessline.com",
  "ndtvprofit.com", "businesstoday.in", "zeebiz.com", "outlookbusiness.com",
];

async function retrieveNews(ctx: Ctx, company: string, ticker: string, max = 10): Promise<ArticleMeta[]> {
  const queries = [
    `${company} ${ticker} latest news shares moneycontrol economictimes`,
    `${company} results announcement order deal NSE BSE latest`,
  ];
  const seenUrl = new Set<string>();
  const seenTitle = new Set<string>();
  const out: ArticleMeta[] = [];
  const results = await Promise.all(
    queries.map((q) => ctx.tool.web_search(q).catch(() => null)),
  );
  const all = results.flatMap((r) => (r ? r.content.results : []));
  all.sort((a, b) => {
    const pa = PREFERRED.some((d) => (a.source ?? "").includes(d)) ? 0 : 1;
    const pb = PREFERRED.some((d) => (b.source ?? "").includes(d)) ? 0 : 1;
    return pa - pb || a.rank - b.rank;
  });
  for (const r of all) {
    if (!r.url || r.is_index_page) continue;
    const titleKey = r.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 80);
    if (seenUrl.has(r.url) || seenTitle.has(titleKey)) continue;
    seenUrl.add(r.url);
    seenTitle.add(titleKey);
    out.push({
      index: out.length,
      headline: r.title,
      url: r.url,
      source: (r.source ?? "").replace(/^www\./, ""),
      dateHint: r.published_at ?? r.last_updated_raw ?? "date not provided by source",
      snippet: (r.snippet ?? "").replace(/\s+/g, " ").slice(0, 700),
    });
    if (out.length >= max) break;
  }
  return out;
}

async function fetchQuote(ctx: Ctx, ticker: string): Promise<z.infer<typeof quoteSchema>> {
  for (const symbol of [`${ticker}.NS`, `${ticker}.BO`]) {
    try {
      const r = await ctx.tool.finance_ticker(symbol);
      const i = r.content.instrument;
      if (i && i.price != null) {
        return {
          price: i.price,
          currency: i.currency ?? "INR",
          changePercent: i.change_percent ?? null,
          week52High: i.week_52_high ?? null,
          week52Low: i.week_52_low ?? null,
          marketStatus: i.market_status ?? null,
          asOf: i.as_of ?? null,
        };
      }
    } catch {
      /* try next exchange suffix */
    }
  }
  return null;
}

/* ---------------- prompts ---------------- */

function articlesBlock(articles: ArticleMeta[]): string {
  return articles
    .map((a) => `[${a.index}] ${a.headline}\nSource: ${a.source} | Date hint: ${a.dateHint}\nExcerpt: ${a.snippet}`)
    .join("\n\n");
}

function stockPrompt(company: string, ticker: string, articles: ArticleMeta[]): string {
  return [
    `You are a financial news sentiment analyst for Indian equities. Analyze ONLY the retrieved news articles below about ${company} (NSE/BSE ticker: ${ticker}). Do not invent news, dates, figures or events that are not in the excerpts. If an excerpt is thin, say so in the summary rather than filling gaps.`,
    `For every article (by its index) provide: a detailed but concise summary, why it matters, impact on the company, sentiment (Positive/Negative/Neutral/Mixed), intensity (Low/Medium/High), expected impact horizon (Short-term/Medium-term/Long-term), potential opportunities and potential risks.`,
    `Then provide the consolidated view: overall sentiment, a 0-100 sentiment score (0 = extremely negative news flow, 50 = neutral, 100 = extremely positive), executive summary, interpretation explaining the reasoning, major positive catalysts, major negative catalysts, important upcoming events mentioned in the articles (empty list if none are mentioned - do not invent events), opportunities, risks and key takeaways.`,
    `This is sentiment about the news flow, NOT a prediction of future stock performance and NOT investment advice; reflect that distinction in the interpretation.`,
    ``,
    `RETRIEVED ARTICLES:`,
    articlesBlock(articles),
  ].join("\n");
}

function portfolioStockPrompt(company: string, ticker: string, articles: ArticleMeta[]): string {
  return [
    `You are a financial news sentiment analyst for Indian equities. Analyze ONLY the retrieved news articles below about ${company} (ticker: ${ticker}). Do not invent news, dates, figures or events not present in the excerpts.`,
    `Provide: overall news sentiment (Positive/Negative/Neutral/Mixed), a 0-100 sentiment score (50 = neutral), the single latest important news item in one sentence, the key risk in one sentence, major positive developments, major negative developments, potential risks, and important upcoming events mentioned in the articles (empty list if none mentioned).`,
    `This is news sentiment, not a price prediction or investment advice.`,
    ``,
    `RETRIEVED ARTICLES:`,
    articlesBlock(articles),
  ].join("\n");
}

function countsFrom(sentiments: string[]) {
  const c = { Positive: 0, Negative: 0, Neutral: 0, Mixed: 0 };
  for (const s of sentiments) {
    if (s in c) c[s as keyof typeof c] += 1;
  }
  const total = Math.max(1, sentiments.length);
  return {
    ...c,
    total: sentiments.length,
    positivePct: Math.round((c.Positive / total) * 100),
    negativePct: Math.round((c.Negative / total) * 100),
  };
}

function mergeStockPayload(
  provider: "muse" | "gemini",
  resolved: Resolved,
  articles: ArticleMeta[],
  quote: z.infer<typeof quoteSchema>,
  analysis: StockAnalysis,
  retrievedAt: string,
) {
  const byIndex = new Map(articles.map((a) => [a.index, a]));
  const mergedArticles = analysis.articles
    .filter((a) => byIndex.has(a.index))
    .map((a) => ({ ...a, meta: byIndex.get(a.index) as ArticleMeta }));
  return {
    provider,
    company: analysis.company || resolved.company,
    ticker: resolved.ticker,
    sector: analysis.sector || resolved.sector,
    overallSentiment: analysis.overallSentiment,
    score: Math.round(analysis.score),
    executiveSummary: analysis.executiveSummary,
    interpretation: analysis.interpretation,
    positiveCatalysts: analysis.positiveCatalysts,
    negativeCatalysts: analysis.negativeCatalysts,
    upcomingEvents: analysis.upcomingEvents,
    opportunities: analysis.opportunities,
    risks: analysis.risks,
    takeaways: analysis.takeaways,
    counts: countsFrom(mergedArticles.map((a) => a.sentiment)),
    articles: mergedArticles,
    quote,
    retrievedAt,
  };
}

const GEMINI_HELPER = "python3 $GEMINI_HELPER_PATH";

function geminiTaskInstructions(reportId: number, prompt: string, schemaDescription: string, saveAction: string, extra: string): string {
  return [
    `You are executing the GEMINI provider path for the BEST ANALYZER space (slug: best-analyzer), report id ${reportId}.`,
    `The analysis MUST be generated by Google Gemini through the connected connector. Do NOT write the analysis yourself and do NOT substitute any other model. Your job is only to relay the prompt to Gemini and save its structured output.`,
    ``,
    `Steps:`,
    `1. Write the prompt between the PROMPT markers below to a file, e.g. /tmp/gemini-prompt-${reportId}.txt (use a heredoc or python to write it exactly).`,
    `2. Run: ${GEMINI_HELPER} generate --model gemini-flash-latest --prompt "$(cat /tmp/gemini-prompt-${reportId}.txt)" --json`,
    `   (If the prompt is too long for the shell, use python3 to invoke the helper with the prompt read from the file.)`,
    `3. Parse the helper's JSON output; the model's reply is in its "text" field. Extract the JSON object from that text (strip any code fences). You may fix JSON syntax only - never change, add or invent analysis content.`,
    `4. Call the artifact action "${saveAction}" for slug "best-analyzer" with the arguments described below.`,
    `5. If the helper fails (auth, quota/429, timeout, malformed output after one retry of the same command), call "${saveAction}" with ok=false and a clear Gemini-specific error message. Do not fall back to writing the analysis yourself.`,
    ``,
    extra,
    ``,
    `Expected JSON shape from Gemini: ${schemaDescription}`,
    ``,
    `--- PROMPT START ---`,
    prompt,
    `--- PROMPT END ---`,
  ].join("\n");
}

const STOCK_SCHEMA_DESC = `{"company":string,"ticker":string,"sector":string,"overallSentiment":"Positive"|"Negative"|"Neutral"|"Mixed","score":number 0-100,"executiveSummary":string,"interpretation":string,"positiveCatalysts":string[],"negativeCatalysts":string[],"upcomingEvents":string[],"opportunities":string[],"risks":string[],"takeaways":string[],"articles":[{"index":number,"summary":string,"whyItMatters":string,"impact":string,"sentiment":"Positive"|"Negative"|"Neutral"|"Mixed","intensity":"Low"|"Medium"|"High","horizon":"Short-term"|"Medium-term"|"Long-term","opportunities":string[],"risks":string[]}]}`;
const PORTFOLIO_STOCK_SCHEMA_DESC = `{"ticker":string,"company":string,"sentiment":"Positive"|"Negative"|"Neutral"|"Mixed","score":number 0-100,"latestImportantNews":string,"keyRisk":string,"positiveDevelopments":string[],"negativeDevelopments":string[],"risks":string[],"upcomingEvents":string[]}`;

/* ---------------- actions ---------------- */

async function resolveWithInference(ctx: Ctx, query: string): Promise<Resolved> {
  const local = resolveLocal(query);
  if (local && local.confidence === "high") return local;
  try {
    const r = await ctx.inference.complete(
      `Identify the Indian listed company (NSE/BSE) for this input: "${query}". Give its NSE ticker symbol (or BSE symbol if only BSE-listed), full company name, sector, and your confidence. If it is not an Indian listed company, set confidence to "low" and ticker to "".`,
      {
        schema: z.object({
          ticker: z.string(),
          company: z.string(),
          sector: z.string(),
          confidence: z.enum(["high", "medium", "low"]),
        }),
      },
    );
    if (r.ticker.trim()) {
      return { ticker: r.ticker.trim().toUpperCase(), company: r.company || query, sector: r.sector, confidence: r.confidence };
    }
  } catch {
    /* fall through */
  }
  if (local) return local;
  return { ticker: query.trim().toUpperCase().slice(0, 20), company: query.trim(), sector: "", confidence: "low" };
}

export const Actions = {
  getDashboard: defineAction({
    description: "Returns recent reports, watchlist and provider status for the dashboard.",
    request: z.object({}),
    response: z.object({
      reports: z.array(reportOut),
      watchlist: z.array(z.object({ id: z.number(), ticker: z.string(), company: z.string() })),
      lastGemini: z.object({ status: z.string(), at: z.string() }).nullable(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.reports).orderBy(desc(schema.reports.id)).limit(30);
      const wl = await db.select().from(schema.watchlist).orderBy(desc(schema.watchlist.id));
      const lastGemini = rows.find((r) => r.provider === "gemini");
      return {
        reports: rows.map(toReportOut),
        watchlist: wl.map((w) => ({ id: w.id, ticker: w.ticker, company: w.company })),
        lastGemini: lastGemini
          ? { status: lastGemini.status, at: (lastGemini.completedAt ?? lastGemini.createdAt).toISOString() }
          : null,
      };
    },
  }),

  listReports: defineAction({
    description: "Lists saved analysis reports, newest first.",
    request: z.object({ limit: z.number().int().min(1).max(100).default(50) }),
    response: z.object({ reports: z.array(reportOut) }),
    async handler(ctx, args) {
      const rows = await ctx.db<typeof schema>().select().from(schema.reports)
        .orderBy(desc(schema.reports.id)).limit(args.limit);
      return { reports: rows.map(toReportOut) };
    },
  }),

  getReport: defineAction({
    description: "Fetches one report by id (used to poll running Gemini jobs).",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ report: reportOut.nullable() }),
    async handler(ctx, args) {
      const [row] = await ctx.db<typeof schema>().select().from(schema.reports)
        .where(eq(schema.reports.id, args.id)).limit(1);
      return { report: row ? toReportOut(row) : null };
    },
  }),

  deleteReport: defineAction({
    description: "Deletes a saved report.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await ctx.db<typeof schema>().delete(schema.reports).where(eq(schema.reports.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  analyzeStockClaude: defineAction({
    description: "Runs the individual stock news + sentiment analysis using the MUSE provider.",
    request: z.object({ query: z.string().trim().min(1).max(120) }),
    response: z.object({ report: reportOut }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const resolved = await resolveWithInference(ctx, args.query);
      const retrievedAt = new Date().toISOString();
      const [articles, quote] = await Promise.all([
        retrieveNews(ctx, resolved.company, resolved.ticker),
        fetchQuote(ctx, resolved.ticker),
      ]);
      if (articles.length === 0) {
        throw new Error(`No recent news could be retrieved for "${args.query}". Check the company name/ticker and try again.`);
      }
      const analysis = await ctx.inference.complete(stockPrompt(resolved.company, resolved.ticker, articles), {
        schema: stockAnalysisSchema,
        timeout_secs: 240,
      });
      const payload = mergeStockPayload("muse", resolved, articles, quote, analysis, retrievedAt);
      const [row] = await db.insert(schema.reports).values({
        kind: "stock", provider: "muse", ticker: resolved.ticker, company: payload.company,
        status: "done", payload: JSON.stringify(payload), completedAt: new Date(),
      }).returning();
      if (!row) throw new Error("Could not save the Muse report.");
      ctx.invalidateQueries();
      return { report: toReportOut(row) };
    },
  }),

  startStockGemini: defineAction({
    description: "Starts the individual stock analysis using the GEMINI provider (async job; poll getReport).",
    request: z.object({ query: z.string().trim().min(1).max(120) }),
    response: z.object({ report: reportOut }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const resolved = await resolveWithInference(ctx, args.query);
      const retrievedAt = new Date().toISOString();
      const [articles, quote] = await Promise.all([
        retrieveNews(ctx, resolved.company, resolved.ticker),
        fetchQuote(ctx, resolved.ticker),
      ]);
      if (articles.length === 0) {
        throw new Error(`No recent news could be retrieved for "${args.query}", so the Gemini analysis was not started. Check the company name/ticker and try again.`);
      }
      const pending = { provider: "gemini", company: resolved.company, ticker: resolved.ticker, sector: resolved.sector, articles, quote, retrievedAt, pending: true };
      const [row] = await db.insert(schema.reports).values({
        kind: "stock", provider: "gemini", ticker: resolved.ticker, company: resolved.company,
        status: "running", payload: JSON.stringify(pending),
      }).returning();
      if (!row) throw new Error("Could not create the Gemini job.");
      const prompt = `${stockPrompt(resolved.company, resolved.ticker, articles)}\n\nReply with ONLY a JSON object in exactly this shape, no markdown fences:\n${STOCK_SCHEMA_DESC}`;
      const task = await ctx.agent.spawnTask(
        geminiTaskInstructions(
          row.id, prompt, STOCK_SCHEMA_DESC, "saveGeminiStockReport",
          `Save by calling action "saveGeminiStockReport" with {"reportId": ${row.id}, "ok": true, "analysis": <the JSON object Gemini returned>} or {"reportId": ${row.id}, "ok": false, "error": "<what failed in the Gemini call>"}.`,
        ),
        { expectsAction: "saveGeminiStockReport", dedupeKey: `gemini-stock-${row.id}` },
      );
      if (!task.ok) {
        await db.update(schema.reports).set({ status: "error", error: `Gemini job could not be started: ${task.error}`, completedAt: new Date() })
          .where(eq(schema.reports.id, row.id));
        throw new Error(`Gemini job could not be started: ${task.error}`);
      }
      ctx.invalidateQueries();
      return { report: toReportOut(row) };
    },
  }),

  saveGeminiStockReport: defineAction({
    description: "Saves the Gemini-generated stock analysis (called by the Gemini agent task).",
    request: z.object({
      reportId: z.number().int().positive(),
      ok: z.boolean(),
      analysis: stockAnalysisSchema.optional(),
      error: z.string().max(1000).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.reports).where(eq(schema.reports.id, args.reportId)).limit(1);
      if (!row) return { ok: false };
      if (!args.ok || !args.analysis) {
        await db.update(schema.reports).set({
          status: "error",
          error: args.error ?? "Gemini did not return a usable analysis.",
          completedAt: new Date(),
        }).where(eq(schema.reports.id, args.reportId));
        ctx.invalidateQueries();
        return { ok: true };
      }
      const pending = JSON.parse(row.payload ?? "{}") as {
        company?: string; ticker?: string; sector?: string;
        articles?: ArticleMeta[]; quote?: z.infer<typeof quoteSchema>; retrievedAt?: string;
      };
      const resolved: Resolved = {
        ticker: pending.ticker ?? row.ticker,
        company: pending.company ?? row.company,
        sector: pending.sector ?? "",
        confidence: "high",
      };
      const payload = mergeStockPayload(
        "gemini", resolved, pending.articles ?? [], pending.quote ?? null,
        args.analysis, pending.retrievedAt ?? row.createdAt.toISOString(),
      );
      await db.update(schema.reports).set({
        status: "done", company: payload.company, payload: JSON.stringify(payload), completedAt: new Date(),
      }).where(eq(schema.reports.id, args.reportId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  resolveHoldings: defineAction({
    description: "Resolves spreadsheet rows to NSE/BSE tickers with confidence flags for review.",
    request: z.object({ rows: z.array(holdingSchema).min(1).max(200) }),
    response: z.object({
      holdings: z.array(z.object({
        name: z.string(), ticker: z.string(), company: z.string(), sector: z.string(),
        confidence: z.enum(["high", "medium", "low"]),
        quantity: z.number().nullable(), avgPrice: z.number().nullable(), invested: z.number().nullable(),
        duplicate: z.boolean(),
      })),
    }),
    async handler(ctx, args) {
      const resolved: Array<Resolved & { row: Holding }> = [];
      const unknown: Array<{ idx: number; row: Holding }> = [];
      args.rows.forEach((row, idx) => {
        const fromTicker = row.ticker ? resolveLocal(row.ticker) : null;
        const fromName = resolveLocal(row.name);
        const best = fromTicker?.confidence === "high" ? fromTicker : fromName ?? fromTicker;
        if (best && best.confidence === "high") resolved.push({ ...best, row });
        else unknown.push({ idx, row });
        void idx;
      });
      // One inference pass for everything the directory could not confirm.
      const inferred = new Map<string, Resolved>();
      if (unknown.length > 0) {
        try {
          const r = await ctx.inference.complete(
            `For each of these portfolio spreadsheet entries, identify the Indian listed company (NSE/BSE) and its ticker. Entries: ${unknown.map((u) => JSON.stringify({ name: u.row.name, tickerHint: u.row.ticker })).join("; ")}. If an entry cannot be identified confidently, set confidence "low" and ticker "". Never guess a ticker you are unsure of.`,
            {
              schema: z.object({
                items: z.array(z.object({
                  name: z.string(), ticker: z.string(), company: z.string(), sector: z.string(),
                  confidence: z.enum(["high", "medium", "low"]),
                })),
              }),
              timeout_secs: 180,
            },
          );
          for (const item of r.items) {
            inferred.set(item.name.toLowerCase(), {
              ticker: item.ticker.trim().toUpperCase(), company: item.company, sector: item.sector, confidence: item.confidence,
            });
          }
        } catch {
          /* unknowns stay flagged low */
        }
      }
      const byRow = new Map<Holding, Resolved>();
      for (const r of resolved) byRow.set(r.row, r);
      for (const u of unknown) {
        const inf = inferred.get(u.row.name.toLowerCase());
        const local = resolveLocal(u.row.ticker || u.row.name);
        byRow.set(u.row, inf && inf.ticker ? inf : local ?? { ticker: (u.row.ticker || "").toUpperCase(), company: u.row.name, sector: "", confidence: "low" });
      }
      const seen = new Set<string>();
      const holdings = args.rows.map((row) => {
        const r = byRow.get(row) as Resolved;
        const duplicate = r.ticker !== "" && seen.has(r.ticker);
        if (r.ticker) seen.add(r.ticker);
        return {
          name: row.name, ticker: r.ticker, company: r.company || row.name, sector: r.sector,
          confidence: r.confidence, quantity: row.quantity, avgPrice: row.avgPrice,
          invested: row.invested ?? (row.quantity != null && row.avgPrice != null ? row.quantity * row.avgPrice : null),
          duplicate,
        };
      });
      return { holdings };
    },
  }),

  analyzePortfolioStockClaude: defineAction({
    description: "Analyzes one portfolio holding's news sentiment using the MUSE provider.",
    request: z.object({ name: z.string().min(1).max(200), ticker: z.string().min(1).max(30) }),
    response: z.object({
      result: portfolioStockSchema,
      articles: z.array(articleMetaSchema),
      retrievedAt: z.string(),
    }),
    async handler(ctx, args) {
      const retrievedAt = new Date().toISOString();
      const articles = await retrieveNews(ctx, args.name, args.ticker, 6);
      if (articles.length === 0) {
        return {
          result: {
            ticker: args.ticker, company: args.name, sentiment: "Neutral" as const, score: 50,
            latestImportantNews: "No recent news could be retrieved for this holding.",
            keyRisk: "News retrieval returned nothing; sentiment is unassessed, shown as neutral.",
            positiveDevelopments: [], negativeDevelopments: [], risks: [], upcomingEvents: [],
          },
          articles, retrievedAt,
        };
      }
      const result = await ctx.inference.complete(portfolioStockPrompt(args.name, args.ticker, articles), {
        schema: portfolioStockSchema, timeout_secs: 240,
      });
      return { result: { ...result, ticker: args.ticker, company: result.company || args.name, score: Math.round(result.score) }, articles, retrievedAt };
    },
  }),

  savePortfolioClaude: defineAction({
    description: "Saves a completed Muse portfolio analysis with a consolidated executive summary.",
    request: z.object({
      holdings: z.array(holdingSchema).min(1).max(200),
      results: z.array(z.object({ result: portfolioStockSchema, articles: z.array(articleMetaSchema) })).min(1).max(200),
    }),
    response: z.object({ report: reportOut }),
    async handler(ctx, args) {
      const summary = await portfolioSummary(ctx, "muse", args.holdings, args.results.map((r) => r.result));
      const payload = buildPortfolioPayload("muse", args.holdings, args.results, summary);
      const [row] = await ctx.db<typeof schema>().insert(schema.reports).values({
        kind: "portfolio", provider: "muse", ticker: "", company: `Portfolio (${args.results.length} stocks)`,
        status: "done", payload: JSON.stringify(payload), completedAt: new Date(),
      }).returning();
      if (!row) throw new Error("Could not save the portfolio report.");
      ctx.invalidateQueries();
      return { report: toReportOut(row) };
    },
  }),

  startPortfolioGemini: defineAction({
    description: "Starts portfolio-wide news analysis using the GEMINI provider (async job; poll getReport).",
    request: z.object({ holdings: z.array(holdingSchema).min(1).max(60) }),
    response: z.object({ report: reportOut }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const retrievedAt = new Date().toISOString();
      // Retrieve news for every holding first (provider-independent layer).
      const withArticles: Array<{ holding: Holding; articles: ArticleMeta[] }> = [];
      for (let i = 0; i < args.holdings.length; i += 5) {
        const batch = args.holdings.slice(i, i + 5);
        const got = await Promise.all(batch.map(async (holding) => ({
          holding,
          articles: await retrieveNews(ctx, holding.name, holding.ticker, 6),
        })));
        withArticles.push(...got);
      }
      const pending = {
        provider: "gemini", pending: true, retrievedAt,
        holdings: args.holdings,
        stocks: withArticles.map((w) => ({ holding: w.holding, articles: w.articles, result: null as PortfolioStock | null, error: null as string | null })),
        summary: null as { executiveSummary: string; sectorDevelopments: string[] } | null,
      };
      const [row] = await db.insert(schema.reports).values({
        kind: "portfolio", provider: "gemini", ticker: "", company: `Portfolio (${args.holdings.length} stocks)`,
        status: "running", payload: JSON.stringify(pending),
      }).returning();
      if (!row) throw new Error("Could not create the Gemini portfolio job.");

      const perStock = withArticles.map((w, i) => {
        if (w.articles.length === 0) {
          return `STOCK ${i + 1}: ${w.holding.name} (${w.holding.ticker}) - NO NEWS RETRIEVED. Save a neutral result for it via saveGeminiPortfolioStock with latestImportantNews "No recent news could be retrieved for this holding." without calling Gemini for this one.`;
        }
        return [
          `STOCK ${i + 1}: ${w.holding.name} (${w.holding.ticker})`,
          `Prompt for Gemini:`,
          portfolioStockPrompt(w.holding.name, w.holding.ticker, w.articles),
          `Append to that prompt: Reply with ONLY a JSON object in exactly this shape, no markdown fences: ${PORTFOLIO_STOCK_SCHEMA_DESC}`,
        ].join("\n");
      }).join("\n\n");

      const message = [
        `You are executing the GEMINI provider path for a portfolio analysis in the BEST ANALYZER space (slug: best-analyzer), report id ${row.id}, covering ${args.holdings.length} holdings.`,
        `Every stock's analysis MUST be generated by Google Gemini through the connected connector helper: ${GEMINI_HELPER} generate --model gemini-flash-latest --prompt "<prompt>" --json . Do NOT write any analysis yourself and do NOT substitute another model. You may fix JSON syntax only.`,
        ``,
        `For EACH stock below, in order:`,
        `1. Write its prompt to a temp file and run the helper with it (use python3 to pass the prompt from file if shell quoting is an issue).`,
        `2. Parse the "text" field of the helper output as JSON.`,
        `3. Immediately save it by calling artifact action "saveGeminiPortfolioStock" (slug best-analyzer) with {"reportId": ${row.id}, "ticker": "<ticker>", "ok": true, "result": <Gemini JSON>} so progress is visible. If the helper fails for a stock after one retry, save {"reportId": ${row.id}, "ticker": "<ticker>", "ok": false, "error": "<Gemini error>"} and continue with the next stock.`,
        ``,
        `After all stocks: run the helper ONE more time with a prompt asking Gemini for a portfolio-level executive summary and sector-wide developments based ONLY on the per-stock results you saved (paste those results into that prompt). Then call action "finalizeGeminiPortfolio" with {"reportId": ${row.id}, "ok": true, "executiveSummary": "<Gemini text>", "sectorDevelopments": ["...", "..."]}. If that final Gemini call fails, call finalizeGeminiPortfolio with ok=true, executiveSummary "" and sectorDevelopments [] (the per-stock results still stand). If the helper is entirely unavailable (auth/quota) from the first stock, save the error for that stock, then call finalizeGeminiPortfolio with {"reportId": ${row.id}, "ok": false, "error": "<Gemini error>"}.`,
        ``,
        perStock,
      ].join("\n");

      const task = await ctx.agent.spawnTask(message, {
        expectsAction: "finalizeGeminiPortfolio",
        dedupeKey: `gemini-portfolio-${row.id}`,
      });
      if (!task.ok) {
        await db.update(schema.reports).set({ status: "error", error: `Gemini portfolio job could not be started: ${task.error}`, completedAt: new Date() })
          .where(eq(schema.reports.id, row.id));
        throw new Error(`Gemini portfolio job could not be started: ${task.error}`);
      }
      ctx.invalidateQueries();
      return { report: toReportOut(row) };
    },
  }),

  saveGeminiPortfolioStock: defineAction({
    description: "Saves one Gemini-generated portfolio stock result (called by the Gemini agent task).",
    request: z.object({
      reportId: z.number().int().positive(),
      ticker: z.string().min(1).max(30),
      ok: z.boolean(),
      result: portfolioStockSchema.optional(),
      error: z.string().max(1000).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.reports).where(eq(schema.reports.id, args.reportId)).limit(1);
      if (!row?.payload) return { ok: false };
      const payload = JSON.parse(row.payload) as {
        stocks?: Array<{ holding: Holding; articles: ArticleMeta[]; result: PortfolioStock | null; error: string | null }>;
      };
      const stock = payload.stocks?.find((s) => s.holding.ticker.toUpperCase() === args.ticker.toUpperCase());
      if (!stock) return { ok: false };
      if (args.ok && args.result) {
        stock.result = { ...args.result, ticker: stock.holding.ticker, score: Math.round(args.result.score) };
        stock.error = null;
      } else {
        stock.error = args.error ?? "Gemini failed for this stock.";
      }
      await db.update(schema.reports).set({ payload: JSON.stringify(payload) }).where(eq(schema.reports.id, args.reportId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  finalizeGeminiPortfolio: defineAction({
    description: "Finalizes a Gemini portfolio job with its executive summary (called by the Gemini agent task).",
    request: z.object({
      reportId: z.number().int().positive(),
      ok: z.boolean(),
      executiveSummary: z.string().max(8000).optional(),
      sectorDevelopments: z.array(z.string()).max(20).optional(),
      error: z.string().max(1000).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.reports).where(eq(schema.reports.id, args.reportId)).limit(1);
      if (!row?.payload) return { ok: false };
      const pending = JSON.parse(row.payload) as {
        holdings: Holding[];
        stocks: Array<{ holding: Holding; articles: ArticleMeta[]; result: PortfolioStock | null; error: string | null }>;
        retrievedAt?: string;
      };
      const done = pending.stocks.filter((s) => s.result);
      if (!args.ok || done.length === 0) {
        await db.update(schema.reports).set({
          status: "error",
          error: args.error ?? "Gemini could not analyze any holding in this portfolio.",
          completedAt: new Date(),
        }).where(eq(schema.reports.id, args.reportId));
        ctx.invalidateQueries();
        return { ok: true };
      }
      const results = done.map((s) => ({ result: s.result as PortfolioStock, articles: s.articles }));
      const failed = pending.stocks.filter((s) => !s.result)
        .map((s) => ({ ticker: s.holding.ticker, name: s.holding.name, error: s.error ?? "No result returned." }));
      const payload = buildPortfolioPayload("gemini", pending.holdings, results, {
        executiveSummary: args.executiveSummary ?? "",
        sectorDevelopments: args.sectorDevelopments ?? [],
      }, failed, pending.retrievedAt);
      await db.update(schema.reports).set({
        status: "done", payload: JSON.stringify(payload), completedAt: new Date(),
      }).where(eq(schema.reports.id, args.reportId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  uploadPortfolioFile: defineAction({
    description: "Uploads an Excel portfolio file for extraction of its holdings.",
    request: z.object({
      fileName: z.string().min(1).max(200),
      dataBase64: z.string().min(1).max(14_000_000),
    }),
    response: z.object({ extractionId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db.insert(schema.extractions).values({ fileName: args.fileName, status: "running" }).returning();
      if (!row) throw new Error("Could not start the file extraction.");
      const bytes = Uint8Array.from(atob(args.dataBase64), (c) => c.charCodeAt(0));
      const key = `portfolio-uploads/${row.id}-${args.fileName.replace(/[^A-Za-z0-9._-]/g, "_")}`;
      await ctx.blobs.put(key, bytes, {
        contentType: "application/octet-stream",
      });
      const message = [
        `Extract portfolio holdings from an uploaded spreadsheet for the BEST ANALYZER space (slug: best-analyzer), extraction id ${row.id}.`,
        `The file "${args.fileName}" was stored in the artifact's blob storage under key "${key}". Find the stored file on disk under ~/workspace/ts-spaces/best-analyzer/ (search the blobs storage for a file whose name contains "${row.id}-" or the key above), then parse it with python3 (try openpyxl / pandas / xlrd if available; otherwise unzip the .xlsx and parse xl/sharedStrings.xml + xl/worksheets/*.xml with the standard library).`,
        `Identify the holdings table whatever its column layout: stock/company name, NSE/BSE ticker or ISIN if present, quantity, average purchase price, invested amount. Ignore totals/header/footer rows. Do not invent values that are not in the file; use null for missing quantity/price/invested.`,
        `Then call artifact action "saveExtractedHoldings" (slug best-analyzer) with {"extractionId": ${row.id}, "ok": true, "rows": [{"name": "...", "ticker": "...", "quantity": number|null, "avgPrice": number|null, "invested": number|null}, ...]}. If the file cannot be found or parsed, call it with {"extractionId": ${row.id}, "ok": false, "error": "<what went wrong>"}.`,
      ].join("\n");
      const task = await ctx.agent.spawnTask(message, {
        expectsAction: "saveExtractedHoldings",
        dedupeKey: `extract-${row.id}`,
      });
      if (!task.ok) {
        await db.update(schema.extractions).set({ status: "error", error: `Extraction could not be started: ${task.error}` })
          .where(eq(schema.extractions.id, row.id));
        throw new Error(`Extraction could not be started: ${task.error}`);
      }
      return { extractionId: row.id };
    },
  }),

  saveExtractedHoldings: defineAction({
    description: "Saves holdings extracted from an uploaded spreadsheet (called by the extraction agent task).",
    request: z.object({
      extractionId: z.number().int().positive(),
      ok: z.boolean(),
      rows: z.array(holdingSchema).max(500).optional(),
      error: z.string().max(1000).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (!args.ok || !args.rows || args.rows.length === 0) {
        await db.update(schema.extractions).set({
          status: "error",
          error: args.error ?? "No holdings could be extracted from that file.",
        }).where(eq(schema.extractions.id, args.extractionId));
      } else {
        await db.update(schema.extractions).set({
          status: "done", rows: JSON.stringify(args.rows),
        }).where(eq(schema.extractions.id, args.extractionId));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getExtraction: defineAction({
    description: "Fetches a spreadsheet extraction job by id (poll while running).",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({
      extraction: z.object({
        id: z.number(), fileName: z.string(),
        status: z.enum(["running", "done", "error"]),
        rows: z.string().nullable(), error: z.string().nullable(),
      }).nullable(),
    }),
    async handler(ctx, args) {
      const [row] = await ctx.db<typeof schema>().select().from(schema.extractions)
        .where(eq(schema.extractions.id, args.id)).limit(1);
      return {
        extraction: row
          ? { id: row.id, fileName: row.fileName, status: row.status, rows: row.rows, error: row.error }
          : null,
      };
    },
  }),

  addWatchlist: defineAction({
    description: "Adds a stock to the watchlist.",
    request: z.object({ ticker: z.string().trim().min(1).max(30), company: z.string().max(200).default("") }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const ticker = args.ticker.toUpperCase();
      const existing = await db.select().from(schema.watchlist).where(eq(schema.watchlist.ticker, ticker)).limit(1);
      if (existing.length === 0) {
        const resolved = resolveLocal(ticker);
        await db.insert(schema.watchlist).values({ ticker, company: args.company || resolved?.company || ticker });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  removeWatchlist: defineAction({
    description: "Removes a stock from the watchlist.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await ctx.db<typeof schema>().delete(schema.watchlist).where(eq(schema.watchlist.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;

/* ---------------- portfolio consolidation ---------------- */

async function portfolioSummary(
  ctx: Ctx,
  _provider: "muse",
  holdings: Holding[],
  results: PortfolioStock[],
): Promise<{ executiveSummary: string; sectorDevelopments: string[] }> {
  const exposure = holdings
    .map((h) => {
      const invested = h.invested ?? (h.quantity != null && h.avgPrice != null ? h.quantity * h.avgPrice : null);
      return invested != null ? `${h.ticker || h.name}: invested ₹${Math.round(invested).toLocaleString("en-IN")}` : null;
    })
    .filter(Boolean)
    .join("; ");
  try {
    return await ctx.inference.complete(
      [
        `Write a portfolio-level executive summary of the news environment affecting these Indian stock holdings, based ONLY on the per-stock news sentiment results below. Mention where news flow is strongest positive/negative, shared sector or regulatory themes, and concentration of risk. ${exposure ? `Holding exposure where known: ${exposure}. Weight commentary by exposure where relevant.` : "Holding sizes were not provided; do not assume them."} This is news sentiment, not investment advice or a price prediction.`,
        ``,
        results.map((r) => `${r.ticker} ${r.company}: ${r.sentiment} (${r.score}/100). Latest: ${r.latestImportantNews} Key risk: ${r.keyRisk}`).join("\n"),
      ].join("\n"),
      {
        schema: z.object({ executiveSummary: z.string(), sectorDevelopments: z.array(z.string()) }),
        timeout_secs: 240,
      },
    );
  } catch {
    return { executiveSummary: "", sectorDevelopments: [] };
  }
}

function buildPortfolioPayload(
  provider: "muse" | "gemini",
  holdings: Holding[],
  results: Array<{ result: PortfolioStock; articles: ArticleMeta[] }>,
  summary: { executiveSummary: string; sectorDevelopments: string[] },
  failed: Array<{ ticker: string; name: string; error: string }> = [],
  retrievedAt?: string,
) {
  const stocks = results.map(({ result, articles }) => {
    const holding = holdings.find((h) => h.ticker.toUpperCase() === result.ticker.toUpperCase());
    const invested = holding
      ? holding.invested ?? (holding.quantity != null && holding.avgPrice != null ? holding.quantity * holding.avgPrice : null)
      : null;
    return {
      ...result,
      quantity: holding?.quantity ?? null,
      avgPrice: holding?.avgPrice ?? null,
      invested,
      articles,
    };
  });
  const sorted = [...stocks].sort((a, b) => b.score - a.score);
  const totalInvested = stocks.reduce((sum, s) => sum + (s.invested ?? 0), 0);
  return {
    provider,
    retrievedAt: retrievedAt ?? new Date().toISOString(),
    executiveSummary: summary.executiveSummary,
    sectorDevelopments: summary.sectorDevelopments,
    counts: countsFrom(stocks.map((s) => s.sentiment)),
    totalAnalyzed: stocks.length,
    averageScore: stocks.length ? Math.round(stocks.reduce((a, s) => a + s.score, 0) / stocks.length) : 0,
    strongestPositive: sorted.slice(0, 3).map((s) => ({ ticker: s.ticker, company: s.company, score: s.score })),
    strongestNegative: sorted.slice(-3).reverse().map((s) => ({ ticker: s.ticker, company: s.company, score: s.score })),
    totalInvested: totalInvested > 0 ? totalInvested : null,
    stocks,
    failed,
  };
}
