// Scheduled and manual source refreshes. Runs on Supabase's servers (pg_cron calls it; managers can also start it).
// It updates project FACTS only through the refresh_* database functions, which never touch sales work.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import {
  classify, FDOT_BASE, FDOT_DISTRICTS, fdotPayload, groupNotices, isNoticeId, morePages, normalizeDetails, normalizeOfficial, normalizeOrlandoPermit,
  normalizeSgs, normalizeUsa, groupPermits, parseFdotList, parseFdotReport, permitPayload, permitSections, SAM_SEARCH, samFacts, samPayload, type SamNotice,
  USA_NAICS, usaPayload, usaSearchBody, normalizeOrlandoPlanning, planningWanted, planningSections, planningPayload,
  normalizeCountyCase, countyCaseWanted, countyCasePayload, normalizeSale, groupSales, saleWanted, salePayload,
  bidTabLinks, parseBidTabItems, bidTabPayload, fmtQty,
  MD_DATASET, MD_TYPES, normalizeMiamiDadePermit, groupMiamiDade, miamiDadeWanted, miamiDadeSections, miamiDadePayload, mdValue, type MdPermit,
} from './lib.ts';
import { DEFAULT_TERMS, type Term } from './terms.ts';
import { energovHeaders, energovSearchBody, energovCandidate, normalizeEnerGov, type EnerGovConfig } from './energov.ts';
import { zipDirectoryRange, zipEntries, readDbf, shpBoxes, tmToLonLat, FL_WEST_FT, FL_EAST_FT } from './zipdbf.ts';
import { normalizeArcgisPermit, groupPermitsBy, permitWanted, arcgisSections, arcgisPayload, valueOf, erpWanted, erpSections, erpPayload, countyShapes, countyAt, pointOf, type CountyShape, type ArcgisPermitConfig, type GPermit } from './arcgis_permits.ts';
import { extractText, getDocumentProxy } from 'npm:unpdf@1.0.6';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const CRON_SECRET = Deno.env.get('CRON_SECRET') || '';
const SAM_API_KEY = Deno.env.get('SAM_API_KEY') || '';
const UA = 'CutCoreSupplyLeadPortal/1.0';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret' };
const db = createClient(URL_, SERVICE, { auth: { persistSession: false } });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

class Run {
  log: string[] = []; counts = { fetched: 0, discovered: 0, updated: 0, merged: 0, flagged: 0, unchanged: 0, errors: 0, examined: 0, relevant: 0, low: 0 };
  terms: Term[] = DEFAULT_TERMS;
  requests = 0; last = 0; started = Date.now();
  constructor(public id: number, public gapMs: number, public maxRequests: number, public budgetMs = 110000) {}
  // Edge functions stop after about 150 s, so each run stops taking new work after its time budget and leaves the rest for the next run.
  timeUp() { return Date.now() - this.started > this.budgetMs; }
  note(s: string) { this.log.push(`${new Date().toISOString().slice(11, 19)} ${s}`); if (this.log.length > 400) this.log.splice(1, 1); }
  // polite fetch: spacing between requests, a per-run cap, 3 tries with backoff on network errors, 429 and 5xx
  async get(url: string, accept = 'text/html', body?: unknown, extra: Record<string, string> = {}) {
    if (this.requests >= this.maxRequests) throw new Error(`request cap of ${this.maxRequests} reached for this run`);
    for (let attempt = 1; attempt <= 3; attempt++) {
      const wait = this.last + this.gapMs - Date.now();
      if (wait > 0) await sleep(wait);
      this.last = Date.now(); this.requests++;
      try {
        const res = await fetch(url, body === undefined
          ? { headers: { 'User-Agent': UA, Accept: accept, ...extra }, signal: AbortSignal.timeout(25000) }
          : { method: 'POST', headers: { 'User-Agent': UA, Accept: accept, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
        if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
        if (!res.ok) { const e = new Error(`HTTP ${res.status}`); (e as any).fatal = true; throw e; }
        return accept.includes('json') ? await res.json() : await res.text();
      } catch (e) {
        const msg = (e as Error).message;
        this.note(`GET ${url.slice(0, 140)} failed (try ${attempt}/3): ${msg}`);
        if ((e as any).fatal || attempt === 3) throw e;
        await sleep(attempt * 4000);
      }
    }
  }
  async upsert(p: Record<string, unknown>) {
    const { extras, ...facts } = p as any;
    const { data, error } = await db.rpc('refresh_upsert_project', { p_run: this.id, p: facts });
    if (error) { this.counts.errors++; this.note(`save ${p.external_key} failed: ${error.message}`); return null; }
    if (extras) {
      const r = await db.rpc('refresh_project_extras', { p_key: facts.external_key, p: extras });
      if (r.error) this.note(`stakeholders for ${facts.external_key} not saved: ${r.error.message}`);
    }
    this.counts.fetched++;
    if (data.action === 'discovered') this.counts.discovered++;
    else if (data.action === 'updated') this.counts.updated++;
    else this.counts.unchanged++;
    if (data.merged) this.counts.merged++;
    if (data.duplicate_of) this.note(`${p.external_key}: possible duplicate of an existing project, sent to review`);
    this.counts.flagged += data.flagged || 0;
    if (data.material?.length) this.note(`${p.external_key}: ${data.material.join('; ')}`);
    return data;
  }
}

async function tracked(source: string) {
  const { data, error } = await db.rpc('refresh_tracked_keys', { p_source: source });
  if (error) throw new Error('could not load tracked projects: ' + error.message);
  return data as { external_key: string; alt_keys: string[]; solicitation_no: string | null; stage: string; level: string }[];
}

// ---------------------------------------------------------------- FDOT and Turnpike preliminary letting results
async function runFdot(run: Run, cfg: any) {
  const lookback = cfg.lookback_days ?? 30;
  // Statewide: the home regions use a lower bar; the rest of Florida needs a bigger job to be worth a review.
  const minAmt = cfg.untracked_min_amount ?? 1_000_000;
  const regions: string[] = cfg.untracked_regions ?? ['Central FL', 'Tampa Bay'];
  const statewideMin = cfg.statewide_min_amount ?? 3_000_000;
  const since = new Date(Date.now() - lookback * 86400000).toISOString().slice(0, 10);
  const mine = await tracked('fdot_lettings');
  const keys = new Set<string>();
  for (const t of mine) { keys.add(t.external_key); (t.alt_keys || []).forEach(k => keys.add(k)); }
  let reports = 0, skippedUntracked = 0;
  for (const d of FDOT_DISTRICTS) {
    if (run.timeUp()) { run.note(`time budget reached at district ${d}`); break; }
    let list;
    try { list = parseFdotList(await run.get(`${FDOT_BASE}/LettingResults?districtID=${d}`)); }
    catch (e) { run.counts.errors++; run.note(`district ${d} list failed: ${(e as Error).message}`); continue; }
    const recent = list.filter(l => l.iso >= since);
    run.note(`district ${d}: ${list.length} lettings listed, ${recent.length} since ${since}`);
    for (const l of recent) {
      let rep;
      try { rep = parseFdotReport(await run.get(l.url)); reports++; }
      catch (e) { run.counts.errors++; run.note(`report ${l.id} failed: ${(e as Error).message}`); continue; }
      if (!rep.complete) { run.note(`report ${l.id} (${l.date}): ${rep.contracts.length ? 'letting in progress or no bids posted' : 'no contracts listed'}, skipped until results post`); continue; }
      for (const c of rep.contracts) {
        run.counts.examined++;
        const key = `fdot:${c.contract.replace(/-R0$/, '')}`;
        const isTracked = keys.has(key);
        if (!isTracked) {
          const low = c.bidders[0]?.amount ?? 0;
          const p = fdotPayload(c, l, d, false);
          if (low < (regions.includes(String(p.region)) ? minAmt : statewideMin)) { skippedUntracked++; run.counts.low++; continue; }
          run.counts.relevant++;
          await run.upsert(p);
        } else {
          await run.upsert(fdotPayload(c, l, d, true));
        }
      }
    }
  }
  run.note(`${reports} reports read; ${skippedUntracked} untracked contracts skipped (low bid under $${minAmt.toLocaleString()} in ${regions.join(', ')}, or under $${statewideMin.toLocaleString()} elsewhere)`);
}

// ---------------------------------------------------------------- SAM.gov
async function samSearch(run: Run, params: Record<string, string>, maxPages = 1): Promise<SamNotice[]> {
  const out: SamNotice[] = [];
  if (SAM_API_KEY) {
    // official API (free key from a SAM.gov account)
    const to = new Date(), from = new Date(Date.now() - 30 * 86400000);
    const f = (x: Date) => `${String(x.getMonth() + 1).padStart(2, '0')}/${String(x.getDate()).padStart(2, '0')}/${x.getFullYear()}`;
    for (let page = 0; ; page++) {
      const qs = new URLSearchParams({ api_key: SAM_API_KEY, postedFrom: f(from), postedTo: f(to), limit: '100', offset: String(page * 100), state: 'FL',
        ...(params.q ? { title: params.q.replace(/"/g, '') } : {}), ...(params.sol ? { solnum: params.sol } : {}) });
      const j = await run.get(`https://api.sam.gov/opportunities/v2/search?${qs}`, 'application/json');
      const got = (j.opportunitiesData || []).map(normalizeOfficial);
      out.push(...got);
      if (!morePages(got.length, 100, page, maxPages, j.totalRecords)) break;
    }
    return out;
  }
  const size = Number(params.size || '50');
  for (let page = 0; ; page++) {
    const qs = new URLSearchParams({ index: 'opp', page: String(page), size: String(size), mode: 'search', sort: '-modifiedDate', ...params });
    qs.delete('sol'); qs.set('page', String(page));
    const j = await run.get(`${SAM_SEARCH}?${qs}`, 'application/hal+json');
    const got = ((j?._embedded?.results) || []).map(normalizeSgs);
    out.push(...got);
    if (!morePages(got.length, size, page, maxPages, j?.page?.totalElements)) break;
  }
  return out;
}

async function samDetails(run: Run, id: string) {
  if (SAM_API_KEY) return null;
  try { return await run.get(`https://sam.gov/api/prod/opps/v2/opportunities/${id.toLowerCase()}`, 'application/hal+json'); }
  catch (e) { run.note(`details ${id} unavailable: ${(e as Error).message}`); return null; }
}

async function runSam(run: Run, cfg: any) {
  const mine = await tracked('sam_gov');
  const trackedSols = new Map<string, typeof mine[number]>();
  for (const t of mine) if (t.solicitation_no) trackedSols.set(t.solicitation_no.toUpperCase().replace(/[^A-Z0-9-]/g, ''), t);
  // 1. re-check every tracked solicitation (deadline changes, cancellations, awards)
  let checked = 0;
  const failedKeys: string[] = [];
  for (const [sol, t] of trackedSols) {
    if (checked >= (cfg.max_tracked_checks ?? 40) || run.timeUp()) { run.note(`tracked check cap reached; ${trackedSols.size - checked} left for the next run`); break; }
    checked++;
    let notices: SamNotice[];
    if (isNoticeId(sol)) {
      // no solicitation number on this notice: read it by its notice id instead of searching
      const det = await samDetails(run, sol);
      const one = normalizeDetails(det);
      if (!one) { failedKeys.push(t.external_key); run.note(`${sol}: notice could not be read by id`); continue; }
      notices = [one];
      const facts = samFacts(notices, det);
      const p = samPayload(sol, notices, facts, true, run.terms);
      p.external_key = t.external_key;
      await run.upsert(p);
      continue;
    }
    try { notices = await samSearch(run, { q: `"${sol}"`, size: '10', sol }); }
    catch (e) { run.counts.errors++; failedKeys.push(t.external_key); run.note(`check ${sol} failed: ${(e as Error).message}`); continue; }
    notices = notices.filter(n => [n.sol, n.originalSol].some(s => (s || '').toUpperCase().replace(/[^A-Z0-9-]/g, '') === sol));
    if (!notices.length) { run.note(`${sol}: no SAM.gov notices found by solicitation number`); failedKeys.push(t.external_key); continue; }
    const g = groupNotices(notices);
    const group = [...g.values()].flat().sort((a, b) => String(b.published).localeCompare(String(a.published)));
    const facts = samFacts(group, null);
    const p = samPayload(sol, group, facts, true, run.terms);
    p.external_key = t.external_key;               // keep the existing record's key; new notice ids go in alt_keys
    await run.upsert(p);
  }
  if (failedKeys.length) await db.rpc('refresh_mark_failed', { p_keys: failedKeys });
  // 2. discover new Florida construction work (every page, up to the page cap)
  const queries: string[] = cfg.queries ?? ['construction', 'demolition', 'concrete', 'renovation', 'repair', 'paving', 'design-build',
    'bridge', 'pavement', 'runway', 'seawall', 'lift station', 'saw cut', 'core drilling'];
  const maxPages = cfg.max_pages ?? 4;
  const seen = new Map<string, SamNotice>();
  for (const q of queries) {
    if (run.timeUp()) { run.note('time budget reached before all searches ran'); break; }
    try {
      const list = await samSearch(run, { q, is_active: 'true', pop_state: 'FL', size: '50' }, maxPages);
      list.forEach(n => seen.set(n.id, n));
      run.note(`search "${q}": ${list.length} active Florida notices`);
    } catch (e) { run.counts.errors++; run.note(`search "${q}" failed: ${(e as Error).message}`); }
  }
  const groups = groupNotices([...seen.values()]);
  let newOnes = 0, low = 0;
  const maxNew = cfg.max_new_per_run ?? 25;
  for (const [key, notices] of groups) {
    if (trackedSols.has(key)) continue;          // already handled above
    run.counts.examined++;
    const quick = classify([{ field: 'title', text: notices.map(n => n.title).join(' | ') }, { field: 'description', text: notices.map(n => n.snippet).join(' ') }], run.terms);
    if (quick.relevance === 'low') { low++; run.counts.low++; continue; }
    if (run.timeUp()) { run.note('time budget reached; remaining procurements wait for the next run'); break; }
    if (newOnes >= maxNew) { run.note(`new-item cap of ${maxNew} reached; the rest wait for the next run`); break; }
    const details = await samDetails(run, notices[0].id);
    const facts = samFacts(notices, details);
    const p = samPayload(key, notices, facts, false, run.terms);
    if (p.relevance === 'low') { low++; run.counts.low++; continue; }
    newOnes++; run.counts.relevant++;
    await run.upsert(p);
  }
  run.note(`${groups.size} procurements seen; ${low} not relevant to CutCore's services; ${newOnes} new or updated`);
}

// ---------------------------------------------------------------- USAspending.gov: new federal construction awards in Florida
async function runUsaspending(run: Run, cfg: any) {
  const days = cfg.lookback_days ?? 60;
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const minAmount = cfg.min_amount ?? 250_000;
  const maxNew = cfg.max_new_per_run ?? 30;
  const known = new Set<string>();
  for (const t of await tracked('usaspending_awards')) { known.add(t.external_key); (t.alt_keys || []).forEach(k => known.add(k)); }
  let newOnes = 0;
  for (let page = 1; page <= (cfg.max_pages ?? 3); page++) {
    const j = await run.get('https://api.usaspending.gov/api/v2/search/spending_by_award/', 'application/json',
      usaSearchBody(from, to, cfg.naics ?? USA_NAICS, page));
    const rows = (j?.results || []).map(normalizeUsa);
    run.note(`page ${page}: ${rows.length} new Florida construction awards since ${from}`);
    for (const a of rows) {
      if (run.timeUp()) { run.note('time budget reached; remaining awards wait for the next run'); break; }
      run.counts.examined++;
      if ((a.amount ?? 0) < minAmount) { run.counts.low++; continue; }
      const cls = classify([{ field: 'award description', text: a.description, doc: `USAspending award ${a.piid}`, url: `https://www.usaspending.gov/award/${a.id}` }],
        run.terms, { value: a.amount });
      if (cls.relevance === 'low') { run.counts.low++; continue; }
      run.counts.relevant++;
      if (known.has(`usaspending:${a.id}`)) { await run.upsert(usaPayload(a, null, cls, true)); continue; }
      if (newOnes >= maxNew) { run.note(`new-item cap of ${maxNew} reached; the rest wait for the next run`); continue; }
      let detail = null;
      try { detail = await run.get(`https://api.usaspending.gov/api/v2/awards/${encodeURIComponent(a.id)}/`, 'application/json'); }
      catch (e) { run.note(`award ${a.piid} details unavailable: ${(e as Error).message}`); }
      newOnes++;
      await run.upsert(usaPayload(a, detail, cls));
    }
    if (!j?.page_metadata?.hasNext) break;
  }
  run.note(`${newOnes} new awards saved (minimum $${minAmount.toLocaleString()})`);
}

// ---------------------------------------------------------------- City building permits (Socrata open data)
async function runPermits(run: Run, cfg: any, sourceId: string) {
  const days = cfg.lookback_days ?? 45;
  const min = cfg.min_value ?? 500_000;
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const base = cfg.dataset ?? 'https://data.cityoforlando.net/resource/ryhf-m453.json';
  const where = `plan_review_type like 'Commercial%' AND application_type='Building Permit' AND estimated_cost >= ${Number(min)} ` +
    `AND processed_date > '${since}' AND worktype in ('Alteration','Addition','Repair','Demolition','Demo','New')`;
  // Built by hand: the city's firewall rejects the same query when spaces are sent as "+" (URLSearchParams style).
  const qs = `$where=${encodeURIComponent(where)}&$order=${encodeURIComponent('processed_date DESC')}&$limit=${Number(cfg.limit ?? 300)}`;
  const rows = (await run.get(`${base}?${qs}`, 'application/json')) as any[];
  run.note(`${rows.length} commercial permits over $${Number(min).toLocaleString()} since ${since}`);
  const maxNew = cfg.max_new_per_run ?? 40;
  const dataset = cfg.public_url ?? 'https://data.cityoforlando.net/resource/ryhf-m453.json';
  const permits = rows.map(normalizeOrlandoPermit).filter(x => x.number);
  run.counts.examined += permits.length;
  let newOnes = 0;
  for (const group of groupPermits(permits)) {
    const x = [...group].sort((a, b) => (b.value || 0) - (a.value || 0))[0];
    const sections = group.flatMap(g => permitSections(g, `${dataset}?permit_number=${encodeURIComponent(g.number)}`));
    const cls = classify(sections, run.terms, { value: group.reduce((t, g) => t + (g.value || 0), 0) });
    if (cls.relevance === 'low') { run.counts.low += group.length; continue; }
    run.counts.relevant += group.length;
    if (newOnes >= maxNew) { run.note(`new-item cap of ${maxNew} reached; the rest wait for the next run`); break; }
    newOnes++;
    const first = group[0];
    const p = permitPayload({ ...x, number: first.number }, cls, { city: cfg.city ?? 'Orlando', county: cfg.county ?? 'Orange', source_id: sourceId,
      key_prefix: sourceId.split('_')[0], dataset_url: dataset }, group);
    if (group.length > 1) run.note(`${group.length} permits grouped as one lead: ${group.map(g => g.number).join(', ')}`);
    await run.upsert(p);
  }
}

// ---------------------------------------------------------------- FDOT bid tabulations: pay items and quantities for tracked contracts
const BIDTAB_PAGES = [
  'https://www.fdot.gov/contracts/Lettings/Letting-Project-Info.shtm',
  'https://www.fdot.gov/contracts/district-offices/d1/lettings/dist-letting-project-info.shtm',
  'https://www.fdot.gov/contracts/district-offices/d2/lettings/dist-letting-project-info.shtm',
  'https://www.fdot.gov/contracts/district-offices/d3/lettings/dist-letting-project-info.shtm',
  'https://www.fdot.gov/contracts/district-offices/d4/lettings/dist4letting-project-info.shtm',
  'https://www.fdot.gov/contracts/district-offices/d5/lettings/dist-letting-project-info.shtm',
  'https://www.fdot.gov/contracts/district-offices/d6/lettings',
  'https://www.fdot.gov/contracts/district-offices/d7/lettings/dist-letting-project-info.shtm',
];
async function pdfText(run: Run, url: string): Promise<string> {
  if (run.requests >= run.maxRequests) throw new Error(`request cap of ${run.maxRequests} reached for this run`);
  const wait = run.last + run.gapMs - Date.now(); if (wait > 0) await sleep(wait);
  run.last = Date.now(); run.requests++;
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/pdf' }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  const pdf = await getDocumentProxy(buf);
  const { text } = await extractText(pdf, { mergePages: true });
  return Array.isArray(text) ? text.join('\n') : text;
}
async function runBidTabs(run: Run, cfg: any, sourceId: string) {
  const days = cfg.lookback_days ?? 150;
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  // the letting date is the project deadline; published_at is not set for lettings
  const { data: rows, error } = await db.from('projects').select('external_key, deadline, created_at')
    .eq('source_id', 'fdot_lettings').like('external_key', 'fdot:%').is('merged_into', null)
    .or(`deadline.gte.${since},created_at.gte.${since}`);
  if (error) throw new Error(error.message);
  const done = new Set<string>((cfg.done || []) as string[]);
  const want = new Map<string, string>();
  for (const r of rows || []) { const c = String(r.external_key).slice(5).toUpperCase(); if (!done.has(c)) want.set(c, r.external_key); }
  run.note(`${rows?.length || 0} FDOT contracts from the last ${days} days, ${want.size} without a bid tabulation read yet`);
  if (!want.size) return;
  const links = new Map<string, string>();
  for (const page of (cfg.pages ?? BIDTAB_PAGES) as string[]) {
    try { for (const [c, u] of bidTabLinks(await run.get(page))) if (!links.has(c)) links.set(c, u); }
    catch (e) { run.counts.errors++; run.note(`bid tab list ${page} failed: ${(e as Error).message}`); }
  }
  run.counts.fetched = Math.max(run.counts.fetched, links.size ? 1 : 0);
  const todo = [...want.keys()].filter(c => links.has(c));
  run.note(`${links.size} bid tabulations posted on the FDOT pages; ${todo.length} match tracked contracts`);
  const maxPdf = cfg.max_pdfs_per_run ?? 25;
  const newlyDone: string[] = [];
  for (const c of todo.slice(0, maxPdf)) {
    if (run.timeUp()) { run.note('time budget reached; the rest wait for the next run'); break; }
    const url = links.get(c)!;
    try {
      const text = await pdfText(run, url);
      const items = parseBidTabItems(text);
      if (cfg.debug) run.note(`${c} text sample: ${text.replace(/\s+/g, ' ').slice(2400, 3400)}`);
      run.counts.examined++;
      if (!items.length) { run.note(`${c}: no pay items could be read from the tabulation`); newlyDone.push(c); continue; }
      const { payload, matched } = bidTabPayload(want.get(c)!, c, url, text, items, run.terms);
      if (matched.length) run.counts.relevant++; else run.counts.low++;
      run.note(`${c}: ${items.length} pay items, ${matched.length} CutCore items${matched.length ? ': ' + matched.slice(0, 4).map(x => `${x.desc.toLowerCase()} (${fmtQty(x)})`).join('; ') : ''}`);
      const r = await run.upsert(payload);
      if (r) newlyDone.push(c);
      if (r && matched.length) {
        const cr = await db.rpc('refresh_clear_review', { p_key: want.get(c)!, p_note: `the FDOT bid tabulation for ${c} lists ${matched.slice(0, 3).map(x => `${x.desc.toLowerCase()} (${fmtQty(x)})`).join('; ')}.` });
        if (cr.error) run.note(`${c}: review not cleared (${cr.error.message})`); else if (cr.data?.cleared) run.note(`${c}: ${cr.data.cleared} lead(s) cleared from review`);
      }
    } catch (e) { run.counts.errors++; run.note(`${c}: bid tabulation could not be read (${(e as Error).message})`); }
  }
  if (newlyDone.length) {
    const keep = [...done, ...newlyDone].slice(-600);
    await db.from('sources').update({ config: { ...cfg, done: keep } }).eq('id', sourceId);
  }
}

// ---------------------------------------------------------------- Miami-Dade County building permits (county ArcGIS open data)
async function runMiamiDade(run: Run, cfg: any, sourceId: string) {
  const base = cfg.dataset ?? MD_DATASET;
  const days = cfg.lookback_days ?? 30;
  const since = new Date(Date.now() - days * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const fields = 'PermitNumber,MasterPermitNumber,ProcessNumber,PermitType,ApplicationTypeDescription,ProposedUseDescription,DetailDescriptionComments,' +
    'EstimatedValue,ApplicationDate,PermitIssuedDate,FolioNumber,OwnerName,PropertyAddress,ArchitectName,ContractorNumber,ContractorName,' +
    'ContractorAddress,ContractorCity,ContractorState,ContractorZip,ContractorPhone,SquareFootage';
  const q = async (where: string, offset = 0) => {
    const j = await run.get(`${base}/query?where=${encodeURIComponent(where)}&outFields=${fields}&orderByFields=ObjectId&resultOffset=${offset}` +
      `&resultRecordCount=1000&returnGeometry=false&f=json`, 'application/json');
    if (j?.error) throw new Error(j.error.message || 'query failed');
    return { rows: (j.features || []).map((f: any) => f.attributes) as any[], more: !!j.exceededTransferLimit };
  };
  const types = MD_TYPES.map(t => `'${t}'`).join(',');
  const where = `ResidentialCommercial='C' AND PermitType IN ('BLDG','MBLD') AND ApplicationTypeDescription IN (${types}) AND ApplicationDate >= DATE '${since}'`;
  const rows: any[] = [];
  for (let off = 0, i = 0; i < (cfg.max_pages ?? 5); i++, off += 1000) {
    const r = await q(where, off); rows.push(...r.rows);
    if (!r.more || run.timeUp()) break;
  }
  const permits: MdPermit[] = rows.map(normalizeMiamiDadePermit).filter(x => x.number);
  run.counts.examined += permits.length;
  // the builder is on the master permit, often filed before the lookback window
  const have = new Set(permits.map(p => p.number));
  const masters = [...new Set(permits.map(p => p.master).filter((m): m is string => !!m && !have.has(m)))];
  for (let i = 0; i < masters.length && !run.timeUp(); i += 60) {
    const list = masters.slice(i, i + 60).map(m => `'${m.replace(/[^0-9A-Z]/gi, '')}'`).join(',');
    try { permits.push(...(await q(`PermitNumber IN (${list})`)).rows.map(normalizeMiamiDadePermit).filter(x => x.number)); }
    catch (e) { run.note(`master permits could not be read (${(e as Error).message})`); }
  }
  const groups = groupMiamiDade(permits).filter(g => g.some(x => (x.processed || '') >= since));
  const keep = groups.filter(g => miamiDadeWanted(g, cfg));
  await retire(run, groups.filter(g => !miamiDadeWanted(g, cfg)).map(g => `mdc:${g[0].master || g[0].number}`));
  run.note(`${permits.length} commercial building permits since ${since} (with ${masters.length} master permits), ${groups.length} jobs, ${keep.length} kept`);
  keep.sort((a, b) => (mdValue(b) || 0) - (mdValue(a) || 0));
  const maxNew = cfg.max_new_per_run ?? 40;
  let newOnes = 0;
  for (const g of keep) {
    if (run.timeUp()) { run.note('time budget reached; the rest wait for the next run'); break; }
    const cls = classify(miamiDadeSections(g), run.terms, { value: mdValue(g) });
    if (cls.relevance === 'low') { run.counts.low += g.length; continue; }
    run.counts.relevant += g.length;
    if (newOnes >= maxNew) { run.note(`new-item cap of ${maxNew} reached; the rest wait for the next run`); break; }
    const r = await run.upsert(miamiDadePayload(g, cls, { source_id: sourceId }));
    if ((r as any)?.action === 'discovered') newOnes++;
  }
}

// ---------------------------------------------------------------- statewide city and county permits (ArcGIS open data, config-driven)
async function runArcgisPermits(run: Run, cfg: ArcgisPermitConfig & Record<string, any>, sourceId: string, sourceName: string) {
  if (!cfg.layer || !cfg.fields?.number || !cfg.date_field) throw new Error('source config needs layer, fields.number and date_field');
  const days = cfg.lookback_days ?? 30;
  const since = new Date(Date.now() - days * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const where = `${cfg.date_field} >= DATE '${since}'${cfg.where ? ` AND (${cfg.where})` : ''}`;
  const order = cfg.order_field ?? 'OBJECTID';
  const rows: any[] = [];
  let shapes: CountyShape[] | null = null;
  for (let off = 0, i = 0; i < (cfg.max_pages ?? 6); i++, off += 1000) {
    const page_ = cfg.paging === false ? '' : `&resultOffset=${off}&resultRecordCount=1000`;
    const geo = cfg.county_from_point ? '&returnGeometry=true&returnCentroid=true&outSR=4326&maxAllowableOffset=0.01&geometryPrecision=4' : '&returnGeometry=false';
    const j = await run.get(`${cfg.layer}/query?where=${encodeURIComponent(where).replace(/'/g, '%27')}&outFields=*&orderByFields=${encodeURIComponent(order)}` +
      `${page_}${geo}&f=json`, 'application/json');
    if (j?.error) throw new Error(`${cfg.jurisdiction} layer: ${j.error.message || 'query failed'} ${(j.error.details || []).join(' ')}`.trim());
    if (cfg.county_from_point && !shapes) {
      const t = await run.get('https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/1/query?where=STATE%3D%2712%27' +
        '&outFields=NAME&returnGeometry=true&outSR=4326&maxAllowableOffset=0.01&geometryPrecision=3&f=json', 'application/json');
      shapes = countyShapes(t);
      if (shapes.length < 60) throw new Error(`county outlines did not load (${shapes.length} of 67)`);
    }
    const page = (j.features || []).map((f: any) => {
      if (!shapes) return f.attributes;
      const pt = pointOf(f);
      return { ...f.attributes, __county: pt ? countyAt(shapes, pt[0], pt[1]) : null };
    });
    rows.push(...page);
    if (cfg.paging === false || !(j.exceededTransferLimit || page.length === 1000) || run.timeUp()) break;
  }
  const permits: GPermit[] = rows.map(r => normalizeArcgisPermit(r, cfg)).filter(x => x.number && (!cfg.county_from_point || x.county));
  run.counts.examined += permits.length;
  const groups = groupPermitsBy(permits);
  if (cfg.mode === 'early_signal') return earlySignalPermits(run, cfg, sourceId, sourceName, groups, since);
  return savePermitGroups(run, cfg, sourceId, sourceName, groups, `${permits.length} permits since ${since}`);
}

// shared by every permit adapter: commercial and value filters, retire what no longer passes, classify, save
async function savePermitGroups(run: Run, cfg: any, sourceId: string, sourceName: string, groups: GPermit[][], what: string) {
  const keep = groups.filter(g => permitWanted(g, cfg));
  await retire(run, groups.filter(g => !permitWanted(g, cfg)).map(g => `${cfg.prefix}:${g[0].group}`));
  run.note(`${cfg.jurisdiction}: ${what}, ${groups.length} jobs, ${keep.length} pass the commercial and value filters`);
  keep.sort((a, b) => (valueOf(b) || 0) - (valueOf(a) || 0));
  const maxNew = cfg.max_new_per_run ?? 40;
  let newOnes = 0;
  for (const g of keep) {
    if (run.timeUp()) { run.note('time budget reached; the rest wait for the next run'); break; }
    const cls = classify(arcgisSections(g, cfg), run.terms, { value: valueOf(g) });
    if (cls.relevance === 'low') { run.counts.low += g.length; continue; }
    run.counts.relevant += g.length;
    if (newOnes >= maxNew) { run.note(`new-item cap of ${maxNew} reached; the rest wait for the next run`); break; }
    const r = await run.upsert(arcgisPayload(g, cls, { ...cfg, source_id: sourceId, source_name: sourceName }));
    if ((r as any)?.action === 'discovered') newOnes++;
  }
}

// ---------------------------------------------------------------- Tyler EnerGov public portals (config-driven)
async function runEnerGov(run: Run, cfg: EnerGovConfig & Record<string, any>, sourceId: string, sourceName: string) {
  if (!cfg.base || !cfg.tenant_name) throw new Error('source config needs base and tenant_name');
  const days = cfg.lookback_days ?? 10;
  const since = new Date(Date.now() - days * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const H = energovHeaders(cfg), size = cfg.page_size ?? 100;
  const recent: any[] = [];
  let seen = 0;
  for (let page = 1; page <= (cfg.max_pages ?? 20); page++) {
    const j = await run.get(`${cfg.base}/api/energov/search/search`, 'application/json', energovSearchBody(page, size), H);
    if (!j?.Success) throw new Error(`${cfg.jurisdiction} search failed: ${j?.ErrorMessage || 'no result'}`);
    const rows: any[] = j.Result?.EntityResults || [];
    seen += rows.length;
    let older = false;
    for (const e of rows) { const d = e.ApplyDate ? String(e.ApplyDate).slice(0, 10) : null; if (!d || d < since) { older = older || !!d; continue; } recent.push(e); }
    if (older || rows.length < size || run.timeUp()) break;
  }
  run.counts.examined += seen;
  const cands = recent.filter(e => energovCandidate(e, cfg));
  run.note(`${cfg.jurisdiction}: ${recent.length} permit applications since ${since}, ${cands.length} commercial or structural; reading value and contacts for up to ${cfg.max_details ?? 40}`);
  const permits: GPermit[] = [];
  for (const e of cands.slice(0, cfg.max_details ?? 40)) {
    if (run.timeUp()) { run.note('time budget reached; the rest wait for the next run'); break; }
    let d: any = null, c: any[] = [];
    try { d = (await run.get(`${cfg.base}/api/energov/permits/${encodeURIComponent(e.CaseId)}`, 'application/json', undefined, H))?.Result || null; }
    catch (err) { run.note(`${e.CaseNumber}: details not read (${(err as Error).message})`); }
    try { c = (await run.get(`${cfg.base}/api/energov/entity/contacts/search/search`, 'application/json',
      { EntityId: e.CaseId, ModuleId: 1, PageNumber: 1, PageSize: 20, SortField: '', IsSortInDescendingOrder: false }, H))?.Result || []; }
    catch (err) { run.note(`${e.CaseNumber}: contacts not read (${(err as Error).message})`); }
    permits.push(normalizeEnerGov(e, d, c, cfg));
  }
  return savePermitGroups(run, cfg, sourceId, sourceName, groupPermitsBy(permits), `${permits.length} commercial permits read since ${since}`);
}

// ---------------------------------------------------------------- one table out of a large zipped shapefile (range requests, streamed)
async function runZipDbf(run: Run, cfg: ArcgisPermitConfig & Record<string, any>, sourceId: string, sourceName: string) {
  const days = cfg.lookback_days ?? 45;
  const since = new Date(Date.now() - days * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const ranged = async (range: string, timeout = 30000) => {
    const r = await fetch(cfg.url, { headers: { 'User-Agent': UA, Range: `bytes=${range}` }, signal: AbortSignal.timeout(timeout) });
    if (r.status !== 206) throw new Error(`${cfg.agency || cfg.jurisdiction} file: HTTP ${r.status} for a partial download`);
    return r;
  };
  const tailRes = await ranged('-65536');
  const total = Number((tailRes.headers.get('content-range') || '').split('/')[1]);
  const tail = new Uint8Array(await tailRes.arrayBuffer());
  const { cdOffset, cdSize } = zipDirectoryRange(tail, total);
  const cd = new Uint8Array(await (await ranged(`${cdOffset}-${cdOffset + cdSize - 1}`)).arrayBuffer());
  const entries = zipEntries(cd);
  if (cfg.diag_entry) {
    const d = entries.find(e => new RegExp(cfg.diag_entry, 'i').test(e.name));
    run.note('entries: ' + entries.map(e => `${e.name}:${e.method}:${e.compSize}`).join(', '));
    if (d && d.compSize < 200000) {
      const h = new Uint8Array(await (await ranged(`${d.offset}-${d.offset + 29}`)).arrayBuffer());
      const s0 = d.offset + 30 + (h[26] | (h[27] << 8)) + (h[28] | (h[29] << 8));
      const raw = (await ranged(`${s0}-${s0 + d.compSize - 1}`)).body!;
      const txt = await new Response(d.method === 8 ? raw.pipeThrough(new DecompressionStream('deflate-raw')) : raw).text();
      run.note(`${d.name}: ${txt.slice(0, 900)}`);
    }
  }
  const entry = entries.find(e => new RegExp(cfg.entry || '\\.dbf$', 'i').test(e.name));
  if (!entry) throw new Error('no .dbf table in the file');
  const lh = new Uint8Array(await (await ranged(`${entry.offset}-${entry.offset + 29}`)).arrayBuffer());
  const start = entry.offset + 30 + (lh[26] | (lh[27] << 8)) + (lh[28] | (lh[29] << 8));
  const body = (await ranged(`${start}-${start + entry.compSize - 1}`, 100000)).body!;
  const stream = entry.method === 8 ? body.pipeThrough(new DecompressionStream('deflate-raw')) : body;
  const sinceKey = since.replace(/-/g, '');
  let dateField: { offset: number; length: number } | null = null, peek = 0;
  const { header, rows, scanned } = await readDbf(stream, (rec, h) => {
    if (!cfg.date_field) return peek++ < 3;
    if (!dateField) { const f = h.fields.find(x => x.name === cfg.date_field); if (!f) throw new Error(`no ${cfg.date_field} field in the table`); dateField = f; }
    const v = new TextDecoder('latin1').decode(rec.subarray(dateField.offset, dateField.offset + dateField.length)).trim().replace(/-/g, '').slice(0, 8);
    return v >= sinceKey && v <= '29991231';
  });
  run.note(`${cfg.agency || cfg.jurisdiction}: read ${entry.name} (${(entry.compSize / 1e6).toFixed(1)} MB of ${(total / 1e6).toFixed(1)} MB), ${scanned} records, ${rows.length} received since ${since}`);
  if (!cfg.fields?.number) { run.note('fields: ' + header.fields.map(f => `${f.name}:${f.type}${f.length}`).join(', ')); run.note('sample: ' + JSON.stringify(rows.slice(0, 2)).slice(0, 1500)); return; }
  // county from the shape: stream the .shp once, keep the boxes of these records, convert the box centre and look up the county
  if (cfg.county_from_shape && rows.length) {
    const shp = entries.find(e => /\.shp$/i.test(e.name));
    if (!shp) throw new Error('no .shp in the file');
    const sh = new Uint8Array(await (await ranged(`${shp.offset}-${shp.offset + 29}`)).arrayBuffer());
    const s1 = shp.offset + 30 + (sh[26] | (sh[27] << 8)) + (sh[28] | (sh[29] << 8));
    const sb = (await ranged(`${s1}-${s1 + shp.compSize - 1}`, 100000)).body!;
    const boxes = await shpBoxes(shp.method === 8 ? sb.pipeThrough(new DecompressionStream('deflate-raw')) : sb, new Set(rows.map(r => r.__rec as number)));
    const t = await run.get('https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/1/query?where=STATE%3D%2712%27' +
      '&outFields=NAME&returnGeometry=true&outSR=4326&maxAllowableOffset=0.01&geometryPrecision=3&f=json', 'application/json');
    const shapes = countyShapes(t);
    const zone = cfg.state_plane === 'east' ? FL_EAST_FT : FL_WEST_FT;
    let placed = 0;
    for (const r of rows) {
      const b = boxes.get(r.__rec as number);
      if (!b) continue;
      const [lon, lat] = tmToLonLat((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, zone);
      r.__county = countyAt(shapes, lon, lat);
      if (r.__county) placed++;
    }
    run.note(`placed ${placed} of ${rows.length} in a county from the site outline`);
  }
  const permits: GPermit[] = rows.map(r => normalizeArcgisPermit(r, cfg)).filter(x => x.number && (!cfg.county_from_shape || x.county));
  run.counts.examined += permits.length;
  return earlySignalPermits(run, cfg, sourceId, sourceName, groupPermitsBy(permits), since);
}
async function earlySignalPermits(run: Run, cfg: ArcgisPermitConfig & Record<string, any>, sourceId: string, sourceName: string, groups: GPermit[][], since: string) {
  const keep = groups.filter(erpWanted);
  await retire(run, groups.filter(g => !erpWanted(g)).map(g => `${cfg.prefix}:${g[0].group}`));
  run.note(`${cfg.agency || cfg.jurisdiction}: ${groups.length} site permits received since ${since}, ${keep.length} kept (mitigation banks, exemptions, docks and transfers left out)`);
  const maxNew = cfg.max_new_per_run ?? 60;
  let n = 0;
  const notPool: string[] = [];
  for (const g of keep) {
    if (run.timeUp()) { run.note('time budget reached; the rest wait for the next run'); break; }
    if (n >= maxNew) { run.note(`${maxNew} new records saved; the rest wait for the next run`); break; }
    const cls = classify(erpSections(g, cfg), run.terms);
    if (cls.excluded) { run.counts.low++; continue; }
    if (cls.relevance === 'high' || cls.relevance === 'potential') run.counts.relevant++;
    const pay = erpPayload(g, cls, { ...cfg, source_id: sourceId, source_name: sourceName });
    if (!pay.opportunity) notPool.push(pay.external_key as string);
    const r = await run.upsert(pay);
    if ((r as any)?.action === 'discovered') n++;
  }
  await retire(run, notPool, true);
}

// ---------------------------------------------------------------- early signals: planning, development cases, land sales
async function runOrlandoPlanning(run: Run, cfg: any, sourceId: string) {
  const days = cfg.lookback_days ?? 60;
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const base = cfg.dataset ?? 'https://data.cityoforlando.net/resource/bhxy-4rji.json';
  const where = `last_action_date > '${since}' AND application_description not in ('Variances','Street Name Change','Abandonment')`;
  const qs = `$where=${encodeURIComponent(where)}&$order=${encodeURIComponent('last_action_date DESC')}&$limit=${Number(cfg.limit ?? 400)}`;
  const rows = (await run.get(`${base}?${qs}`, 'application/json')) as any[];
  const apps = rows.map(normalizeOrlandoPlanning);
  run.counts.examined += apps.length;
  const keep = apps.filter(planningWanted);
  await retire(run, apps.filter(a => a.number && !planningWanted(a)).map(a => `orlplan:${a.number}`));
  run.note(`${rows.length} planning applications with activity since ${since}; ${keep.length} describe commercial, institutional or multi-family building work`);
  const maxNew = cfg.max_new_per_run ?? 60;
  let n = 0;
  const notPool: string[] = [];
  for (const a of keep) {
    if (run.timeUp()) { run.note('time budget reached; the rest wait for the next run'); break; }
    if (n >= maxNew) { run.note(`${maxNew} new records saved; the rest wait for the next run`); break; }
    const url = `${base}?application_number=${encodeURIComponent(a.number)}`;
    const cls = classify(planningSections(a, url), run.terms);
    if (cls.excluded) { run.counts.low++; continue; }
    if (cls.relevance === 'high' || cls.relevance === 'potential') run.counts.relevant++;
    const pay = planningPayload(a, cls, { source_id: sourceId, dataset_url: base });
    if (!pay.opportunity) notPool.push(pay.external_key as string);
    const r = await run.upsert(pay);
    if (r?.action === 'discovered') n++;
  }
  await retire(run, notPool, true);
}

async function runCountyCases(run: Run, cfg: any, sourceId: string) {
  const base = cfg.service ?? 'https://ocgis4.ocfl.net/arcgis/rest/services/Public_Notification/MapServer';
  // This county service fails on some field combinations (and on paging and date fields), so fields are fetched in
  // small groups, one field at a time when a group fails, and joined on the case number.
  const groups = [['FOLDERTYPE', 'FOLDERNAME', 'APPLICANT'], ['FOLDERDESCRIPTION', 'ACREAGE', 'PARCELID_STR'], ['PROPOSED_ZONING', 'COMMUNITY_MEETING', 'BCC_MEETING'],
    ['USERNAME', 'USERPHONE', 'EMAILADDRESS', 'REFERENCEFILE']];
  const page = cfg.public_url ?? 'https://fasttrack.ocfl.net/OnlineServices/DevelopmentCases.aspx';
  // The server also fails at random ("Failed to execute query."): a different field each day. A single field is
  // asked up to three times, with a pause, before it counts as missing.
  const q = async (layer: number, fields: string[], tries = 1) => {
    for (let i = 1; ; i++) {
      const j = await run.get(`${base}/${layer}/query?where=1%3D1&outFields=FOLDERRSN,${fields.join(',')}&returnGeometry=false&f=json`, 'application/json');
      if (!j?.error) return (j.features || []).map((f: any) => f.attributes) as any[];
      if (i >= tries) throw new Error(j.error.message || 'query failed');
      await new Promise(r => setTimeout(r, 1500 * i));
    }
  };
  let failedFields = 0;
  const notPool: string[] = [];
  for (const layer of (cfg.layers ?? [0, 2]) as number[]) {
    const byId = new Map<string, any>();
    const merge = (rows: any[]) => rows.forEach(r => { const k = String(r.FOLDERRSN); byId.set(k, { ...(byId.get(k) || {}), ...r }); });
    for (const g of groups) {
      try { merge(await q(layer, g)); }
      catch {
        for (const f of g) {
          try { merge(await q(layer, [f], 3)); }
          catch (e) { failedFields++; run.note(`layer ${layer}: field ${f} could not be read (${(e as Error).message})`); }
        }
      }
    }
    const cases = [...byId.values()].map(normalizeCountyCase).filter(c => c.type || c.name);
    run.counts.examined += cases.length;
    const keep = cases.filter(countyCaseWanted);
    await retire(run, cases.filter(c => c.id && !countyCaseWanted(c)).map(c => `occase:${c.id}`));
    run.note(`layer ${layer}: ${cases.length} cases on public notice, ${keep.length} kept`);
    for (const c of keep) {
      const cls = classify([{ field: 'case description', text: `${c.name}. ${c.description}`, doc: `Orange County case ${c.reference || c.id}`, url: page }], run.terms);
      if (cls.excluded) { run.counts.low++; continue; }
      if (cls.relevance === 'high' || cls.relevance === 'potential') run.counts.relevant++;
      const pay = countyCasePayload(c, cls, { source_id: sourceId, url: page });
      if (!pay.opportunity) notPool.push(pay.external_key as string);
      await run.upsert(pay);
    }
  }
  await retire(run, notPool, true);
  // the case name, type and description are essential; a missing contact field only makes the run partial
  if (failedFields) { run.counts.errors++; run.counts.fetched = Math.max(run.counts.fetched, 1); }
}

async function runLandSales(run: Run, cfg: any, sourceId: string) {
  const days = cfg.lookback_days ?? 75;   // the appraiser posts sales a few weeks after they close
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const minPrice = Number(cfg.min_price ?? 1_500_000);
  const base = cfg.layer ?? 'https://ocgis4.ocfl.net/arcgis/rest/services/AGOL_Open_Data/MapServer/56';
  const where = `SALE_DATE >= DATE '${since}' AND SALE_ADJ_VALUE >= ${minPrice}`;
  const fields = 'PARCEL,NAME1,NAME2,ADD1,ADD2,ADD3,SALE_DATE,SALE_ADJ_VALUE,DOR_CODE,ACREAGE,ZONING_CODE,SITUS,CITY_SITUS,AYB,GROSS_AREA,TOTAL_MKT';
  const rows: any[] = [];
  for (let offset = 0; offset < 4000; offset += 1000) {
    const j = await run.get(`${base}/query?where=${encodeURIComponent(where)}&outFields=${fields}&returnGeometry=false&orderByFields=OBJECTID&resultOffset=${offset}&resultRecordCount=1000&f=json`, 'application/json');
    if (j?.error) throw new Error(j.error.message || 'query failed');
    rows.push(...(j.features || []).map((f: any) => f.attributes));
    if (!j.exceededTransferLimit && (j.features || []).length < 1000) break;
  }
  const sales = rows.map(normalizeSale).filter(s => s.parcel && s.date);
  run.counts.examined += sales.length;
  const all = groupSales(sales);
  const groups = all.filter(g => saleWanted(g, cfg));
  await retire(run, all.filter(g => !saleWanted(g, cfg)).flatMap(g => g.map(x => `ocsale:${x.parcel}:${x.date}`)));
  const latest = sales.reduce((m, s) => s.date > m ? s.date : m, '');
  run.note(`${sales.length} sales of $${minPrice.toLocaleString()}+ since ${since} (latest posted sale ${latest || 'none'}); ${groups.length} are land or commercial buildings bought by companies`);
  const maxNew = cfg.max_new_per_run ?? 60;
  let n = 0;
  for (const g of groups.sort((a, b) => b[0].price - a[0].price)) {
    if (run.timeUp() || n >= maxNew) { run.note(`${n} new sales saved; the rest wait for the next run`); break; }
    run.counts.relevant++;
    const r = await run.upsert(salePayload(g, { source_id: sourceId }));
    if (r?.action === 'discovered') n++;
  }
}

// Records a source sent earlier that the current filters reject (homeowner work, small jobs) leave Early signals;
// a lead made from one is archived only if nobody has worked it.
async function retire(run: Run, keys: string[], keepSignal = false) {
  if (!keys.length) return;
  const { data, error } = await db.rpc('refresh_retire_signals', { p_keys: keys, p_keep_signal: keepSignal });
  if (error) { run.note(`could not retire filtered records: ${error.message}`); return; }
  if (!keepSignal && data?.retired) run.note(`${data.retired} earlier record(s) no longer pass the filters and left Early signals (${data.archived_leads} untouched lead(s) archived)`);
  if (keepSignal && data?.archived_leads) run.note(`${data.archived_leads} untouched lead(s) taken out of Available: the record stays on Early signals but is not pool-worthy`);
}

async function loadTerms(run: Run) {
  const { data, error } = await db.rpc('discovery_terms');
  if (error || !Array.isArray(data) || !data.length) { run.note(`using built-in search terms (${error?.message || 'none saved'})`); return; }
  run.terms = data as Term[];
}

// ---------------------------------------------------------------- orchestration
// A worker is stopped 150 seconds after it starts (WallClockTime), whatever it is doing. A request that lands in a
// worker that is already busy inherits that clock, so each run gets only the time the worker has left.
const WORKER_BOOT = Date.now();
const WORKER_WALL_MS = Number(Deno.env.get('WORKER_WALL_MS') || 150000);
const workerLeftMs = () => WORKER_WALL_MS - (Date.now() - WORKER_BOOT) - 15000;   // 15 s to save the results

async function runSource(source: string, trigger: string, user: string | null, attempt = 1) {
  const { data: src } = await db.from('sources').select('*').eq('id', source).single();
  if (!src || !src.enabled) return { source, skipped: 'disabled or unknown' };
  if (trigger !== 'manual' && workerLeftMs() < 60000) {
    // too little time left in this worker: back in line (a fresh worker takes it), without using one of its tries
    await db.rpc('refresh_defer', { p_source: source });
    return { source, deferred: true };
  }
  const { data: runId, error } = await db.rpc('refresh_start_run', { p_source: source, p_trigger: trigger, p_user: user, p_attempt: attempt });
  if (error) throw new Error(error.message);
  const cfg = src.config || {};
  const budget = Math.min(cfg.time_budget_ms ?? 110000, Math.max(30000, workerLeftMs()));
  const run = new Run(runId, source === 'fdot_lettings' ? (cfg.gap_ms ?? 1500) : (cfg.gap_ms ?? 900), cfg.max_requests ?? 160, budget);
  run.note(`start ${source} (${trigger}, attempt ${attempt}${budget < (cfg.time_budget_ms ?? 110000) ? `, ${Math.round(budget / 1000)} s left in this worker` : ''})`);
  await loadTerms(run);
  let status = 'success', err: string | null = null;
  try {
    if (source === 'fdot_lettings') await runFdot(run, cfg);
    else if (source === 'sam_gov') await runSam(run, cfg);
    else if (source === 'usaspending_awards') await runUsaspending(run, cfg);
    else if (cfg.adapter === 'arcgis') await runArcgisPermits(run, cfg, source, src.name);
    else if (cfg.adapter === 'energov') await runEnerGov(run, cfg, source, src.name);
    else if (cfg.adapter === 'zipdbf') await runZipDbf(run, cfg, source, src.name);
    else if (source === 'miamidade_permits') await runMiamiDade(run, cfg, source);
    else if (source === 'fdot_bidtabs') await runBidTabs(run, cfg, source);
    else if (source.endsWith('_permits')) await runPermits(run, cfg, source);
    else if (source === 'orlando_planning') await runOrlandoPlanning(run, cfg, source);
    else if (source === 'orange_dev_cases') await runCountyCases(run, cfg, source);
    else if (source === 'orange_land_sales') await runLandSales(run, cfg, source);
    else throw new Error('no automated job for this source');
    if (run.counts.errors > 0) status = run.counts.fetched > 0 ? 'partial' : 'failed';
    if (status === 'failed') err = run.log.filter(l => /failed/.test(l)).slice(-1)[0] || 'every request failed';
  } catch (e) {
    status = 'failed'; err = (e as Error).message; run.note(`stopped: ${err}`);
  }
  run.note(`done: ${status} ${JSON.stringify(run.counts)}`);
  await db.rpc('refresh_finish_run', { p_run: runId, p_status: status, p_counts: run.counts, p_log: run.log, p_error: err });
  return { source, run_id: runId, status, counts: run.counts, error: err };
}

async function authorize(req: Request): Promise<{ ok: boolean; user: string | null; why?: string }> {
  const secret = req.headers.get('x-cron-secret');
  if (secret) {
    // the scheduler's secret lives in the database vault (or optionally in the CRON_SECRET env var)
    if (CRON_SECRET && secret === CRON_SECRET) return { ok: true, user: null };
    const { data } = await db.rpc('check_cron_secret', { p_secret: secret });
    return data === true ? { ok: true, user: null } : { ok: false, user: null, why: 'Scheduler secret not accepted.' };
  }
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return { ok: false, user: null, why: 'Sign in as a manager to run a refresh.' };
  const { data: { user } } = await db.auth.getUser(token);
  if (!user) return { ok: false, user: null, why: 'Session expired. Sign in again.' };
  const { data: p } = await db.from('profiles').select('role, active').eq('id', user.id).single();
  if (!p?.active || p.role !== 'manager') return { ok: false, user: null, why: 'Only managers can run refreshes.' };
  return { ok: true, user: user.id };
}

// ---------------------------------------------------------------- missed-opportunity check: read one record and classify it
// Managers paste a SAM.gov notice, a USAspending award or an Orlando permit. Nothing is saved unless they choose Import.
// ---------------------------------------------------------------- re-check projects against their own source
// Used for imported or stale leads: re-reads the SAM.gov notice behind each project and saves the facts through the normal
// refresh path, keyed to the existing project, so curated text and sales work stay as they are. Never creates a lead.
async function verifyProjects(ids: string[], user: string | null) {
  const { data: rows, error } = await db.from('projects').select('id, external_key, source_url, winner_name, title').in('id', ids.slice(0, 80));
  if (error) throw new Error(error.message);
  const { data: runId, error: e2 } = await db.rpc('refresh_start_run', { p_source: 'sam_gov', p_trigger: user ? 'manual' : 'schedule', p_user: user, p_attempt: 1 });
  if (e2) throw new Error(e2.message);
  const run = new Run(runId as number, 700, 120, Math.min(140000, Math.max(30000, workerLeftMs())));
  run.note(`re-check ${rows?.length || 0} projects against their source`);
  await loadTerms(run);
  const out: any[] = [];
  for (const r of rows || []) {
    if (run.timeUp()) { run.note('time budget reached'); break; }
    const sam = String(r.source_url || '').match(/sam\.gov\/(?:opp|workspace\/contract\/opp)\/([0-9a-f]{32})/i);
    if (!sam) { out.push({ id: r.id, result: 'no_reader', url: r.source_url }); continue; }
    try {
      const det = await run.get(`https://sam.gov/api/prod/opps/v2/opportunities/${sam[1].toLowerCase()}`, 'application/hal+json');
      const n = normalizeDetails(det);
      if (!n) { out.push({ id: r.id, result: 'not_found' }); run.note(`${r.external_key}: SAM.gov did not return the notice`); continue; }
      const facts = samFacts([n], det);
      const p = samPayload(n.sol || sam[1], [n], facts, true, run.terms);
      p.alt_keys = [...((p.alt_keys as string[]) || []), r.external_key];
      const awardee = (p.winner as any)?.name;
      if (r.winner_name && p.winner) delete p.winner;             // the project already names its contractor; do not open a second lead
      const res: any = await run.upsert(p);
      out.push({ id: r.id, result: res ? 'verified' : 'save_failed', stage: facts.stage, awardee: awardee || null, relevance: p.relevance,
        evidence: ((p.evidence as any[]) || []).map(e => `${e.term} (${e.confidence})`), changes: res?.material || [] });
      run.note(`${r.external_key}: ${res ? 'verified' : 'save failed'}; ${facts.stage}${awardee ? `, awardee ${awardee}` : ''}; relevance ${p.relevance}; ` +
        `evidence: ${((p.evidence as any[]) || []).map(e => e.term).join(', ') || 'none'}`);
    } catch (e) { out.push({ id: r.id, result: 'error', error: (e as Error).message }); }
  }
  await db.rpc('refresh_finish_run', { p_run: runId, p_status: run.counts.errors ? 'partial' : 'success', p_counts: run.counts, p_log: run.log, p_error: null });
  return { run_id: runId, results: out };
}

async function probe(input: string, doImport: boolean, user: string) {
  const run = new Run(0, 300, 12, 60000);
  await loadTerms(run);
  const skip: string[] = [];
  let source = '', p: Record<string, unknown> | null = null;
  const sam = input.match(/sam\.gov\/.*?([0-9a-f]{32})/i) || (/^[0-9a-f]{32}$/i.test(input.trim()) ? [input, input.trim()] : null);
  const usa = input.match(/usaspending\.gov\/award\/([^/?#\s]+)/i);
  const permit = input.match(/\b([A-Z]{3}\d{4}-\d{3,6})\b/i);
  if (sam) {
    source = 'sam_gov';
    const det = await run.get(`https://sam.gov/api/prod/opps/v2/opportunities/${sam[1].toLowerCase()}`, 'application/hal+json');
    const n = normalizeDetails(det);
    if (!n) throw new Error('SAM.gov did not return that notice');
    const facts = samFacts([n], det);
    p = samPayload(n.sol || sam[1], [n], facts, false, run.terms);
    const st = det?.data2?.placeOfPerformance?.state?.code;
    if (st && st !== 'FL') skip.push(`Place of performance is ${st}, not Florida; the search only asks for Florida work`);
    if (!n.active) skip.push('The notice is archived; the search only asks for active notices');
  } else if (usa) {
    source = 'usaspending_awards';
    const d = await run.get(`https://api.usaspending.gov/api/v2/awards/${encodeURIComponent(decodeURIComponent(usa[1]))}/`, 'application/json');
    const a = { id: d.generated_unique_award_id || usa[1], piid: d.piid || '', recipient: d.recipient?.recipient_name || '', amount: d.total_obligation ?? null,
      description: d.description || '', start: d.date_signed || null, agency: d.awarding_agency?.toptier_agency?.name || '', subAgency: d.awarding_agency?.subtier_agency?.name || '',
      zip: d.place_of_performance?.zip5 || null, naics: d.latest_transaction_contract_data?.naics || null };
    const cls = classify([{ field: 'award description', text: a.description, doc: `USAspending award ${a.piid}`, url: input }], run.terms, { value: a.amount });
    p = usaPayload(a, d, cls);
    if (d.place_of_performance?.state_code && d.place_of_performance.state_code !== 'FL') skip.push(`Performed in ${d.place_of_performance.state_code}, not Florida`);
    if (a.naics && !USA_NAICS.includes(String(a.naics))) skip.push(`NAICS ${a.naics} is not one of the construction codes searched`);
    if ((a.amount ?? 0) < 250000) skip.push('Below the $250,000 minimum');
    if (a.start && Date.parse(a.start) < Date.now() - 60 * 86400000) skip.push('Signed more than 60 days before the search window');
  } else if (permit) {
    source = 'orlando_permits';
    const rows = await run.get(`https://data.cityoforlando.net/resource/ryhf-m453.json?permit_number=${encodeURIComponent(permit[1].toUpperCase())}`, 'application/json');
    if (!rows?.length) throw new Error('The City of Orlando dataset has no permit with that number');
    const x = normalizeOrlandoPermit(rows[0]);
    const cls = classify(permitSections(x, ''), run.terms, { value: x.value });
    p = permitPayload(x, cls, { city: 'Orlando', county: 'Orange', source_id: source, key_prefix: 'orlando', dataset_url: 'https://data.cityoforlando.net/resource/ryhf-m453.json' });
    if (!/^Commercial/i.test(String(rows[0].plan_review_type || ''))) skip.push('Not a commercial permit');
    if ((x.value ?? 0) < 500000) skip.push('Valuation under the $500,000 minimum');
    if (!/^(Alteration|Addition|Repair|Demo|Demolition|New)/i.test(x.worktype)) skip.push(`Work type "${x.worktype}" is not searched`);
  } else {
    throw new Error('Paste a SAM.gov notice link, a USAspending award link, or an Orlando permit number (like BLD2026-12345)');
  }
  if (p.relevance === 'low') skip.push('Classified as not relevant: ' + p.review_reason);
  const out: Record<string, unknown> = { ok: true, source, title: p.title || p.status_text, relevance: p.relevance, reason: p.review_reason,
    evidence: p.evidence, services: p.services_likely, region: p.region, county: p.county, would_skip: skip };
  if (doImport) {
    if (p.relevance === 'low' || skip.length) { p.relevance = 'review'; }
    p.review_reason = 'Added from a missed-opportunity check' + (skip.length ? ` (the collector skipped it: ${skip.join('; ')})` : '');
    const { data: runId, error } = await db.rpc('refresh_start_run', { p_source: source, p_trigger: 'manual', p_user: user, p_attempt: 1 });
    if (error) throw new Error(error.message);
    const r = new Run(runId as number, 300, 5);
    await r.upsert(p);
    await db.rpc('refresh_finish_run', { p_run: runId, p_status: 'success', p_counts: r.counts, p_log: ['imported from a missed-opportunity check: ' + input] });
    out.imported = true; out.project_key = p.external_key;
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  const auth = await authorize(req);
  if (!auth.ok) return json({ error: auth.why }, 403);
  let body: any = {};
  try { body = await req.json(); } catch { /* empty body */ }
  const source = String(body.source || 'all');
  const trigger = auth.user ? 'manual' : (body.trigger === 'retry' ? 'retry' : 'schedule');
  if (source === 'probe') {
    if (!auth.user) return json({ error: 'manager_only' }, 403);
    try { return json(await probe(String(body.url || ''), !!body.import, auth.user)); }
    catch (e) { return json({ ok: false, error: (e as Error).message }); }
  }
  // Many sources in one worker run it out of CPU, which kills every run in it. "all" and "retry_failed" go to the
  // database queue, which starts sources two at a time, each in its own request.
  if (source === 'all' || source === 'retry_failed') {
    const ids = source === 'all'
      ? ((await db.from('sources').select('id').eq('kind', 'automated').eq('enabled', true).order('id')).data || []).map((r: any) => r.id as string)
      : null;
    const { data, error } = await db.rpc('refresh_enqueue', { p_sources: ids, p_reason: source === 'all' ? (auth.user ? 'manual' : 'schedule') : 'retry' });
    return error ? json({ error: error.message }, 500) : json(data, 202);
  }
  const work = (async () => {
    if (source === 'verify') return verifyProjects((body.projects || []).map(String), auth.user);
    if (source === 'maintenance') return db.rpc('daily_maintenance');
    return [await runSource(source, trigger, auth.user)];
  })();
  // Answer right away; the run keeps going in the background and its progress shows in Sources and refreshes.
  // @ts-ignore EdgeRuntime is provided by Supabase
  if (typeof EdgeRuntime !== 'undefined' && !body.wait) { EdgeRuntime.waitUntil(work); return json({ started: source }, 202); }
  return json(await work);
});
