// Pure parsing and mapping helpers for the refresh job (no Deno or network APIs, so they can be unit tested).
import { DEFAULT_TERMS, SVC, type Term } from './terms.ts';

export const REGION_BY_COUNTY: Record<string, string> = {};
// Six sales regions covering all 67 counties (same table as public.fl_counties).
export const REGIONS: Record<string, string[]> = {
  'Central FL': ['Orange', 'Osceola', 'Seminole', 'Lake', 'Volusia', 'Brevard', 'Polk', 'Sumter', 'Marion', 'Flagler'],
  'Tampa Bay': ['Hillsborough', 'Pinellas', 'Pasco', 'Hernando', 'Citrus', 'Manatee', 'Sarasota'],
  'Northeast FL': ['Duval', 'St. Johns', 'Clay', 'Nassau', 'Baker', 'Putnam', 'Alachua', 'Columbia', 'Union', 'Bradford', 'Levy', 'Gilchrist',
    'Suwannee', 'Hamilton', 'Lafayette', 'Dixie'],
  'Southwest FL': ['Lee', 'Collier', 'Charlotte', 'Hendry', 'Glades', 'DeSoto', 'Highlands', 'Hardee'],
  'Southeast FL': ['Miami-Dade', 'Broward', 'Palm Beach', 'Monroe', 'Martin', 'St. Lucie', 'Indian River', 'Okeechobee'],
  'Panhandle': ['Escambia', 'Santa Rosa', 'Okaloosa', 'Walton', 'Bay', 'Holmes', 'Washington', 'Jackson', 'Calhoun', 'Gulf', 'Liberty',
    'Franklin', 'Gadsden', 'Leon', 'Wakulla', 'Jefferson', 'Madison', 'Taylor'],
};
const R = REGIONS;
for (const [region, counties] of Object.entries(R)) for (const c of counties) REGION_BY_COUNTY[c.toUpperCase()] = region;

// Cities that federal and state notices name, mapped to their county.
const CITY_LIST = `Orlando,Winter Park,Apopka,Ocoee,Winter Garden,Maitland,Lake Buena Vista,Bay Lake:Orange|Kissimmee,St. Cloud,Saint Cloud,Celebration:Osceola|Sanford,Altamonte Springs,Oviedo,Lake Mary,Longwood,Casselberry,Winter Springs:Seminole|Clermont,Leesburg,Tavares,Eustis,Mount Dora,Groveland:Lake|Daytona Beach,DeLand,Deland,Deltona,Ormond Beach,Port Orange,New Smyrna Beach:Volusia|Melbourne,Palm Bay,Titusville,Cocoa,Cocoa Beach,Cape Canaveral,Merritt Island,Patrick SFB,Patrick AFB,Patrick Space Force Base,Kennedy Space Center,Rockledge,Satellite Beach,Viera:Brevard|Lakeland,Winter Haven,Bartow,Haines City,Lake Wales,Davenport,Auburndale:Polk|The Villages,Bushnell,Wildwood:Sumter|Ocala:Marion|Palm Coast,Bunnell:Flagler|Tampa,Brandon,Plant City,Temple Terrace,Riverview,MacDill AFB,Ruskin:Hillsborough|St. Petersburg,Saint Petersburg,St Petersburg,Clearwater,Largo,Pinellas Park,Dunedin,Tarpon Springs,Oldsmar:Pinellas|New Port Richey,Zephyrhills,Dade City,Wesley Chapel,Land O Lakes:Pasco|Brooksville,Spring Hill:Hernando|Inverness,Crystal River:Citrus|Bradenton,Palmetto:Manatee|Sarasota,Venice,North Port:Sarasota|Jacksonville,Jacksonville Beach,Atlantic Beach,Mayport,Neptune Beach:Duval|St. Augustine,Saint Augustine,St Augustine,Ponte Vedra Beach,Ponte Vedra:St. Johns|Orange Park,Green Cove Springs,Fleming Island:Clay|Fernandina Beach,Yulee:Nassau|Gainesville:Alachua|Lake City:Columbia|Palatka:Putnam|Starke:Bradford|Macclenny:Baker|Live Oak:Suwannee|Chiefland:Levy|Fort Myers,Ft. Myers,Cape Coral,Bonita Springs,Lehigh Acres,Estero:Lee|Naples,Marco Island,Immokalee:Collier|Punta Gorda,Port Charlotte:Charlotte|Sebring,Avon Park:Highlands|Arcadia:DeSoto|Wauchula:Hardee|Clewiston,LaBelle:Hendry|Moore Haven:Glades|Miami,Hialeah,Miami Beach,Homestead,Doral,Coral Gables,North Miami,Miami Gardens,Kendall:Miami-Dade|Fort Lauderdale,Ft. Lauderdale,Ft Lauderdale,Hollywood,Pembroke Pines,Pompano Beach,Coral Springs,Davie,Plantation,Sunrise,Miramar,Deerfield Beach,Dania Beach:Broward|West Palm Beach,Boca Raton,Delray Beach,Boynton Beach,Jupiter,Palm Beach Gardens,Riviera Beach,Wellington,Belle Glade:Palm Beach|Key West,Marathon,Key Largo:Monroe|Stuart:Martin|Port St. Lucie,Port Saint Lucie,Port St Lucie,Fort Pierce,Ft. Pierce,Ft Pierce:St. Lucie|Vero Beach,Sebastian:Indian River|Okeechobee:Okeechobee|Pensacola:Escambia|Milton,Navarre,Gulf Breeze:Santa Rosa|Fort Walton Beach,Destin,Crestview,Eglin AFB,Hurlburt Field,Niceville:Okaloosa|Panama City,Panama City Beach,Tyndall AFB,Lynn Haven:Bay|Tallahassee:Leon|Quincy:Gadsden|Marianna:Jackson|Chipley:Washington|DeFuniak Springs,Santa Rosa Beach:Walton|Apalachicola:Franklin|Port St. Joe:Gulf|Perry:Taylor|Monticello:Jefferson|Crawfordville:Wakulla`;
export const CITY_COUNTY: Record<string, string> = {};
for (const grp of CITY_LIST.split('|')) { const [cities, county] = grp.split(':'); for (const c of cities.split(',')) CITY_COUNTY[c.trim().toUpperCase()] = county; }
export function countyForCity(city?: string | null): string | null {
  return city ? CITY_COUNTY[city.trim().toUpperCase().replace(/\s+/g, ' ')] || null : null;
}

export function countyName(raw: string): string {
  const s = (raw || '').trim().toUpperCase().replace(/ COUNTY$/, '').replace(/^SAINT /, 'ST. ');
  const fix: Record<string, string> = { 'MIAMI DADE': 'Miami-Dade', 'DADE': 'Miami-Dade', 'ST JOHNS': 'St. Johns', 'ST. JOHNS': 'St. Johns',
    'ST LUCIE': 'St. Lucie', 'ST. LUCIE': 'St. Lucie', 'DESOTO': 'DeSoto', 'DE SOTO': 'DeSoto' };
  if (fix[s]) return fix[s];
  return s.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
}
export function regionForCounty(c: string): string {
  return REGION_BY_COUNTY[countyName(c).toUpperCase()] || 'Unknown';
}
// First three digits of a Florida ZIP code -> sales region.
export function regionForZip(zip?: string | null): string {
  const z = parseInt(String(zip || '').slice(0, 3), 10);
  if (!z) return 'Unknown';
  if ([321, 327, 328, 329, 338, 344, 347].includes(z)) return 'Central FL';   // 321 = Daytona Beach / Palm Coast
  if ([335, 336, 337, 342, 346].includes(z)) return 'Tampa Bay';
  if ([320, 322, 326].includes(z)) return 'Northeast FL';
  if ([339, 341].includes(z)) return 'Southwest FL';
  if ([330, 331, 332, 333, 334, 349].includes(z)) return 'Southeast FL';
  if ([323, 324, 325].includes(z)) return 'Panhandle';
  return 'Unknown';
}

const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
export const stripTags = (s: string) => decode((s || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const titleCase = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, c => c.toUpperCase()).replace(/\b(Llc|Inc|Jv|Co|Ii|Iii|Usa)\b/g, m => m.toUpperCase());

// ---------------------------------------------------------------- FDOT letting results
export const FDOT_DISTRICTS = ['99', '01', '02', '03', '04', '05', '06', '07', '08'];
export const FDOT_BASE = 'https://bidletting.fdot.gov';
export const fdotDistrictName = (d: string) => d === '99' ? 'FDOT Central Office' : d === '08' ? "Florida's Turnpike Enterprise" : `FDOT District ${parseInt(d, 10)}`;

export interface Letting { id: string; date: string; iso: string; url: string }
export function parseFdotList(html: string): Letting[] {
  const out: Letting[] = [];
  const re = /<div id="([A-Z0-9]{2}\d{6})">\s*<a id="(\d{1,2}\/\d{1,2}\/\d{4})"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const [mo, d, y] = m[2].split('/').map(Number);
    out.push({ id: m[1], date: m[2], iso: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      url: `${FDOT_BASE}/LettingResults/DisplayPreliminaryReport?id=${m[1]}&lettingDate=${m[2]}` });
  }
  return out;
}

export interface FdotContract { contract: string; finProject: string | null; county: string; bidders: { name: string; amount: number | null; rank: number }[] }
export interface FdotReport { complete: boolean; status: string; lettingDate: string | null; contracts: FdotContract[] }
export function parseFdotReport(html: string): FdotReport {
  const status = (html.match(/class="resultsComplete">([^<]+)</) || [])[1]?.trim() || '';
  const lettingDate = (html.match(/PRELIMINARY\s+(\d{1,2}\/\d{1,2}\/\d{4})\s+LETTING/i) || [])[1] || null;
  const contracts: FdotContract[] = [];
  const blocks = html.split(/<div id="contractHeader"/).slice(1);
  for (const b of blocks) {
    const field = (label: string) => {
      const m = b.match(new RegExp(`<span>${label}:</span>\\s*([^<]*)<`, 'i'));
      return m ? decode(m[1]).trim() : '';
    };
    const contract = field('Contract No');
    if (!contract) continue;
    const bidders: FdotContract['bidders'] = [];
    const re = /<div class="vendorName">\s*([^<]+?)\s*<\/div>[\s\S]*?<div class="bidTotal">\s*([^<]*)<\/div>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(b))) {
      const name = decode(m[1]).trim();
      if (/CONTRACTOR'?S NAME/i.test(name)) continue;
      const amt = parseFloat(m[2].replace(/[$,\s]/g, ''));
      bidders.push({ name, amount: isFinite(amt) ? amt : null, rank: 0 });
    }
    bidders.sort((a, z) => (a.amount ?? Infinity) - (z.amount ?? Infinity)).forEach((x, i) => x.rank = i + 1);
    contracts.push({ contract: contract.toUpperCase(), finProject: field('Fin Prj No') || null, county: field('County'), bidders });
  }
  const complete = /complete/i.test(status) && contracts.some(c => c.bidders.length > 0);
  return { complete, status, lettingDate, contracts };
}

export function fdotPayload(c: FdotContract, letting: Letting, district: string, tracked: boolean) {
  const low = c.bidders[0];
  const county = countyName(c.county);
  const money = (n: number | null | undefined) => n == null ? '' : '$' + Math.round(n).toLocaleString('en-US');
  const status = `Preliminary results ${letting.date}: ${c.bidders.length} bid${c.bidders.length === 1 ? '' : 's'}` +
    (low ? `; apparent low bid ${money(low.amount)} by ${titleCase(low.name)}` : '') + '. Not an award until FDOT posts it.';
  const p: Record<string, unknown> = {
    external_key: `fdot:${c.contract.replace(/-R0$/, '')}`,
    source_id: 'fdot_lettings',
    solicitation_no: c.contract,
    status_text: status,
    source_url: letting.url,
    source_name: 'FDOT letting results',
    bidders: c.bidders.map(b => ({ name: titleCase(b.name), amount: b.amount, rank: b.rank })),
  };
  if (low) p.winner = { name: titleCase(low.name), amount: low.amount, status: 'low_bidder', as_of: letting.iso, source_url: letting.url };
  if (c.finProject) p.alt_keys = [`fpn:${c.finProject.replace(/[^0-9]/g, '')}`];
  if (!tracked) {
    const statewide = /DIST|ST-?WIDE/i.test(c.county);
    Object.assign(p, {
      title: `FDOT contract ${c.contract}, ${statewide ? 'district-wide' : county + ' County'}`,
      short_title: `FDOT ${c.contract} (${statewide ? 'district-wide' : county})`,
      owner_name: fdotDistrictName(district), level: 'FDOT', county: statewide ? null : county, region: regionForCounty(county),
      location_text: statewide ? 'District-wide' : `${county} County`, stage: low ? 'low_bidder' : 'bid_closed',
      deadline: `${letting.iso}T10:30:00-05:00`, category: 'Transportation & infrastructure',
      size_note: low ? `Low bid ${money(low.amount)}${c.finProject ? '; FPN ' + c.finProject : ''}` : null,
      source_summary: 'FDOT preliminary letting results list bidders and amounts only. Open the letting notice for the work description.',
      services_likely: [], relevance: 'review', relevance_score: 1,
      evidence: [{ term: 'FDOT road/bridge construction contract', kind: 'indicator', confidence: 'inferred', field: 'letting results',
        doc: 'FDOT preliminary letting results', url: letting.url, services: ['Slab sawing', 'Curb sawing', 'Breaking & removal'],
        snippet: 'Letting results give no work description. Pavement, curb and sidewalk sawcutting and removal are common on FDOT contracts but are not confirmed here.' }],
      review_reason: 'FDOT letting result with no work description: open the letting notice, confirm concrete work, then publish',
    });
  }
  return p;
}

// ---------------------------------------------------------------- SAM.gov
export const SAM_SEARCH = 'https://sam.gov/api/prod/sgs/v1/search/';
export interface SamNotice {
  id: string; title: string; type: string; sol: string | null; originalSol: string | null; active: boolean; canceled: boolean;
  published: string | null; modified: string | null; deadline: string | null; agency: string; office: string; officeState: string | null;
  awardee: string | null; awardAmount: number | null; snippet: string; parent: string | null; awardNumber?: string | null;
}
export function normalizeSgs(r: any): SamNotice {
  const org = (r.organizationHierarchy || []) as any[];
  const snippet = stripTags((r.descriptions || [])[0]?.content || '');
  const orig = snippet.match(/Original Solicitation Number:\s*([A-Z0-9-]+)/i);
  return {
    id: r._id, title: (r.title || '').trim(), type: r.type?.value || '', sol: r.solicitationNumber || null,
    originalSol: orig ? orig[1] : null, active: !!r.isActive, canceled: !!r.isCanceled,
    published: r.publishDate || null, modified: r.modifiedDate || null,
    deadline: r.responseDateActual || r.responseDate || null,
    agency: org.filter(o => o.level <= 3).map(o => o.name).join(' / '),
    office: org.length ? org[org.length - 1].name : '', officeState: org.length ? org[org.length - 1].address?.state || null : null,
    awardee: r.award?.awardee?.name || null, awardAmount: null, snippet, parent: r.parentNoticeId || null,
    awardNumber: r.award?.number || null,
  };
}
// Official API (api.sam.gov, needs a free key) mapped to the same shape.
export function normalizeOfficial(r: any): SamNotice {
  return {
    id: r.noticeId, title: (r.title || '').trim(), type: r.type || r.baseType || '', sol: r.solicitationNumber || null, originalSol: null,
    active: r.active === 'Yes', canceled: /cancel/i.test(r.type || '') || /cancel/i.test(r.archiveType || ''),
    published: r.postedDate || null, modified: r.postedDate || null, deadline: r.responseDeadLine || null,
    agency: (r.fullParentPathName || '').split('.').slice(0, 3).join(' / '), office: (r.fullParentPathName || '').split('.').pop() || '',
    officeState: r.officeAddress?.state || null, awardee: r.award?.awardee?.name || null,
    awardAmount: r.award?.amount ? Number(r.award.amount) : null, snippet: r.description && !/^https?:/.test(r.description) ? stripTags(r.description).slice(0, 1500) : '', parent: null,
    awardNumber: r.award?.number || null,
  };
}

const STRONG = /\b(demoli\w*|concrete|slab|pavement|paving|apron|taxiway|taxilane|runway|sidewalk|curb|bridge|culvert|foundation|seawall|bulkhead|wharf|pier|dock|renovat\w*|alteration|repair (and|&) (replace|alter)\w*|construct(ion)?|design[- ]build|matoc|satoc|idiq construction|structural|spall\w*|ada (upgrade|improvement)|lift station|sewer|water main|storm ?water|drainage|parking (garage|structure|lot)|elevator moderni[sz]ation|hangar|dormitory|barracks|facility (renovation|repair|upgrade))\b/i;
const EXCLUDE = /\b(janitorial|custodial|mowing|lawn|grounds maintenance|landscap\w*|software|license|it services|medical (supplies|equipment)|pharma\w*|food|catering|laundry|uniform|consult\w*|training|travel|vehicle|fuel|pest control|guard services|security services|furniture|printing|staffing|telecommunications|network equipment|laptop|computer|ammunition|aircraft parts|spare parts|repair parts|a-?e services|architect[- ]engineer|engineering services|survey(ing)? services|environmental (services|consulting)|hvac maintenance|elevator maintenance)\b/i;
export function relevance(text: string): 'high' | 'low' | 'skip' {
  if (EXCLUDE.test(text) && !/\b(demoli|concrete|paving|pavement|renovat)/i.test(text)) return 'skip';
  if (STRONG.test(text)) return /\b(demoli|concrete|slab|pavement|paving|sidewalk|curb|bridge|renovat|spall|seawall|apron|taxiway|runway|foundation|culvert|parking)/i.test(text) ? 'high' : 'low';
  return 'skip';
}

const SERVICE_HINTS: [RegExp, string][] = [
  [/demoli|remov|tear ?down|abatement/i, 'Breaking & removal'], [/renovat|alteration|retrofit|elevator|tie-?in|utility|sewer|water|drain|lift station/i, 'Core drilling'],
  [/renovat|alteration|slab|floor|elevator|existing/i, 'GPR scanning'], [/bridge|wall|barrier|seawall|structural|wharf|pier/i, 'Wall sawing'],
  [/slab|pavement|paving|apron|taxiway|runway|sidewalk|parking|road/i, 'Slab sawing'], [/bridge|pier|wharf|massive|dam|weir/i, 'Wire sawing'],
  [/curb|sidewalk|ada/i, 'Curb sawing'], [/grind|trip hazard|sidewalk/i, 'Diamond grinding'],
];
export function likelyServices(text: string): string[] {
  const out = new Set<string>();
  for (const [re, s] of SERVICE_HINTS) if (re.test(text)) out.add(s);
  return [...out];
}

// Group notices that belong to one procurement (same solicitation, or an award that names it).
export function groupNotices(list: SamNotice[]): Map<string, SamNotice[]> {
  const g = new Map<string, SamNotice[]>();
  for (const n of list) {
    const key = (n.type === 'Award Notice' && n.originalSol ? n.originalSol : n.sol || n.id).toUpperCase().replace(/[^A-Z0-9-]/g, '');
    if (!g.has(key)) g.set(key, []);
    g.get(key)!.push(n);
  }
  for (const v of g.values()) v.sort((a, b) => String(b.published).localeCompare(String(a.published)));
  return g;
}

// Facts for one procurement from all of its notices.
export function samFacts(notices: SamNotice[], details?: any) {
  const latest = notices[0];
  const award = notices.find(n => n.type === 'Award Notice' && n.awardee);
  const solNotice = notices.find(n => /solicitation/i.test(n.type) && !/pre/i.test(n.type));
  const anyCanceled = notices.some(n => n.canceled) && latest.canceled;
  // newest dated notice wins: amendments that extend a deadline are often posted as Special Notices.
  // Once a solicitation exists, pre-solicitation and sources-sought response dates no longer count.
  const dated = notices.filter(n => n.deadline && !(solNotice && /presolicitation|sources sought/i.test(n.type)));
  const deadline = dated[0]?.deadline || null;
  let stage = 'upcoming';
  if (anyCanceled) stage = 'cancelled';
  else if (award) stage = 'awarded';
  else if (solNotice) stage = deadline && new Date(deadline) > new Date() ? 'bidding' : 'bid_closed';
  else if (notices.some(n => /sources sought|presolicitation|special notice/i.test(n.type))) stage = 'upcoming';
  const text = notices.map(n => `${n.title} ${n.snippet}`).join(' ');
  const pop = details?.data2?.placeOfPerformance || details?.placeOfPerformance || {};
  const zip = pop.zip || null;
  const city = pop.city?.name || null;
  const pocs = ((details?.data2?.pointOfContact || details?.pointOfContact || []) as any[])
    .map(c => ({ name: c.fullName || null, title: c.title || null, email: c.email || null, phone: c.phone || null }))
    .filter(c => c.name || c.email || c.phone);
  const description = stripTags((details?.description || [])[0]?.body || '').slice(0, 4000);
  const cityName = city ? titleCase(city) : null;
  return {
    stage, deadline, award, latest, solNotice, text, city: cityName, zip, region: regionForZip(zip), pocs, description,
    county: countyForCity(cityName),
    setAside: details?.data2?.solicitation?.setAside || details?.typeOfSetAsideDescription || null,
  };
}

// ---------------------------------------------------------------- classification
// Every discovered record is checked against CutCore's service vocabulary (public.service_terms).
//   high      = the text names CutCore work (documented scope)         -> goes to the pool
//   potential = project type that usually needs CutCore (score >= 2)    -> goes to the pool, marked "inferred"
//   review    = weak or unclear signal (score 1)                       -> manager review queue
//   low       = nothing relevant, or not construction                  -> not added
export interface Section { field: string; text: string | null | undefined; doc?: string; url?: string; page?: number | null }
export interface Evidence { term: string; kind: string; confidence: 'documented' | 'inferred'; field: string; doc?: string; url?: string; page?: number | null; snippet: string; services: string[] }
export interface Classification { relevance: 'high' | 'potential' | 'review' | 'low'; score: number; services: string[]; evidence: Evidence[]; category: string | null; reason: string; excluded: boolean }

const compiled = new WeakMap<Term[], { t: Term; re: RegExp }[]>();
function compile(terms: Term[]) {
  let c = compiled.get(terms);
  if (!c) {
    c = [];
    for (const t of terms) { try { c.push({ t, re: new RegExp(`\\b(?:${t.pattern})`, 'i') }); } catch { /* a bad pattern typed in Settings is skipped */ } }
    compiled.set(terms, c);
  }
  return c;
}
function snippetAround(text: string, idx: number, len: number) {
  const a = Math.max(0, idx - 90), b = Math.min(text.length, idx + len + 110);
  return (a > 0 ? '…' : '') + text.slice(a, b).replace(/\s+/g, ' ').trim() + (b < text.length ? '…' : '');
}
export function classify(sections: Section[], terms: Term[] = DEFAULT_TERMS, opts: { value?: number | null } = {}): Classification {
  const evidence: Evidence[] = [];
  const seen = new Set<string>();
  let score = 0, direct = 0, excluded = false;
  const cats = new Map<string, number>();
  const services = new Set<string>();
  for (const { t, re } of compile(terms)) {
    for (const s of sections) {
      const text = (s.text || '').toString().replace(/\s+/g, ' ');
      if (!text) continue;
      const m = re.exec(text);
      if (!m) continue;
      if (t.kind === 'exclude') { excluded = true; break; }
      if (t.category) cats.set(t.category, (cats.get(t.category) || 0) + (t.kind === 'category' ? 1 : 2));
      if (t.kind === 'category') break;
      if (t.kind === 'negative') { if (!seen.has(t.label)) { seen.add(t.label); score += t.weight; } break; }
      if (seen.has(t.label)) break;
      seen.add(t.label);
      if (t.kind === 'direct') { direct++; score += t.weight; } else score += t.weight;
      t.services.forEach(x => services.add(x));
      evidence.push({ term: t.label, kind: t.kind, confidence: t.kind === 'direct' ? 'documented' : 'inferred', field: s.field, doc: s.doc, url: s.url,
        page: s.page ?? null, snippet: snippetAround(text, m.index, m[0].length), services: t.services });
      break;
    }
  }
  const category = [...cats.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  let relevance: Classification['relevance'];
  let reason: string;
  if (direct > 0) {
    relevance = 'high';
    reason = 'Source names CutCore work: ' + evidence.filter(e => e.confidence === 'documented').map(e => e.term).join(', ');
  } else if (excluded) {
    relevance = 'low'; reason = 'Not construction work';
  } else if (score >= 2) {
    relevance = 'potential';
    reason = 'Inferred from the project type: ' + evidence.map(e => e.term).join(', ') + ' (not confirmed in the source)';
  } else if (score >= 1 || ((opts.value ?? 0) >= 20_000_000 && score >= 0 && evidence.length + cats.size > 0)) {
    relevance = 'review';
    reason = evidence.length ? 'Weak signal: ' + evidence.map(e => e.term).join(', ') + '. Check the scope before publishing'
      : 'Large construction project with no scope described. Check the scope before publishing';
  } else {
    relevance = 'low'; reason = evidence.length ? 'Signals outweighed by unrelated scope' : 'No cutting, coring, scanning or removal signals';
  }
  return { relevance, score, services: [...services], evidence: evidence.slice(0, 12), category, reason, excluded };
}

// What a salesperson should do next, from the verified project stage and the route.
export function nextActionFor(stage: string, route: string, opts: { company?: string | null; services?: string[]; deadline?: string | null } = {}) {
  const svc = (opts.services || []).slice(0, 3).join(', ').toLowerCase() || 'cutting, coring, scanning and removal';
  const who = opts.company ? titleCase(opts.company) : 'the contractor';
  const due = opts.deadline ? ` before ${new Date(opts.deadline).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' })}` : '';
  if (stage === 'cancelled') return 'Cancelled by the owner. Confirm, then archive.';
  if (route === 'bid_direct') return `Get the bid package, price the ${svc} scope and submit CutCore's bid${due}.`;
  if (['planning', 'design', 'upcoming'].includes(stage)) return `Early stage: note the procurement timeline and introduce CutCore (${svc}) to the owner's team and likely bidders.`;
  if (stage === 'bidding') return `Find who is bidding (plan holders, pre-bid sign-in) and send them CutCore pricing for ${svc}${due}.`;
  if (stage === 'bid_closed') return 'Bids closed: check the bid tabulation or award notice, then call the winner.';
  if (stage === 'low_bidder') return `Call ${who}'s estimator or PM: apparent low bidder (award not final). Offer ${svc}.`;
  if (['intent_to_award', 'awarded'].includes(stage)) return `Call ${who}'s estimator or PM about ${svc} on this job; subs are being lined up.`;
  if (['permitting', 'preconstruction'].includes(stage)) return `Call ${who} (contractor of record) about ${svc} before work starts.`;
  if (stage === 'under_construction') return `Work is underway: call ${who}'s superintendent or PM about remaining ${svc}.`;
  return `Confirm the scope and the builder, then offer ${svc}.`;
}

// ---------------------------------------------------------------- SAM.gov
export const SAM_TYPE: Record<string, string> = { o: 'Solicitation', k: 'Combined Synopsis/Solicitation', p: 'Presolicitation', r: 'Sources Sought',
  s: 'Special Notice', a: 'Award Notice', i: 'Intent to Bundle Requirements', u: 'Justification', g: 'Sale of Surplus Property' };
// One notice read by its notice id (used when a notice has no solicitation number, so it cannot be searched by number).
export function normalizeDetails(j: any): SamNotice | null {
  if (!j?.data2) return null;
  const d2 = j.data2;
  return {
    id: j.id || j.opportunityId, title: (d2.title || '').trim(), type: SAM_TYPE[d2.type] || d2.type || '', sol: d2.solicitationNumber || null,
    originalSol: null, active: j.archived !== true && j.archived !== 'true', canceled: j.cancelled === true || j.cancelled === 'true',
    published: j.postedDate || null, modified: j.modifiedDate || null, deadline: d2.solicitation?.deadlines?.response || null,
    agency: '', office: '', officeState: null, awardee: d2.award?.awardee?.name || null,
    awardAmount: d2.award?.amount ? Number(d2.award.amount) : null, snippet: stripTags((j.description || [])[0]?.body || '').slice(0, 1500),
    parent: null, awardNumber: d2.award?.number || null,
  };
}
export const isNoticeId = (s?: string | null) => !!s && /^[0-9a-f]{32}$/i.test(s.replace(/[^0-9a-z]/gi, ''));
// Page through a search until a short page or the page cap.
export function morePages(got: number, size: number, page: number, maxPages: number, total?: number | null) {
  if (got < size) return false;
  if (total != null && (page + 1) * size >= total) return false;
  return page + 1 < maxPages;
}

export function samPayload(key: string, notices: SamNotice[], facts: ReturnType<typeof samFacts>, tracked: boolean, terms: Term[] = DEFAULT_TERMS) {
  const n = facts.latest;
  const realSol = [facts.solNotice?.sol, n.type === 'Award Notice' ? n.originalSol : n.sol, key].find(x => x && !isNoticeId(x)) || null;
  const awardNos = notices.map(x => x.awardNumber).filter(Boolean) as string[];
  const p: Record<string, unknown> = {
    external_key: `sam:${n.id}`,
    alt_keys: [...notices.map(x => `sam:${x.id}`), ...awardNos.map(a => `piid:${a.toUpperCase().replace(/[^A-Z0-9]/g, '')}`)],
    source_id: 'sam_gov',
    status_text: `${n.type} posted ${n.published ? new Date(n.published).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' }) : ''}` +
      (n.canceled ? ' (cancelled)' : ''),
    source_url: `https://sam.gov/opp/${n.id}/view`,
    source_name: 'SAM.gov',
    stage: facts.stage,
  };
  if (realSol) p.solicitation_no = realSol;
  if (facts.deadline) { p.deadline = facts.deadline; p.deadline_is_date = false; }
  if (facts.pocs.length) p.pocs = facts.pocs;
  if (facts.award) p.winner = { name: titleCase(facts.award.awardee!), amount: facts.award.awardAmount, status: 'awarded',
    as_of: (facts.award.published || '').slice(0, 10) || null, source_url: `https://sam.gov/opp/${facts.award.id}/view` };
  const url = `https://sam.gov/opp/${n.id}/view`;
  const cls = classify([
    { field: 'title', text: notices.map(x => x.title).join(' | '), doc: 'SAM.gov notice title', url },
    { field: 'description', text: facts.description || notices.map(x => x.snippet).filter(Boolean).join(' '), doc: `SAM.gov ${n.type || 'notice'} description`, url },
  ], terms, { value: facts.award?.awardAmount ?? null });
  Object.assign(p, { relevance: cls.relevance, relevance_score: cls.score, evidence: cls.evidence, category: cls.category, review_reason: cls.reason });
  if (facts.zip) p.zip = String(facts.zip).slice(0, 5);
  const earliest = notices[notices.length - 1];
  if (!tracked) {
    Object.assign(p, {
      title: n.title, short_title: n.title.length > 60 ? n.title.slice(0, 57) + '...' : n.title,
      owner_name: n.agency, level: 'Federal', city: facts.city, county: facts.county, region: facts.region,
      location_text: facts.city ? `${facts.city}, FL` : 'Florida (place of performance)',
      published_at: (earliest.published || '').slice(0, 10) || null,
      set_aside: facts.setAside,
      source_summary: (facts.description || notices.map(x => x.snippet).filter(Boolean)[0] || '').slice(0, 600) || null,
      services_likely: cls.services.length ? cls.services : likelyServices(facts.text),
    });
    if (!facts.award) {
      // CutCore bids directly only when the notice itself is for CutCore's kind of work (e.g. "Concrete coring services").
      const titleDirect = cls.evidence.some(e => e.confidence === 'documented' && e.field === 'title');
      const approach = facts.stage === 'bidding' ? (titleDirect ? 'bid_direct' : 'quote_bidders') : facts.stage === 'bid_closed' ? 'track_award' : 'watch';
      p.opportunity = {
        kind: 'gov_bid', approach, title: n.title,
        next_action: nextActionFor(facts.stage, approach, { services: cls.services, deadline: facts.deadline }),
        services: cls.services.length ? cls.services : likelyServices(facts.text),
      };
    }
  }
  return p;
}

// ---------------------------------------------------------------- USAspending.gov (federal contract awards = named prime contractors)
export const USA_NAICS = ['236210', '236220', '237110', '237120', '237310', '237990', '238110', '238190', '238910', '238990'];
export function usaSearchBody(from: string, to: string, naics: string[], page: number, limit = 100) {
  return {
    filters: { time_period: [{ start_date: from, end_date: to, date_type: 'new_awards_only' }], award_type_codes: ['A', 'B', 'C', 'D'],
      place_of_performance_locations: [{ country: 'USA', state: 'FL' }], naics_codes: { require: naics } },
    fields: ['Award ID', 'Recipient Name', 'Award Amount', 'Description', 'Start Date', 'Awarding Agency', 'Awarding Sub Agency',
      'Place of Performance City Code', 'Place of Performance Zip5', 'NAICS', 'generated_internal_id'],
    page, limit, sort: 'Award Amount', order: 'desc', subawards: false,
  };
}
export interface UsaAward { id: string; piid: string; recipient: string; amount: number | null; description: string; start: string | null;
  agency: string; subAgency: string; zip: string | null; naics: string | null }
export function normalizeUsa(r: any): UsaAward {
  return { id: r.generated_internal_id, piid: r['Award ID'], recipient: r['Recipient Name'] || '', amount: r['Award Amount'] ?? null,
    description: (r.Description || '').replace(/\s+/g, ' ').trim(), start: r['Start Date'] || null, agency: r['Awarding Agency'] || '',
    subAgency: r['Awarding Sub Agency'] || '', zip: r['Place of Performance Zip5'] || null, naics: r.NAICS?.code || r.NAICS || null };
}
const sentence = (s: string) => s.toLowerCase().replace(/(^|[.!?]\s+)([a-z])/g, (_m, a, b) => a + b.toUpperCase())
  .replace(/\b(u\.?s\.?|va|ksc|nasa|faa|cbp|usace|ada|hvac|fl|afb|sfb|nas|mcs|vamc|ir|pet|mri|atct|rtr)\b/gi, m => m.toUpperCase());
export function usaPayload(a: UsaAward, detail: any, cls: Classification, minimal = false) {
  const pop = detail?.place_of_performance || {};
  const county = pop.county_name ? countyName(pop.county_name) : null;
  const zip = pop.zip5 || a.zip;
  const city = pop.city_name ? titleCase(pop.city_name) : null;
  const sol = detail?.latest_transaction_contract_data?.solicitation_identifier || null;
  const signed = detail?.date_signed || a.start;
  const desc = (detail?.description || a.description || '').replace(/\s+/g, ' ').trim();
  const title = sentence(desc).replace(/\s+/g, ' ').slice(0, 140) || `Federal construction award ${a.piid}`;
  const url = `https://www.usaspending.gov/award/${a.id}`;
  const p: Record<string, unknown> = {
    external_key: `usaspending:${a.id}`, alt_keys: [`piid:${a.piid.toUpperCase().replace(/[^A-Z0-9]/g, '')}`],
    source_id: 'usaspending_awards', source_url: url, source_name: 'USAspending.gov',
    status_text: `Contract awarded ${signed ? new Date(signed + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : ''} to ${titleCase(a.recipient)} (award ${a.piid})`,
    stage: 'awarded',
    winner: { name: titleCase(a.recipient), amount: a.amount, status: 'awarded', as_of: signed, source_url: url },
    relevance: cls.relevance, relevance_score: cls.score, evidence: cls.evidence, category: cls.category || CAT_FED, review_reason: cls.reason,
  };
  if (sol) p.solicitation_no = sol;
  if (!minimal) Object.assign(p, {
    title, short_title: title.length > 60 ? title.slice(0, 57) + '...' : title,
    owner_name: [a.agency, a.subAgency].filter((x, i, arr) => x && arr.indexOf(x) === i).join(' / '), level: 'Federal',
    city, county, zip, region: county ? regionForCounty(county) : regionForZip(zip),
    location_text: city ? `${city}, FL` : county ? `${county} County` : 'Florida', project_value: a.amount,
    value_label: a.amount ? `$${Math.round(a.amount).toLocaleString('en-US')} award` : null,
    published_at: signed, source_summary: desc.slice(0, 600),
    size_note: detail?.period_of_performance?.end_date ? `Performance period to ${detail.period_of_performance.end_date}` : null,
    services_likely: cls.services,
  });
  return p;
}
const CAT_FED = 'Institutional & government';

// ---------------------------------------------------------------- building permits (Socrata open data)
export interface Permit { number: string; worktype: string; appType: string; address: string; owner: string; contractor: string; phone: string | null;
  contractorAddress: string | null; value: number | null; status: string; processed: string | null; issued: string | null; project: string; sqft: number | null;
  provider?: string | null }
export function normalizeOrlandoPermit(r: any): Permit {
  const clean = (s: any) => String(s ?? '').replace(/\s+/g, ' ').trim();
  return {
    number: clean(r.permit_number), worktype: clean(r.worktype), appType: clean(r.application_type), address: clean(r.permit_address),
    owner: clean(r.property_owner_name || r.parcel_owner_name), contractor: clean(r.contractor_name || r.contractor),
    phone: clean(r.contractor_phone_number) || null, contractorAddress: clean(r.contractor_address) || null,
    value: r.estimated_cost != null && isFinite(Number(r.estimated_cost)) ? Number(r.estimated_cost) : null,
    status: clean(r.application_status), processed: r.processed_date ? String(r.processed_date).slice(0, 10) : null,
    issued: r.issue_permit_date ? String(r.issue_permit_date).slice(0, 10) : null, project: clean(r.project_name),
    sqft: r.square_footage && Number(r.square_footage) > 0 ? Number(r.square_footage) : null,
    provider: clean(r.private_provider_company_name) || null,
  };
}
// Permit names carry review-track codes ("Spc:", "Pp -", "Pexp:"); they mean nothing to a salesperson.
export const cleanPermitName = (s: string) => {
  let t = (s || '').trim();
  for (let i = 0; i < 3; i++) t = t.replace(/^(?:spc|pp|pexp(?:pl)?|omd|pl)\b\s*[:\-]?\s*/i, '');
  return t.trim();
};
// The contractor field sometimes holds the private inspection firm or "TBD" instead of the builder.
export function builderOf(x: Permit): string | null {
  const c = (x.contractor || '').trim();
  if (!c || /^(?:tbd|n\/?a|none|owner|owner builder|unknown)$/i.test(c)) return null;
  if (x.provider && c.toUpperCase().replace(/[^A-Z]/g, '') === x.provider.toUpperCase().replace(/[^A-Z]/g, '')) return null;
  if (/\b(?:engineer\w*|inspect\w*|testing|professional solutions|consult\w*|expedit\w*|permit(?:ting)? services)\b/i.test(c)) return null;
  return c;
}
// One lead per builder per owner (or per address when the owner is unknown): a program filed as several permits
// (four restroom permits at one terminal, two buildings on one site) is one sales conversation, not four leads.
export function groupPermits(list: Permit[]): Permit[][] {
  const key = (x: Permit) => [(builderOf(x) || 'no builder').toUpperCase().replace(/[^A-Z0-9]/g, ''),
    (x.owner && x.owner.length > 3 ? x.owner : x.address).toUpperCase().replace(/[^A-Z0-9]/g, '')].join('|');
  const g = new Map<string, Permit[]>();
  for (const x of list) { const k = key(x); if (!g.has(k)) g.set(k, []); g.get(k)!.push(x); }
  return [...g.values()].map(v => v.sort((a, b) => a.number.localeCompare(b.number)));
}
export function permitSections(x: Permit, url: string): Section[] {
  const work = /^alt/i.test(x.worktype) ? 'Commercial alteration' : /^add/i.test(x.worktype) ? 'Commercial building addition'
    : /^demo/i.test(x.worktype) ? 'Commercial demolition' : /^repair/i.test(x.worktype) ? 'Commercial structural repair'
    : /^new/i.test(x.worktype) ? ((x.value ?? 0) >= 5_000_000 ? 'Large new building' : 'New building') : x.worktype;
  return [
    { field: 'permit work type', text: work, doc: `City of Orlando permit ${x.number}`, url },
    { field: 'project name', text: x.project, doc: `City of Orlando permit ${x.number}`, url },
    { field: 'property owner', text: x.owner, doc: `City of Orlando permit ${x.number}`, url },
  ];
}
export function permitPayload(x: Permit, cls: Classification, cfg: { city: string; county: string; source_id: string; key_prefix: string; dataset_url: string }, group: Permit[] = [x]) {
  const url = `${cfg.dataset_url}?permit_number=${encodeURIComponent(x.number)}`;
  const total = group.reduce((t, g) => t + (g.value || 0), 0) || x.value;
  const more = group.length > 1 ? ` (${group.length} permits)` : '';
  const stage = x.issued ? 'preconstruction' : 'permitting';
  const work = /^alt/i.test(x.worktype) ? 'alteration' : /^add/i.test(x.worktype) ? 'addition' : /^demo/i.test(x.worktype) ? 'demolition'
    : /^repair/i.test(x.worktype) ? 'repair' : 'new building';
  const pname = cleanPermitName(x.project);
  const name = pname ? titleCase(pname) : `Commercial ${work}, ${titleCase(x.address)}`;
  const money = total ? `$${Math.round(total).toLocaleString('en-US')}` : null;
  const title = `${name}${pname ? ` (${work}, ${titleCase(x.address)})` : ''}${more}`.slice(0, 160);
  const builder = builderOf(x);
  const company = builder ? titleCase(builder.replace(/\s*\(.*$/, '')) : null;
  return {
    external_key: `${cfg.key_prefix}:${x.number}`, alt_keys: group.slice(1).map(g => `${cfg.key_prefix}:${g.number}`),
    source_id: cfg.source_id, source_url: url, source_name: `City of ${cfg.city} permit data`,
    solicitation_no: null, title, short_title: title.length > 60 ? title.slice(0, 57) + '...' : title,
    owner_name: x.owner ? titleCase(x.owner) : null, level: 'Private', city: cfg.city, county: cfg.county, region: regionForCounty(cfg.county),
    location_text: `${titleCase(x.address)}, ${cfg.city}`, stage,
    status_text: group.length > 1 ? `${group.length} commercial permits: ${group.map(g => `${g.number} (${g.status || 'filed'})`).join(', ')}`.slice(0, 400)
      : `Commercial ${work} permit ${x.number}: ${x.status || 'filed'}${x.processed ? `, applied ${x.processed}` : ''}${x.issued ? `, issued ${x.issued}` : ''}`,
    project_value: total, value_label: money ? `${money} permit valuation${more}` : null, published_at: x.processed,
    size_note: x.sqft ? `${x.sqft.toLocaleString('en-US')} sq ft` : null,
    source_summary: `Permit ${group.map(g => g.number).join(', ')} (${x.appType}, ${x.worktype}) at ${titleCase(x.address)}. Contractor of record: ${company || (x.contractor ? `not a builder (${titleCase(x.contractor)})` : 'not listed')}.`,
    services_likely: cls.services, relevance: cls.relevance, relevance_score: cls.score, evidence: cls.evidence,
    category: cls.category, review_reason: cls.reason,
    pocs: company && x.phone ? [{ name: company, title: 'Permit contractor of record', phone: x.phone, email: null }] : [],
    opportunity: company ? {
      kind: 'private_project', approach: 'approach_prime', title: `${company} — ${name}`.slice(0, 200),
      company_name: company, company_phone: x.phone, company_address: x.contractorAddress,
      next_action: nextActionFor(stage, 'approach_prime', { company, services: cls.services }),
      services: cls.services,
    } : {
      kind: 'private_project', approach: 'approach_developer', title: name,
      next_action: 'No builder named on the permit: call the owner or the permit applicant to find out who is building it.', services: cls.services,
    },
  };
}

// ---------------------------------------------------------------- FDOT bid tabulations (pay items and quantities)
// Districts and Central Office post a bid tabulation PDF for each contract a week or two after the letting. Its pay items
// state the work in FDOT's own words with quantities, so a removal or sawing item is documented scope, not inferred.
export interface BidItem { line: string; item: string; desc: string; qty: number | null; unit: string | null; lumpSum?: boolean }
export const bidTabContract = (url: string) => {
  const m = decodeURIComponent(url).match(/\/([A-Za-z]\d[A-Za-z0-9]{3})(?:-r\d+)?-?bid-?tabs?\.pdf/i);
  return m ? m[1].toUpperCase() : null;
};
export function bidTabLinks(html: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of html.matchAll(/href="([^"]+?\.pdf[^"]*)"/gi)) {
    const url = m[1].replace(/&amp;/g, '&');
    const c = bidTabContract(url);
    if (c && !out.has(c)) out.set(c, url.startsWith('http') ? url : `https://www.fdot.gov${url.startsWith('/') ? '' : '/'}${url}`);
  }
  return out;
}
const UNITS = 'SY|LF|CY|EA|LS|SF|TN|GM|CF|DA|AC|MB|LB|GA|HR|MO|NM|CM|ED|FD|PI|LO|WK|PH|ME|YR|PM|KF|MG|CD';
export function parseBidTabItems(text: string): BidItem[] {
  const t = text.replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const start = /(?:^|[\s|])(\d{4})(?:\s+\|?\s*|\|\s*)(0\d{3}(?:\d{1,6})?(?![.,\d])(?:\s\d{1,7}(?![.,\d])){0,3})\s/g;
  const hits = [...t.matchAll(start)];
  const seen = new Map<string, BidItem>();
  hits.forEach((h, i) => {
    const chunk = t.slice(h.index! + h[0].length, i + 1 < hits.length ? hits[i + 1].index : h.index! + h[0].length + 400).slice(0, 400);
    const q = chunk.match(/\(?((?:\d{1,3}(?:,\d{3})+|\d+)\.\d{3})\)?(?!\d)/);
    const u = chunk.match(new RegExp(`(?:^|[\\s|(])(${UNITS})(?:\\s*\\(LS\\))?(?=[\\s|]|$)`));
    const desc = chunk.split(/\s(?:\d{1,3}(?:,\d{3})*\.\d{2,5})(?!\d)/)[0]                    // stop at the first price or amount
      .replace(/\(?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{3}\)?/g, ' ').replace(new RegExp(`(?:^|\\s)(?:${UNITS})(?:\\s*\\(LS\\))?(?=\\s|$)`, 'g'), ' ')
      .replace(/\b\d{11}\b/g, ' ').replace(/\|/g, ' ').replace(/\b(?:SECTION|Section Totals|Contract Grand Totals)\b.*$/i, '').replace(/\s+/g, ' ').trim();
    const key = `${h[1]}|${h[2].replace(/\s/g, '')}`;
    if (!desc || !/[A-Z]{3}/.test(desc) || seen.has(key)) return;
    const lumpSum = q ? /^\(/.test(q[0]) : false;
    seen.set(key, { line: h[1], item: h[2].replace(/\s+/g, ' '), desc: desc.slice(0, 140), qty: q ? Number(q[1].replace(/,/g, '')) : null, unit: u && u[1] !== 'LS' ? u[1] : lumpSum ? null : (u ? u[1] : null), lumpSum });
  });
  return [...seen.values()];
}
// Pay items that are CutCore's work. Pavement markings, signs, asphalt milling and rumble strips are not.
const BID_ITEM_TERMS: { label: string; re: RegExp; services: string[] }[] = [
  { label: 'bridge or structure removal', re: /\bREMOV\w* (?:OF )?(?:EXISTING )?(?:STRUCTURES?|BRIDGES?|BRIDGE DECK|DECK|FENDER|PIER|BULKHEAD|SEAWALL|RETAINING WALL|BOX CULVERT|CULVERT|HEADWALL|ENDWALL)|\b(?:BRIDGE|STRUCTURE|DECK|FENDER SYSTEM) (?:REMOVAL|DEMOLITION)/, services: [SVC.RB, SVC.WI, SVC.WS, SVC.BR] },
  { label: 'concrete removal', re: /\bREMOV\w* (?:OF )?(?:EXISTING )?(?:CONCRETE|BARRIER|TRAFFIC RAILING|PARAPET|SIDEWALK|CURB|SLAB|CONC\b|RIGID PAVEMENT|PAVEMENT\b(?! MARK))|\b(?:CONCRETE|SLAB|BARRIER WALL|SIDEWALK|CURB|RIGID PAVEMENT) (?:REMOVAL|DEMOLITION)/, services: [SVC.BR, SVC.SS, SVC.WS] },
  { label: 'saw cutting', re: /\bSAW ?CUT\w*|\bSAWING\b/, services: [SVC.SS, SVC.WS, SVC.CU] },
  { label: 'core drilling', re: /\bCOR(?:E|ING)\b(?! BORING)|\bDRILL(?:ED|ING)? (?:AND|&) (?:GROUT|EPOXY)|\bDOWEL\w* (?:BARS? )?(?:INTO|IN) EXISTING|\bANCHOR\w* (?:INTO|IN) EXISTING/, services: [SVC.CD] },
  { label: 'concrete pavement grinding', re: /\bGRINDING CONCRETE PAVEMENT|\bDIAMOND GRIND\w*|\bPLANING\b|\bBRIDGE DECK GROOV\w*|\bGROOVING AND PLANING/, services: [SVC.DG, SVC.SP] },
  { label: 'concrete slab or pavement repair', re: /\bSLAB REPLACEMENT|\bCONCRETE PAVEMENT (?:SLAB )?(?:REPAIR|REPLACEMENT|REHAB)|\bPARTIAL DEPTH (?:SPALL )?REPAIR|\bSPALL REPAIR|\bFULL DEPTH REPAIR/, services: [SVC.SS, SVC.BR, SVC.DG] },
  { label: 'expansion joint work', re: /\bEXPANSION JOINT|\bBRIDGE DECK EXPANSION|\bJOINT (?:REPLACEMENT|REHAB)/, services: [SVC.SS, SVC.WS] },
  { label: 'structural concrete repair', re: /\bEPOXY INJECTION|\bCONCRETE REPAIR|\bCONCRETE STRUCTURE REPAIR|\bPILE JACKET|\bCRACK REPAIR/, services: [SVC.SS, SVC.CD, SVC.GPR] },
];
const num = (n: number) => { const [a, b] = String(Math.round(n * 1000) / 1000).split('.'); return a.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (b ? '.' + b : ''); };
export const fmtQty = (x: BidItem) => x.qty == null ? '' : x.lumpSum ? (x.unit && !(x.qty === 1 && !x.unit) ? `${num(x.qty)} ${x.unit}, lump sum` : 'lump sum') : `${num(x.qty)} ${x.unit || ''}`.trim();
export function serviceBidItems(items: BidItem[]) {
  const out: (BidItem & { label: string; services: string[] })[] = [];
  for (const x of items) {
    if (/\b(PAVEMENT MARK|TAPE|THERMOPLASTIC|PAINT|SIGN|MILLING EXISTING ASPHALT|RUMBLE|LITTER|MOWING|TREE|VEGETATION|STRIPING|DEBRIS)\b/.test(x.desc)) continue;
    const t = BID_ITEM_TERMS.find(b => b.re.test(x.desc));
    if (t) out.push({ ...x, label: t.label, services: t.services });
  }
  return out;
}
export function bidTabEvidence(contract: string, url: string, items: BidItem[]): Evidence[] {
  const byLabel = new Map<string, (BidItem & { label: string; services: string[] })[]>();
  for (const x of serviceBidItems(items)) { if (!byLabel.has(x.label)) byLabel.set(x.label, []); byLabel.get(x.label)!.push(x); }
  return [...byLabel.entries()].map(([label, xs]) => ({
    term: `bid item: ${label}`, kind: 'direct', confidence: 'documented', field: 'bid item', doc: `FDOT bid tabulation, contract ${contract}`, url, page: null,
    snippet: xs.slice(0, 4).map(x => `${x.item} ${x.desc}${fmtQty(x) ? ` (${fmtQty(x)})` : ''}`).join('; ').slice(0, 400),
    services: [...new Set(xs.flatMap(x => x.services))],
  }));
}
export const bidTabScope = (text: string) => {
  const m = text.replace(/\s+/g, ' ').match(/The Improvements under this Contract consist of (.{20,600}?)(?:\.\s|$)/i);
  return m ? m[1].replace(/\s+/g, ' ').trim() : null;
};
export function bidTabPayload(key: string, contract: string, url: string, text: string, items: BidItem[], terms: Term[] = DEFAULT_TERMS) {
  const ev = bidTabEvidence(contract, url, items);
  const scope = bidTabScope(text);
  const cls = scope ? classify([{ field: 'contract scope', text: scope, doc: `FDOT bid tabulation, contract ${contract}`, url }], terms) : null;
  const evidence = [...ev, ...(cls?.evidence || [])];
  const services = [...new Set(evidence.flatMap(e => e.services))];
  const sp = serviceBidItems(items);
  const p: Record<string, unknown> = {
    external_key: key, source_id: 'fdot_lettings',
    size_note: sp.length ? `Bid items: ${sp.slice(0, 3).map(x => `${x.desc.toLowerCase()}${fmtQty(x) ? ` ${fmtQty(x)}` : ''}`).join('; ')}`.slice(0, 300) : null,
    services_likely: services, evidence,
  };
  if (ev.length) { p.relevance = 'high'; p.relevance_score = 3 * ev.length; p.review_reason = 'FDOT pay items name CutCore work: ' + ev.map(e => e.term.replace('bid item: ', '')).join(', '); }
  else if (cls && cls.relevance !== 'low') { p.relevance = cls.relevance; p.relevance_score = cls.score; }
  if (scope) p.source_summary = `Contract scope (bid tabulation): ${scope}`.slice(0, 600);
  return { payload: p, matched: sp, scope };
}

// ---------------------------------------------------------------- Miami-Dade County building permits (ArcGIS open data)
// Each trade (roofing, windows, pool) pulls its own permit under the building's master permit and repeats the master's value,
// so permits are grouped by master number, the value is the largest one (never a sum), and the builder comes from the master.
export interface MdPermit extends Permit { master: string | null; use: string; detail: string; folio: string | null; architect: string | null; license: string | null }
export const MD_TYPES = ['NEW', 'ALTER - INTERIOR', 'ALTER - EXTERIOR', 'ADDITION - ATTACHED', 'ADDITION - DETACHED', 'DEMOLISH', 'SHELL ONLY',
  'CONCRETE MASONRY', 'REPAIR', 'REPAIR - FIRE DAMAGE'];
export const MD_DATASET = 'https://services.arcgis.com/8Pc9XBTAsYuxx9Ny/arcgis/rest/services/miamidade_permit_data/FeatureServer/0';
// Trade contractors pull sub-permits; they are on the job but are not the builder CutCore sells to.
const TRADE = /\b(roof\w*|windows?|glass|glazing|screens?|shutters?|pools?|tanks?|pumps?|electric\w*|plumb\w*|air cond\w*|a\/c|hvac|mechanical|cladding|awnings?|fenc\w*|signs?|sprinkler\w*|fire protection|elevators?|solar|doors?|waterproof\w*|insulation|drywall|tile)\b/i;
// Permit work with no cutting, coring or removal in it.
const MD_SKIP = /\b(pools?|swimming|re-?roof\w*|roof\w*|tents?|short term event|event|awnings?|signs?|fenc\w*|tanks?|ast|hollow metal doors?|windows?|shutters?|curtain wall|storefronts?|glass|glazing|solar|tippers|screen enclosure|carport|canopy only)\b/i;
const MD_ABBR: [RegExp, string][] = [[/\bINT\b/g, 'interior'], [/\bALT\b/g, 'alteration'], [/\bRENO\b/g, 'renovation'], [/\bDEM\b|\bDEMO\b/g, 'demolition'],
  [/\bBLDG\b|\bBUILD\b(?!\s*OUT)/g, 'building'], [/\bRPL\b/g, 'replace'], [/\bMULT FAM\b/g, 'multifamily'], [/\bCONST\b/g, 'construction'], [/\bADD\b/g, 'addition'],
  [/\bREMODE?\b/g, 'remodel'], [/\bSTA\b/g, 'stations'], [/\bEXT\b/g, 'extension'], [/\bCUR WALL\b/g, 'curtain wall'], [/\bWNDW\b/g, 'window'], [/\bSTRFT\b/g, 'storefront']];
const MD_UNIT = /\b(?:ST|AVE|BLVD|RD|DR|CT|TER|PL|WAY|LN|CIR|PKWY|HWY|TRL|PATH|CSWY|DRIVE|STREET|AVENUE)\b\s+#?[A-Z]?-?\d+[A-Z]?$/i;
export const mdExpand = (s: string) => MD_ABBR.reduce((t, [re, w]) => t.replace(re, w), (s || '').toUpperCase()).replace(/\s+/g, ' ').trim();
const mdDate = (v: any) => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return new Date(v).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  return String(v).slice(0, 10);
};
export function normalizeMiamiDadePermit(a: any): MdPermit {
  const num = (s: any) => { const n = Number(String(s ?? '').replace(/[^0-9.]/g, '')); return isFinite(n) && n > 0 ? n : null; };
  const t = clean(a.ApplicationTypeDescription).toUpperCase();
  const worktype = /^NEW|^SHELL/.test(t) ? 'New' : /^ALTER/.test(t) ? 'Alteration' : /^ADDITION/.test(t) ? 'Addition' : /^DEMOL/.test(t) ? 'Demolition'
    : /^REPAIR|^CONCRETE MASONRY/.test(t) ? 'Repair' : t;
  const master = clean(a.MasterPermitNumber).replace(/^0+$/, '') || null;
  const arch = clean(a.ArchitectName);
  const caddr = [clean(a.ContractorAddress), clean(a.ContractorCity), [clean(a.ContractorState), clean(a.ContractorZip)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const detail = clean(a.DetailDescriptionComments), use = clean(a.ProposedUseDescription);
  return {
    number: clean(a.PermitNumber), worktype, appType: t, address: clean(a.PropertyAddress), owner: clean(a.OwnerName).replace(/^REF[- ]?ONLY ?(?:THE )?/i, '').replace(/^REFE-ONLY ?/i, ''),
    contractor: clean(a.ContractorName).replace(/\\,/g, ','), phone: clean(a.ContractorPhone) || null, contractorAddress: caddr || null,
    value: num(a.EstimatedValue), status: mdDate(a.PermitIssuedDate) ? 'issued' : 'in review', processed: mdDate(a.ApplicationDate), issued: mdDate(a.PermitIssuedDate),
    project: [detail, use].filter(Boolean).join(' — '), sqft: num(a.SquareFootage) && num(a.SquareFootage)! > 1 ? num(a.SquareFootage) : null, provider: null,
    master: master && master !== clean(a.PermitNumber) ? master : null, use, detail, folio: clean(a.FolioNumber) || null,
    architect: arch && !/^(not listed|none|n\/a)$/i.test(arch) ? arch : null, license: clean(a.ContractorNumber) || null,
  };
}
export const mdIsTrade = (x: Permit) => TRADE.test(x.contractor || '');
export const mdBuilder = (x: Permit) => { const b = builderOf(x); return b && !TRADE.test(b) ? b : null; };
// One lead per master permit (or per stand-alone permit).
export function groupMiamiDade(list: MdPermit[]): MdPermit[][] {
  const g = new Map<string, MdPermit[]>();
  for (const x of list) { const k = x.master || x.number; if (!g.has(k)) g.set(k, []); g.get(k)!.push(x); }
  return [...g.entries()].map(([k, v]) => v.sort((a, b) => (a.number === k ? -1 : b.number === k ? 1 : (b.value || 0) - (a.value || 0))));
}
export const mdLead = (group: MdPermit[]) => group.find(x => x.number === (group[0].master || group[0].number)) || group.find(x => mdBuilder(x)) || group[0];
export const mdValue = (group: MdPermit[]) => Math.max(0, ...group.map(g => g.value || 0)) || null;
export function miamiDadeWanted(group: MdPermit[], cfg: { min_value?: number; min_demo_value?: number } = {}): boolean {
  const lead = mdLead(group), v = mdValue(group) || 0;
  if (!lead.number || /^(CONDO\/APT INDIVIDUAL UNIT|SINGLE FAMILY|DUPLEX|SHORT TERM EVENT|TENT)/i.test(lead.use)) return false;
  // one apartment or condo unit in a residential building (a unit number after the street name)
  if (/units?|residential|condo|apt/i.test(lead.use) && MD_UNIT.test(lead.address)) return false;
  const min = /^Demol/.test(lead.worktype) ? (cfg.min_demo_value ?? 50_000) : (cfg.min_value ?? 250_000);
  if (v < min) return false;
  // every permit in the group is a trade job with no structural work described (a re-roof, a pool, windows)
  const real = group.filter(g => !(MD_SKIP.test(mdExpand(g.detail)) && !/\b(demolition|concrete|structural|building|build-?out|addition|interior|renovation|restaurant|office|school|hospital)\b/i.test(mdExpand(g.detail))));
  return real.length > 0;
}
export function miamiDadeSections(group: MdPermit[]): Section[] {
  const out: Section[] = [];
  for (const x of group.slice(0, 6)) {
    const doc = `Miami-Dade County permit ${x.number}`, url = mdPermitUrl(x.number);
    const work = /^Alt/.test(x.worktype) ? 'Commercial alteration' : /^Add/.test(x.worktype) ? 'Commercial building addition' : /^Demo/.test(x.worktype) ? 'Commercial demolition'
      : /^Repair/.test(x.worktype) ? 'Commercial structural repair' : ((x.value ?? 0) >= 5_000_000 ? 'Large new building' : 'New building');
    out.push({ field: 'permit work type', text: work, doc, url }, { field: 'permit description', text: mdExpand(x.detail).toLowerCase(), doc, url },
      { field: 'proposed use', text: x.use.toLowerCase(), doc, url });
  }
  return out;
}
export const mdPermitUrl = (n: string) => `${MD_DATASET}/query?where=${encodeURIComponent(`PermitNumber='${n}'`)}&outFields=*&returnGeometry=false&f=html`;
export const mdFolioUrl = (folio: string) => `https://www.miamidade.gov/Apps/PA/propertysearch/#/?folio=${encodeURIComponent(folio.replace(/\D/g, ''))}`;
export function miamiDadePayload(group: MdPermit[], cls: Classification, cfg: { source_id: string }) {
  const x = mdLead(group), key = x.master || x.number;
  const url = mdPermitUrl(x.number), total = mdValue(group);
  const stage = x.issued ? 'preconstruction' : 'permitting';
  const what = mdExpand(x.detail).replace(/[()#]+/g, ' ').replace(/\s+/g, ' ').trim();
  const work = /^Alt/.test(x.worktype) ? 'alteration' : /^Add/.test(x.worktype) ? 'addition' : /^Demo/.test(x.worktype) ? 'demolition'
    : /^Repair/.test(x.worktype) || /\b(repairs?|restor\w*)\b/i.test(what) ? 'repair' : 'new building';
  const place = titleCase(x.address.replace(/\s{2,}.*$/, ''));
  const useLabel = x.use ? x.use.toLowerCase().replace(/\s*\/.*$/, '').replace(/\s+-\s+.*$/, '') : '';
  const name = what && what.split(' ').length >= 2 ? titleCase(what.toLowerCase())
    : what ? `${titleCase(what.toLowerCase())}${useLabel ? `, ${useLabel}` : ''}` : `Commercial ${work}${useLabel ? `, ${useLabel}` : ''}`;
  const more = group.length > 1 ? ` (${group.length} permits)` : '';
  const title = `${name} (${work}, ${place})${more}`.slice(0, 160);
  const gcPermit = group.find(g => mdBuilder(g));
  const company = gcPermit ? titleCase(mdBuilder(gcPermit)!.replace(/\s*\bDBA:.*$/i, '')) : null;
  const money = total ? `$${Math.round(total).toLocaleString('en-US')}` : null;
  const src = 'Miami-Dade County permit';
  const stakeholders: Stakeholder[] = [];
  if (x.owner && x.owner.length > 2) stakeholders.push({ role: 'owner', name: titleCase(x.owner), source: src, url });
  if (gcPermit && company) stakeholders.push({ role: 'contractor', name: company, phone: gcPermit.phone, address: gcPermit.contractorAddress ? titleCase(gcPermit.contractorAddress) : null, source: `${src} ${gcPermit.number}`, url: mdPermitUrl(gcPermit.number) });
  const arch = group.map(g => g.architect).find(Boolean);
  if (arch) stakeholders.push({ role: ENGINEER.test(arch) ? 'engineer' : 'architect', name: titleCase(arch), source: src, url });
  for (const g of group) if (g !== gcPermit && mdIsTrade(g) && builderOf(g))
    stakeholders.push({ role: 'contractor', name: `${titleCase(g.contractor.replace(/\s*\bDBA:.*$/i, ''))} (trade: ${g.detail.toLowerCase() || g.appType.toLowerCase()})`, phone: g.phone, source: `${src} ${g.number}`, url: mdPermitUrl(g.number) });
  const p: Record<string, unknown> = {
    external_key: `mdc:${key}`, alt_keys: group.map(g => `mdc:${g.number}`).filter(k => k !== `mdc:${key}`),
    source_id: cfg.source_id, source_url: url, source_name: 'Miami-Dade County building permits',
    solicitation_no: null, title, short_title: title.length > 60 ? title.slice(0, 57) + '...' : title,
    owner_name: x.owner ? titleCase(x.owner) : null, level: /\b(county|city of|state of|united states|school board|authority)\b/i.test(x.owner) ? 'Local' : 'Private',
    city: null, county: 'Miami-Dade', region: regionForCounty('Miami-Dade'), location_text: `${place}, Miami-Dade County`, stage,
    status_text: (group.length > 1 ? `Master permit ${key} with ${group.length} permits: ${group.map(g => `${g.number} (${g.status})`).join(', ')}`
      : `Commercial ${work} permit ${x.number}: ${x.status}${x.processed ? `, applied ${x.processed}` : ''}${x.issued ? `, issued ${x.issued}` : ''}`).slice(0, 400),
    project_value: total, value_label: money ? `${money} permit valuation` : null, published_at: group.map(g => g.processed).filter(Boolean).sort()[0] || null,
    size_note: [x.sqft && `${x.sqft.toLocaleString('en-US')} sq ft`, x.use && titleCase(x.use.toLowerCase())].filter(Boolean).join(' · ') || null,
    source_summary: `Permit ${group.map(g => g.number).join(', ')} (${x.appType}${x.use ? `, ${x.use.toLowerCase()}` : ''}): ${what.toLowerCase() || 'no description'}. ` +
      `Builder of record: ${company || (x.contractor && !/^owner$/i.test(x.contractor) ? `trade contractor only (${titleCase(x.contractor)})` : 'owner-builder or not listed')}.`,
    services_likely: cls.services, relevance: cls.relevance, relevance_score: cls.score, evidence: cls.evidence, category: cls.category, review_reason: cls.reason,
    pocs: company && gcPermit?.phone ? [{ name: company, title: 'Permit contractor of record', phone: gcPermit.phone, email: null }] : [],
    extras: { stakeholders, parcel_id: x.folio, signal_type: 'permit' },
  };
  if (cls.relevance !== 'low') p.opportunity = company ? {
    kind: 'private_project', approach: 'approach_prime', title: `${company} — ${name}`.slice(0, 200), company_name: company, company_phone: gcPermit!.phone,
    company_address: gcPermit!.contractorAddress ? titleCase(gcPermit!.contractorAddress) : null,
    next_action: nextActionFor(stage, 'approach_prime', { company, services: cls.services }), services: cls.services,
  } : {
    kind: 'private_project', approach: 'approach_developer', title: `${x.owner ? titleCase(x.owner) + ' — ' : ''}${name}`.slice(0, 200),
    next_action: 'No general contractor on the permit (owner-builder): call the owner or the architect to find out who is building it.', services: cls.services,
  };
  return p;
}

// ---------------------------------------------------------------- early signals (Mercator-style): who is planning to build, before permits
// Stages follow the development timeline: land (bought) -> planning (entitlement: rezoning, comp plan) -> design (site plans,
// master plans, design review) -> permitting -> construction. Early signals are kept as projects; only the ones whose text
// names or strongly implies CutCore's work also become pool leads. The rest wait on the Early signals list until someone tracks one.
export interface Stakeholder { role: 'owner' | 'buyer' | 'seller' | 'applicant' | 'developer' | 'engineer' | 'architect' | 'contractor' | 'agency_contact';
  name: string; phone?: string | null; email?: string | null; address?: string | null; source: string; url?: string | null }
const clean = (s: any) => String(s ?? '').replace(/\s+/g, ' ').trim();
const ENGINEER = /\b(engineer\w*|civil|surveying|consult\w*|design group|planning|associates|& hutton|kimley|horn|dewberry|bowman|wsp|atkins|stantec|tetra tech|vhb|ghd|langan|thomas & hutton|kelly, collins)\b/i;
const ARCHITECT = /\barchitect\w*|\baia\b|\bstudio\b/i;
const ENTITY = /\b(llc|l\.l\.c|inc|corp\w*|company|co\.|lp|l\.p|ltd|llp|trust|partners\w*|holdings?|properties|development|ventures?|group|investments?|fund|reit|church|university|school|county|city of|authority|district)\b/i;
// "Firm Name (Contact Person) (Contact Person)" -> firm and person
export function splitApplicant(raw: string): { firm: string; person: string | null } {
  const s = clean(raw);
  const m = s.match(/^(.*?)\s*\(([^()]+)\)/);
  if (!m) return { firm: s, person: null };
  return { firm: m[1].replace(/,\s*$/, '').trim() || m[2].trim(), person: m[1].trim() ? m[2].trim() : null };
}
export function applicantRole(firm: string): Stakeholder['role'] {
  if (ARCHITECT.test(firm)) return 'architect';
  if (ENGINEER.test(firm)) return 'engineer';
  return ENTITY.test(firm) ? 'developer' : 'applicant';
}
const earlyStageAction = (stage: string, who: string | null) => stage === 'land'
  ? `Property just changed hands. Find out what ${who || 'the buyer'} plans to build or renovate, and who their GC will be.`
  : stage === 'planning'
    ? `Entitlement stage. Introduce CutCore to ${who || 'the applicant'} and ask who will build it; check back when site plans are filed.`
    : `Design stage. Ask ${who || 'the applicant'} for the GC and civil engineer, and offer scanning, coring and cutting for demolition and tie-ins.`;

// City of Orlando "Planning Applications" (Socrata bhxy-4rji)
export interface PlanningApp { number: string; name: string; type: string; status: string; address: string; applied: string | null; lastAction: string | null;
  approved: string | null; comments: string; parcel: string | null; applicant: string }
export function normalizeOrlandoPlanning(r: any): PlanningApp {
  return { number: clean(r.application_number), name: clean(r.application_name), type: clean(r.application_description), status: clean(r.application_status),
    address: clean(r.address), applied: r.application_date ? String(r.application_date).slice(0, 10) : null,
    lastAction: r.last_action_date ? String(r.last_action_date).slice(0, 10) : null, approved: r.approval_date ? String(r.approval_date).slice(0, 10) : null,
    comments: clean(r.application_comments), parcel: clean(r.parcel_id) || null, applicant: clean(r.applicant) };
}
const PLAN_ALWAYS = /^(master plan|conditional use permit|zoning|growth management plan)$/i;
const PLAN_IF_BUILDING = /^(pre application meeting|determination|historic preservation board|modification of standards|subdivision|appearance review board)$/i;
// Size that makes a job worth a call: 10,000+ sq ft, 20+ units, a multi-story building, a garage, a new building or a redevelopment.
const SIZE = /\b(\d{2,3},\d{3} ?(?:sf|sq\.? ?ft|square feet)|\d{5,} ?(?:sf|sq\.? ?ft|square feet)|(?:[2-9]\d|\d{3,}) ?(?:units?|du|dwelling units|rooms?|keys|beds?|apartments|townhomes|lots)|(?:[2-9]|\d{2})[- ]stor(?:y|ies)|(?:two|three|four|five|six|seven|eight|nine|ten|twelve)[- ]stor(?:y|ies)|parking (?:garage|structure|deck)|new (?:building|construction|tower|campus)|redevelop\w*|tower|data center|hospital|school|distribution (?:center|warehouse))\b/i;
// Commercial, institutional and industrial uses (not a house or a garage apartment)
const NON_RES = /\b(commercial|office|retail|restaurant|hotel|warehouse|industrial|manufactur\w*|hospital|medical|clinic|school|church|apartment (?:complex|community|building|project)|multi-?family|mixed[- ]use|parking (?:garage|structure|deck)|data center|laborator\w*|dealership|showroom|terminal|hangar|grocery|distribution|assisted living|senior living)\b/i;
// Physical construction, as opposed to a change of use, a sign or a paint color.
const WORK = /\b(demoli\w*|new building|addition|renovat\w*|build-?out|tenant improvement|conversion|expan\w*|construct\w*|site plan|infrastructure|structural|rebuild\w*|remodel\w*)\b/i;
const TRIVIAL = /\b(sign(?:age|s)?|mural|paint\w*|repaint\w*|awning|fence|window glass|replace (?:a |the )?door|door replacement|walk[- ]up window|banner|lighting|light retail use|change of use|use determination|outdoor (?:seating|dining)|sidewalk cafe|food truck)\b/i;
// Homeowner work: a house, garage, porch or attic is not a CutCore sales lead even when it mentions demolition or an addition.
const HOMEOWNER = /\b(house|home|homeowner|garage apartment|detached garage|accessory (?:dwelling|structure)|adu|attic|bathroom|kitchen|porch|carport|driveway|single[- ]family|duplex|my (?:house|home|existing)|pool|shed)\b/i;
export function planningWanted(a: PlanningApp): boolean {
  const text = `${a.name} ${a.comments}`;
  if (!a.number || /^(variances?|street name change|abandonment)$/i.test(a.type)) return false;
  if (TRIVIAL.test(a.name) && !SIZE.test(text)) return false;
  if (HOMEOWNER.test(text) && !SIZE.test(text) && !NON_RES.test(text)) return false;
  if (PLAN_ALWAYS.test(a.type)) return true;
  if (PLAN_IF_BUILDING.test(a.type)) return SIZE.test(text) || (NON_RES.test(text) && WORK.test(text) && !HOMEOWNER.test(a.name));
  return false;
}
// Good enough for the shared pool (not only Early signals): non-residential and real construction or real size.
export const poolWorthy = (text: string) => NON_RES.test(text) && (SIZE.test(text) || WORK.test(text)) && !(TRIVIAL.test(text.slice(0, 80)) && !SIZE.test(text));
export const planningStage = (type: string) => /^(zoning|growth management plan)$/i.test(type) ? 'planning' : 'design';
export function planningSections(a: PlanningApp, url: string): Section[] {
  const doc = `City of Orlando planning application ${a.number}`;
  return [{ field: 'application name', text: a.name, doc, url }, { field: 'staff notes', text: a.comments, doc, url }];
}
export function planningPayload(a: PlanningApp, cls: Classification, cfg: { source_id: string; dataset_url: string }) {
  const url = `${cfg.dataset_url}?application_number=${encodeURIComponent(a.number)}`;
  const stage = planningStage(a.type);
  const { firm, person } = splitApplicant(a.applicant);
  const role = applicantRole(firm);
  const who = firm ? titleCase(firm) : null;
  const place = a.address ? titleCase(a.address) : '';
  const name = a.name && !/^(pre application meeting|determination)$/i.test(a.name) ? a.name : `${a.type}${place ? ` at ${place}` : ''}`;
  const title = `${name} (${a.type}${place ? `, ${place}` : ''})`.slice(0, 160);
  const units = (a.comments.match(/(\d[\d,]*) (?:units?|du)\b/i) || [])[1];
  const sf = (a.comments.match(/(\d[\d,]*) ?(?:sf|sq\.? ?ft|square feet)\b/i) || [])[1];
  const stakeholders: Stakeholder[] = firm ? [{ role, name: who!, address: null, source: 'planning application', url }] : [];
  if (person && firm) stakeholders.push({ role: 'applicant', name: titleCase(person), source: 'planning application', url });
  const p: Record<string, unknown> = {
    external_key: `orlplan:${a.number}`, source_id: cfg.source_id, source_url: url, source_name: 'City of Orlando planning applications',
    title, short_title: title.length > 60 ? title.slice(0, 57) + '...' : title, owner_name: role === 'developer' ? who : null, level: 'Private',
    city: 'Orlando', county: 'Orange', region: regionForCounty('Orange'), location_text: place ? `${place}, Orlando` : 'Orlando', stage,
    status_text: `${a.type} ${a.number}: ${a.status || 'filed'}${a.applied ? `, filed ${a.applied}` : ''}${a.approved ? `, approved ${a.approved}` : ''}${a.lastAction ? `, last action ${a.lastAction}` : ''}`,
    published_at: a.applied || a.lastAction, size_note: [units && `${units} units`, sf && `${sf} sq ft`].filter(Boolean).join(', ') || null,
    source_summary: `${a.type}: ${a.comments || a.name}`.slice(0, 600),
    services_likely: cls.services, relevance: cls.relevance, relevance_score: cls.score, evidence: cls.evidence, category: cls.category,
    review_reason: cls.reason,
    extras: { stakeholders, parcel_id: a.parcel, signal_type: /^(zoning|growth management plan)$/i.test(a.type) ? 'rezoning' : 'site_plan' },
  };
  // only non-residential work goes to the shared pool; everything else waits on Early signals until someone tracks it
  if ((cls.relevance === 'high' || cls.relevance === 'potential') && poolWorthy(`${a.name} ${a.comments}`)) {
    p.opportunity = { kind: 'private_project', approach: 'approach_developer', title: `${who ? who + ' — ' : ''}${name}`.slice(0, 200),
      company_name: role === 'developer' ? who : null, next_action: earlyStageAction(stage, who), services: cls.services };
  }
  return p;
}

// Orange County public-notice development and zoning cases (ocgis4 Public_Notification layers 0 and 2)
export interface CountyCase { id: string; type: string; name: string; applicant: string; description: string; acreage: string | null; parcels: string | null;
  proposedZoning: string | null; communityMeeting: string | null; hearing: string | null; staff: string | null; staffPhone: string | null; staffEmail: string | null; reference: string | null }
export function normalizeCountyCase(a: any): CountyCase {
  return { id: clean(a.FOLDERRSN), type: clean(a.FOLDERTYPE), name: clean(a.FOLDERNAME), applicant: clean(a.APPLICANT), description: clean(a.FOLDERDESCRIPTION),
    acreage: clean(a.ACREAGE) || null, parcels: clean(a.PARCELID_STR) || null, proposedZoning: clean(a.PROPOSED_ZONING) || null,
    communityMeeting: clean(a.COMMUNITY_MEETING) || null, hearing: clean(a.BCC_MEETING) || null, staff: clean(a.USERNAME) || null,
    staffPhone: clean(a.USERPHONE) || null, staffEmail: clean(a.EMAILADDRESS) || null, reference: clean(a.REFERENCEFILE) || null };
}
export function countyCaseWanted(c: CountyCase): boolean {
  if (!c.id) return false;
  const text = `${c.name} ${c.description}`;
  if (/result of (?:a )?code/i.test(c.description)) return false;
  if (HOMEOWNER.test(text) && !NON_RES.test(text) && !SIZE.test(text)) return false;
  if (/single[- ]family/i.test(text) && !NON_RES.test(text)) return false;   // house subdivisions: not CutCore work
  if (/^(VA|SE)\b/.test(c.type)) return NON_RES.test(text) && (SIZE.test(text) || WORK.test(text));
  return true;
}
export const countyCaseStage = (type: string) => /^(RZ|LUP|FLUMA|SS|CP|PD)\b|rezon|land use|amendment/i.test(type) && !/^(DP|CDR|PSP)\b/.test(type) ? 'planning' : 'design';
export function countyCasePayload(c: CountyCase, cls: Classification, cfg: { source_id: string; url: string }) {
  const stage = countyCaseStage(c.type);
  const { firm, person } = splitApplicant(c.applicant);
  const role = applicantRole(firm);
  const who = firm ? titleCase(firm) : null;
  const typeLabel = c.type.replace(/^[A-Z]{2,5}\s+/, '');
  const title = `${c.name} (${typeLabel})`.slice(0, 160);
  const stakeholders: Stakeholder[] = [];
  if (firm) stakeholders.push({ role, name: who!, source: 'Orange County case', url: cfg.url });
  if (person) stakeholders.push({ role: 'applicant', name: titleCase(person), source: 'Orange County case', url: cfg.url });
  if (c.staff) stakeholders.push({ role: 'agency_contact', name: titleCase(c.staff), phone: c.staffPhone, email: c.staffEmail, source: 'Orange County case planner', url: cfg.url });
  const acres = c.acreage && /\d/.test(c.acreage) ? c.acreage.replace(/^(\d*\.\d{2})\d+$/, '$1') : null;
  const p: Record<string, unknown> = {
    external_key: `occase:${c.id}`, source_id: cfg.source_id, source_url: cfg.url, source_name: 'Orange County development and zoning cases',
    title, short_title: title.length > 60 ? title.slice(0, 57) + '...' : title, owner_name: role === 'developer' ? who : null, level: 'Private',
    county: 'Orange', region: regionForCounty('Orange'), location_text: `${c.name}, Orange County`, stage,
    status_text: `${c.type}${c.reference ? ` (${c.reference})` : ''}: on public notice${c.communityMeeting ? `, community meeting ${c.communityMeeting}` : ''}${c.hearing ? `, commission hearing ${c.hearing}` : ''}`,
    size_note: [acres && `${acres} acres`, c.proposedZoning && `proposed zoning ${c.proposedZoning}`].filter(Boolean).join(', ') || null,
    source_summary: `${typeLabel}: ${c.description}`.slice(0, 600),
    services_likely: cls.services, relevance: cls.relevance, relevance_score: cls.score, evidence: cls.evidence, category: cls.category, review_reason: cls.reason,
    extras: { stakeholders, parcel_id: (c.parcels || '').split(',')[0].trim() || null, signal_type: stage === 'planning' ? 'rezoning' : 'site_plan',
      acreage: acres ? Number(acres.replace(/[^\d.]/g, '')) || null : null },
  };
  if ((cls.relevance === 'high' || cls.relevance === 'potential') && poolWorthy(`${c.name} ${c.description}`)) {
    p.opportunity = { kind: 'private_project', approach: 'approach_developer', title: `${who ? who + ' — ' : ''}${c.name}`.slice(0, 200),
      company_name: role === 'developer' ? who : null, next_action: earlyStageAction(stage, who), services: cls.services };
  }
  return p;
}

// Orange County Property Appraiser qualified sales (ocgis4 AGOL_Open_Data layer 56). One record per buyer, date and price:
// a 21-unit building sold in one deal shows as 21 parcels with the same price.
export interface LandSale { parcel: string; buyer: string; buyer2: string | null; mail: string; date: string; price: number; dor: string; acres: number;
  zoning: string | null; address: string; city: string | null; built: number | null; area: number | null; market: number | null }
export function normalizeSale(a: any): LandSale {
  const d = a.SALE_DATE ? new Date(Number(a.SALE_DATE)).toISOString().slice(0, 10) : '';
  return { parcel: clean(a.PARCEL), buyer: clean(a.NAME1), buyer2: clean(a.NAME2) || null, mail: [a.ADD1, a.ADD2, a.ADD3].map(clean).filter(Boolean).join(', '),
    date: d, price: Number(a.SALE_ADJ_VALUE) || 0, dor: clean(a.DOR_CODE), acres: Number(a.ACREAGE) || 0, zoning: clean(a.ZONING_CODE) || null,
    address: clean(a.SITUS), city: clean(a.CITY_SITUS) && !/^un-?incorporated$/i.test(clean(a.CITY_SITUS)) ? titleCase(clean(a.CITY_SITUS)) : null,
    built: Number(a.AYB) > 0 ? Number(a.AYB) : null, area: Number(a.GROSS_AREA) > 0 ? Number(a.GROSS_AREA) : null, market: Number(a.TOTAL_MKT) || null };
}
// Florida DOR use codes (first two digits): 00 vacant residential, 01-09 residential, 10 vacant commercial, 11-39 commercial,
// 40 vacant industrial, 41-49 industrial, 70 vacant institutional, 71-79 institutional, 80-89 government.
export function saleKind(dor: string): 'vacant' | 'commercial' | 'industrial' | 'institutional' | 'residential' | 'other' {
  const c = parseInt((dor || '').slice(0, 2), 10);
  if ([10, 40, 70].includes(c)) return 'vacant';
  if (c === 0) return 'vacant';
  if (c >= 11 && c <= 39) return 'commercial';
  if (c >= 41 && c <= 49) return 'industrial';
  if (c >= 71 && c <= 89) return 'institutional';
  if (c >= 1 && c <= 9) return 'residential';
  return 'other';
}
export function groupSales(list: LandSale[]): LandSale[][] {
  const g = new Map<string, LandSale[]>();
  for (const s of list) { const k = `${s.buyer.toUpperCase()}|${s.date}|${Math.round(s.price)}`; if (!g.has(k)) g.set(k, []); g.get(k)!.push(s); }
  return [...g.values()];
}
// A sale is an early signal when an entity buys land to build on, or buys a commercial, industrial or institutional building
// big enough to be renovated or torn down. Apartment trades, condos and houses are not.
export function saleWanted(group: LandSale[], cfg: { min_price?: number; min_vacant_acres?: number } = {}): boolean {
  const s = group[0];
  const kinds = new Set(group.map(x => saleKind(x.dor)));
  const acres = group.reduce((t, x) => t + x.acres, 0);
  const company = /\b(llc|l\.l\.c|inc|corp\w*|company|lp|l\.p|ltd|llp|partners\w*|holdings?|properties|development|ventures?|group|investments?|fund|reit)\b/i;
  if (!company.test(s.buyer) || /\b(county|city of|school board|state of florida|united states)\b/i.test(s.buyer)) return false;
  if (kinds.has('residential') && !kinds.has('commercial') && !kinds.has('industrial') && !kinds.has('vacant')) return false;
  if (s.price < (cfg.min_price ?? 1_500_000)) return false;
  if (kinds.has('vacant')) return group.some(x => [10, 40, 70].includes(parseInt(x.dor.slice(0, 2), 10))) || acres >= (cfg.min_vacant_acres ?? 10);
  // an existing building: big enough to be renovated or torn down for something larger
  const area = group.reduce((t, x) => t + (x.area || 0), 0);
  return (kinds.has('commercial') || kinds.has('industrial') || kinds.has('institutional')) && (area >= (cfg.min_building_sqft ?? 10_000) || s.price >= (cfg.min_building_price ?? 3_000_000));
}
export function salePayload(group: LandSale[], cfg: { source_id: string }) {
  const s = [...group].sort((a, b) => b.acres - a.acres)[0];
  const acres = group.reduce((t, x) => t + x.acres, 0);
  const kinds = [...new Set(group.map(x => saleKind(x.dor)))];
  const vacant = kinds.includes('vacant');
  const buyer = titleCase(s.buyer.replace(/\s+\d+% INT\b.*$/i, ''));
  const money = `$${Math.round(s.price).toLocaleString('en-US')}`;
  const where = s.address ? titleCase(s.address.replace(/\s+UNIT\s+\S+$/i, '')) : `parcel ${s.parcel}`;
  const what = vacant ? `${acres.toFixed(acres < 10 ? 1 : 0)} acres of ${kinds.length > 1 ? 'land' : 'vacant land'}` : `${kinds[0]} property${s.area ? ` (${s.area.toLocaleString('en-US')} sq ft${s.built ? `, built ${s.built}` : ''})` : ''}`;
  const title = `${buyer} bought ${what} at ${where}`.slice(0, 160);
  const url = `https://ocpaweb.ocpafl.org/parcelsearch/Parcel%20ID/${s.parcel}`;
  return {
    external_key: `ocsale:${s.parcel}:${s.date}`, alt_keys: group.slice(1).map(x => `ocsale:${x.parcel}:${x.date}`),
    source_id: cfg.source_id, source_url: url, source_name: 'Orange County Property Appraiser sales',
    title, short_title: title.length > 60 ? title.slice(0, 57) + '...' : title, owner_name: buyer, level: 'Private',
    city: s.city, county: 'Orange', region: regionForCounty('Orange'), location_text: `${where}${s.city ? ', ' + s.city : ', Orange County'}`, stage: 'land',
    status_text: `Sold ${s.date} for ${money}${group.length > 1 ? ` (${group.length} parcels in one sale)` : ''}. Zoning ${s.zoning || 'not listed'}.`,
    project_value: null, value_label: `${money} purchase price`, published_at: s.date,
    size_note: `${acres.toFixed(2)} acres${s.zoning ? `, zoned ${s.zoning}` : ''}`,
    source_summary: `Qualified sale recorded by the Orange County Property Appraiser. Buyer: ${buyer}${s.buyer2 ? ` / ${titleCase(s.buyer2)}` : ''}. Buyer mailing address: ${titleCase(s.mail)}. ` +
      (vacant ? 'Vacant land bought by a company usually means a building is planned.' : 'A commercial building bought by an investor is often renovated, re-tenanted or redeveloped.'),
    services_likely: vacant ? [] : ['Selective demolition', 'Core drilling', 'Slab sawing', 'GPR scanning'],
    relevance: 'review', relevance_score: 0, evidence: [], category: CAT_PRIVATE,
    review_reason: 'Early signal: property sale. Nothing is filed yet, so no scope is confirmed.',
    extras: { stakeholders: [{ role: 'buyer', name: buyer, address: titleCase(s.mail), source: 'property appraiser sale record', url }],
      parcel_id: s.parcel, signal_type: 'land_sale', acreage: Math.round(acres * 100) / 100 },
  };
}
const CAT_PRIVATE = 'Private development';
