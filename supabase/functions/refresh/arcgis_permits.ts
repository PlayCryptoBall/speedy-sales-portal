// Statewide building permits from city and county ArcGIS open data. One adapter serves every jurisdiction: each source row
// carries its layer URL, a field map and filters in sources.config, so adding a city or county is a database row, not new code.
import { applicantRole, builderOf, nextActionFor, regionForCounty, type Classification, type Permit, type Section, type Stakeholder } from './lib.ts';

export interface ArcgisPermitConfig {
  adapter: 'arcgis';
  layer: string;                       // .../FeatureServer/0 or .../MapServer/6
  jurisdiction: string;                // "City of Miami"
  county: string;                      // "Miami-Dade"
  city?: string | null;
  prefix: string;                      // external key prefix, e.g. "mia"
  date_field: string;                  // field the lookback window filters on
  where?: string;                      // server-side filter (commercial only, structural work types)
  fields: Record<string, string | string[]>;
  order_field?: string;                // defaults to OBJECTID
  link?: string;                       // public record URL template: {number} {parcel}
  parcel_link?: string;                // property appraiser URL template: {parcel}
  min_value?: number; min_demo_value?: number;
  allow_no_value?: boolean;            // feed has no valuation: keep new buildings, additions and demolitions
  lookback_days?: number; max_pages?: number; max_new_per_run?: number;
  paging?: boolean;                    // false for older map services that reject resultOffset
  mode?: 'permit' | 'early_signal';    // early_signal: site-development permits (stormwater ERPs) kept as Early signals
  stage?: string; signal_type?: string; agency?: string;
  county_from_point?: boolean;         // no county field: place each record in a county from its map location
}
export interface GPermit extends Permit {
  group: string; type: string; use: string; detail: string; parcel: string | null; architect: string | null; engineer: string | null;
  applicant: string | null; license: string | null; email: string | null; link: string | null; county: string | null; acres: number | null;
}

const clean = (s: any) => String(s ?? '').replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim();
const BLANK = /^(?:n\/?a|none|null|not listed|unknown|tbd|-+|0|\.)$/i;
export const tc = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, c => c.toUpperCase())
  .replace(/\b(Llc|Jv|Ii|Iii|Usa|Pa|Lp|Llp|Pllc|Ne|Nw|Se|Sw|Us|Fl|Fdot|Sr|Cr)\b/g, m => m.toUpperCase());
const ENGINEER = /\b(engineer\w*|civil|surveying|consult\w*|design group|kimley|horn|dewberry|bowman|wsp|atkins|stantec|tetra tech|vhb|ghd|langan)\b/i;

// ET calendar date from an ArcGIS epoch or a date string; null when missing or implausible (some feeds carry 2063 dates).
export function permitDate(v: any, now = Date.now()): string | null {
  if (v == null || v === '' || v === 'Not Tracked') return null;
  const t = typeof v === 'number' ? v : Date.parse(String(v).replace(/^(\d{2})\/(\d{2})\/(\d{4})/, '$3-$1-$2'));
  if (!isFinite(t) || t < Date.UTC(2000, 0, 1) || t > now + 2 * 86400000) return null;
  return new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}
const money = (v: any) => { const n = Number(String(v ?? '').replace(/[^0-9.]/g, '')); return isFinite(n) && n > 1 ? n : null; };
// Contractor names in some feeds carry the state license: "JERRY JELINEK LLC_CGC1528950".
export function splitLicense(name: string): { name: string; license: string | null } {
  const m = name.match(/^(.*?)[\s_-]+((?:CGC|CBC|CRC|CCC|CUC|CAC|CFC|CPC|EC|ES|EF|CMC|CVC|CBA|CGA|RG|RB|RR)\d{5,8})$/i);
  return m ? { name: m[1].trim(), license: m[2].toUpperCase() } : { name, license: null };
}
export function inferWork(text: string): string {
  const t = text.toUpperCase();
  if (/DEMOLI|\bDEMO\b|WRECK/.test(t)) return 'Demolition';
  if (/\bADDITION\b(?!AL)/.test(t)) return 'Addition';
  if (/\bNEW\b|\bSHELL\b|NEW CONSTRUCTION|NEW BUILDING|GROUND UP/.test(t)) return 'New';
  if (/ALTER|REMODEL|RENOVAT|INTERIOR|BUILD.?OUT|TENANT|CONVERSION|IMPROVEMENT|FIT.?OUT|\bTI\b/.test(t)) return 'Alteration';
  if (/REPAIR|RESTOR|RECERT|MILESTONE|STRUCTURAL|SPALL|CONCRETE/.test(t)) return 'Repair';
  return 'Other';
}

export function normalizeArcgisPermit(a: any, cfg: ArcgisPermitConfig, now = Date.now()): GPermit {
  const f = cfg.fields;
  const names = (k: string) => { const v = f[k]; return v == null ? [] : Array.isArray(v) ? v : [v]; };
  const first = (k: string) => { for (const n of names(k)) { const s = clean(a[n]); if (s && !BLANK.test(s)) return s; } return ''; };
  const joined = (k: string) => [...new Set(names(k).map(n => clean(a[n])).filter(s => s && !BLANK.test(s)))].join(' — ');
  const dateOf = (k: string) => { for (const n of names(k)) { const d = permitDate(a[n], now); if (d) return d; } return null; };
  const number = first('number');
  const lic = splitLicense(first('contractor'));
  const type = joined('type').replace(/^\d+\s*-\s*/, ''), detail = joined('description'), use = joined('use').replace(/^\d+\s*-\s*/, '');
  const parcel = first('parcel') || null;
  const fill = (tpl?: string) => tpl ? tpl.replace('{layer}', cfg.layer).replace('{number}', encodeURIComponent(number)).replace('{parcel}', encodeURIComponent((parcel || '').replace(/\s+/g, ''))) : null;
  // no public record page: the layer's own query page for this permit is still a stable, citable link
  const numField = names('number')[0];
  const recordUrl = number && numField ? `${cfg.layer}/query?where=${encodeURIComponent(`${numField}='${number.replace(/'/g, "''")}'`)}&outFields=*&returnGeometry=false&f=html` : null;
  const declared = inferWork(first('worktype'));
  const caddr = joined('contractor_address').replace(/ — /g, ', ');
  const sqft = money(first('sqft'));
  return {
    number, group: first('group') || number, type, use, detail,
    worktype: declared !== 'Other' ? declared : inferWork(`${type} ${detail}`), appType: type,
    address: first('address'), owner: first('owner'),
    contractor: lic.name, phone: first('contractor_phone') || null, email: first('contractor_email')?.toLowerCase() || null,
    contractorAddress: caddr || null, license: first('contractor_license') || lic.license,
    value: money(first('value')), status: first('status') || (dateOf('issued') ? 'issued' : 'in review'),
    processed: dateOf('applied') || dateOf('issued'), issued: dateOf('issued'), project: first('project') || detail,
    sqft: sqft && sqft > 1 ? sqft : null, provider: null, parcel,
    architect: first('architect') || null, engineer: first('engineer') || null, applicant: first('applicant') || null,
    link: first('link') || fill(cfg.link) || recordUrl,
    county: first('county').replace(/\s+county$/i, '') || null, acres: money(first('acres')),
  };
}

export function groupPermitsBy(list: GPermit[]): GPermit[][] {
  const g = new Map<string, GPermit[]>();
  for (const x of list) { if (!g.has(x.group)) g.set(x.group, []); g.get(x.group)!.push(x); }
  return [...g.values()].map(v => v.sort((a, b) => (b.value || 0) - (a.value || 0)));
}

// Permit types with no cutting, coring or removal in them (trade-only work), and homeowner work.
const TRADE_TYPE = /\b(electric\w*|plumb\w*|mechanical|a\/c|hvac|air cond\w*|gas|fire alarm|fire sprinkler|sprinklers?|suppression|low voltage|roof\w*|pool|spa|signs?|fenc\w*|irrigation|solar|elevators?|boilers?|tree|landscap\w*|special events?|tents?|business tax|wells?|shutters?|awnings?|screen\w*|windows?|doors?|generators?|backflow|flagpole|play equipment|shed|carport|loma|lomr|rv permit|flow test|sub-?contractor|annual facility|dock|seawall|boat ?lift|antenna|cell tower|communication tower)\b/i;
const STRUCT = /\b(demoli\w*|concrete|structural|slab|foundation|new (?:building|construction|commercial)|shell|addition|interior|build-?out|renovat\w*|remodel\w*|alteration|tenant|restaurant|office|school|hospital|warehouse|retail|apartments?|multi-?family|hotel|parking (?:garage|deck|structure)|bank|church|clinic|store|industrial|assembly|mercantile|educational|institutional|business|storage|factory)\b/i;
const SKIP_DESC = /\b(re-?roof\w*|roof (?:replacement|repair|over)|pools?|swimming|tents?|signs?|fenc\w*|awnings?|shutters?|solar|windows? (?:replacement|only)|door replacement|screen enclosure|a\/c change.?out|change.?out|replace same location)\b/i;
const RES = /\b(single.?family|one family|1 family|two family|duplex|townho\w*|\bsfr\b|mobile home|manufactured|man\. home|modular home|accessory dwelling|\badu\b|condo\/apt individual|living (?:area|space|room)|screened?[- ]in porch|screen(?:ed)? porch|garage conversion|bedrooms?|lanai)\b/i;
// one apartment or condo unit inside a residential building (a unit number after the street)
const UNIT_ADDR = /(?:#\s*[A-Z]?-?\d+[A-Z]?|\b(?:unit|apt|ph)\s*[A-Z]?-?\d+[A-Z]?)\s*$/i;
// descriptions that say nothing a salesperson can use
const GENERIC = /^(?:new construction commercial building|construction commercial|building commercial|commercial|permit - (?:other|commercial)|building permit|commercial building|residential)$/i;
const NOISE = /^(?:(?:pp|spc|pexp)\b\s*(?:revs?\.?\s*&\s*insp\.?)?\s*[:\-]\s*|pid\s*#?\s*\d+\s*\**\s*|private provider (?:plan review and inspections|inspections?|plan review)\s*[-:]?\s*|fema\s*[-:]\s*)+/i;
const NOT_RES = /\b(multi-?family|apartments?|commercial|mixed[- ]use|hotel|assisted living|alf|dormitor\w*|condominium building|\d{2,} units?)\b/i;

// Sub-permits pulled by trades (their work items or their company name say so); the trade is on the job but is not the builder.
const TRADE_DESC = /^(?:a\/c|air cond\w*|sheet metal|exhaust|ductwork|railings?|stairs? - metal|gas \/ diesel|tanks?|rough wiring|light (?:poles?|sockets?)|post[- ]?tension\w*|shoring|re-?shoring|curtain wall|glazing|storefront|light gauge|low voltage|fire (?:alarm|sprinkler|suppression)|sprinklers?|plumbing|electrical|mechanical|gas piping|elevators?|generators?|solar|roof\w*|windows?|doors?|signs?|fenc\w*|pools?)\b/i;
const TRADE_NAME = /\b(electric\w*|plumb\w*|mechanical|air cond\w*|a\/c|hvac|heating|cooling|refrigeration|roof\w*|glass|glazing|windows?|shutters?|fire protection|sprinkler\w*|elevators?|pools?|fenc\w*|signs?|solar|post[- ]?tension\w*|rebar|insulation|drywall|painting|flooring|tile)\b/i;
const DESIGNER = /\b(engineer\w*|civil|surveying|consult\w*|design group|kimley|horn and associates|dewberry|bowman|wsp|atkins|stantec|tetra tech|vhb|ghd|langan|architect\w*|\baia\b|planning)\b/i;
export const isTradePermit = (x: GPermit) => (TRADE_TYPE.test(x.type) && !STRUCT.test(x.type)) || (SKIP_DESC.test(x.detail) && !STRUCT.test(x.detail))
  || TRADE_DESC.test(x.detail) || (TRADE_NAME.test(x.contractor || '') && !/\b(construct\w*|builders?|general contract\w*|development)\b/i.test(x.contractor || ''));
export const pBuilder = (x: GPermit) => { const b = builderOf(x); return b && !/^(owner|self|homeowner)/i.test(b) && !DESIGNER.test(b) ? b : null; };
export const designerOf = (x: GPermit) => { const b = clean(x.contractor); return b && DESIGNER.test(b) ? b : null; };
export const leadOf = (g: GPermit[]) => g.find(x => !isTradePermit(x) && pBuilder(x)) || g.find(x => !isTradePermit(x)) || g[0];
export const valueOf = (g: GPermit[]) => Math.max(0, ...g.map(x => x.value || 0)) || null;

export function permitWanted(g: GPermit[], cfg: Pick<ArcgisPermitConfig, 'min_value' | 'min_demo_value' | 'allow_no_value'>): boolean {
  const real = g.filter(x => !isTradePermit(x));
  if (!real.length) return false;
  const lead = leadOf(g);
  if (!lead.number) return false;
  const all = `${lead.type} ${lead.use} ${lead.detail} ${lead.project}`;
  if (RES.test(all) && !NOT_RES.test(all.replace(/\bcommercial\b/gi, ""))) return false;
  if (/\b(condo\w*|apartment|residential|multi-?family)\b/i.test(all) && UNIT_ADDR.test(lead.address) && lead.worktype !== 'New') return false;
  const v = valueOf(g);
  const demo = lead.worktype === 'Demolition';
  if (v == null) return !!cfg.allow_no_value && ['New', 'Addition', 'Demolition'].includes(lead.worktype);
  return v >= (demo ? (cfg.min_demo_value ?? 50_000) : (cfg.min_value ?? 250_000));
}

const workLabel = (x: GPermit) => x.worktype === 'Alteration' ? 'Commercial alteration' : x.worktype === 'Addition' ? 'Commercial building addition'
  : x.worktype === 'Demolition' ? 'Commercial demolition' : x.worktype === 'Repair' ? 'Commercial structural repair'
  : x.worktype === 'New' ? ((x.value ?? 0) >= 5_000_000 || (x.value == null && (x.sqft ?? 0) >= 20_000) ? 'Large new building' : 'New building') : 'Commercial permit';

export function arcgisSections(g: GPermit[], cfg: ArcgisPermitConfig): Section[] {
  const out: Section[] = [];
  for (const x of g.slice(0, 6)) {
    const doc = `${cfg.jurisdiction} permit ${x.number}`, url = x.link || undefined;
    out.push({ field: 'permit work type', text: workLabel(x), doc, url }, { field: 'permit description', text: x.detail.toLowerCase(), doc, url },
      { field: 'proposed use', text: [x.use, x.type].filter(Boolean).join(' — ').toLowerCase(), doc, url });
    if (x.project && x.project !== x.detail) out.push({ field: 'project name', text: x.project.toLowerCase(), doc, url });
  }
  return out;
}

export const dbprSearch = (license: string) => `https://www.myfloridalicense.com/wl11.asp?mode=2&search=LicNbr&SID=&brd=&typ=&LicNbr=${encodeURIComponent(license)}`;

export function arcgisPayload(g: GPermit[], cls: Classification, cfg: ArcgisPermitConfig & { source_id: string; source_name: string }) {
  const x = leadOf(g), key = `${cfg.prefix}:${x.group}`;
  const url = x.link || cfg.layer;
  const total = valueOf(g);
  const stage = x.issued ? 'preconstruction' : 'permitting';
  const work = x.worktype === 'Other' ? 'commercial work' : x.worktype === 'New' ? 'new building' : x.worktype.toLowerCase();
  const place = tc(x.address.replace(/\s{2,}.*$/, '')) || 'address not listed';
  const usable = (t: string) => { const c = (t || '').replace(NOISE, '').trim(); return c && !GENERIC.test(c) && !c.includes('|') && !TRADE_DESC.test(c) ? c : ''; };
  const what = ([x, ...g].flatMap(q => [usable(q.project), usable(q.detail)]).find(t => t && t.split(' ').length >= 2) || '')
    .replace(/[()#]+/g, ' ').replace(/\s+/g, ' ').trim();
  const u0 = (x.use || '').toLowerCase().replace(/\s*\/.*$/, '').replace(/^(?:new construction|permit)\s*-?\s*/, '').trim();
  const useLabel = !u0 || GENERIC.test(u0) || /^(?:commercial|other|remodel|addition|alteration)$/.test(u0) ? '' : u0;
  const short = (t: string, n = 90) => t.length <= n ? t : t.slice(0, n).replace(/\s+\S*$/, '') + '…';
  const name = what && what.split(' ').length >= 2 ? tc(short(what)) : `Commercial ${work}${useLabel ? `, ${useLabel}` : ''}`;
  const more = g.length > 1 ? ` (${g.length} permits)` : '';
  const title = `${name} (${work}, ${place})${more}`.slice(0, 160);
  const gc = g.find(p => !isTradePermit(p) && pBuilder(p)) || g.find(p => pBuilder(p) && !isTradePermit(p));
  const company = gc ? tc(pBuilder(gc)!.replace(/\s*\bDBA:.*$/i, '')) : null;
  const m = total ? `$${Math.round(total).toLocaleString('en-US')}` : null;
  const src = `${cfg.jurisdiction} permit`;
  const st: Stakeholder[] = [];
  if (x.owner && x.owner.length > 2) st.push({ role: 'owner', name: tc(x.owner), source: src, url });
  if (gc && company) st.push({ role: 'contractor', name: company, phone: gc.phone, email: gc.email,
    address: gc.contractorAddress ? tc(gc.contractorAddress) : null,
    source: `${src} ${gc.number}${gc.license ? ` · FL license ${gc.license}` : ''}`, url: gc.license ? dbprSearch(gc.license) : (gc.link || url) });
  const arch = g.map(p => p.architect).find(Boolean), eng = g.map(p => p.engineer || designerOf(p)).find(Boolean);
  if (arch) st.push({ role: ENGINEER.test(arch) ? 'engineer' : 'architect', name: tc(arch), source: src, url });
  if (eng && eng !== arch) st.push({ role: 'engineer', name: tc(eng), source: src, url });
  const appl = g.map(p => p.applicant).find(a => a && a.toUpperCase() !== (company || '').toUpperCase() && a.toUpperCase() !== x.owner.toUpperCase());
  if (appl) st.push({ role: 'applicant', name: tc(appl), source: src, url });
  for (const p of g) if (p !== gc && isTradePermit(p) && pBuilder(p))
    st.push({ role: 'contractor', name: `${tc(pBuilder(p)!)} (trade: ${(p.type || p.detail).toLowerCase().slice(0, 40)})`, phone: p.phone, email: p.email, source: `${src} ${p.number}`, url: p.link || url });
  const county = x.county || cfg.county;
  const parcelUrl = x.parcel && cfg.parcel_link ? cfg.parcel_link.replace('{parcel}', encodeURIComponent(x.parcel.replace(/\s+/g, ''))) : null;
  const p: Record<string, unknown> = {
    external_key: key, alt_keys: [...new Set(g.map(q => `${cfg.prefix}:${q.number}`))].filter(k => k !== key),
    source_id: cfg.source_id, source_url: url, source_name: cfg.source_name, solicitation_no: null,
    title, short_title: title.length > 60 ? title.slice(0, 57) + '...' : title,
    owner_name: x.owner ? tc(x.owner) : null,
    level: /\b(county|city of|state of|united states|school board|authority|district)\b/i.test(x.owner) ? 'Local' : 'Private',
    city: cfg.city || null, county, region: regionForCounty(county),
    location_text: `${place}, ${cfg.city ? `${cfg.city}, ` : ''}${county} County`, stage,
    status_text: (g.length > 1 ? `${g.length} permits on ${x.group}: ${g.map(q => `${q.number} (${q.status.toLowerCase()})`).join(', ')}`
      : `Commercial ${work} permit ${x.number}: ${x.status.toLowerCase()}${x.processed ? `, applied ${x.processed}` : ''}${x.issued ? `, issued ${x.issued}` : ''}`).slice(0, 400),
    project_value: total, value_label: m ? `${m} permit valuation` : null,
    published_at: g.map(q => q.processed).filter(Boolean).sort()[0] || null,
    size_note: [x.sqft && `${x.sqft.toLocaleString('en-US')} sq ft`, x.use && tc(x.use)].filter(Boolean).join(' · ') || null,
    source_summary: `${cfg.jurisdiction} permit ${g.map(q => q.number).slice(0, 6).join(', ')} (${x.type || 'building'}${x.use ? `, ${x.use.toLowerCase()}` : ''}): ` +
      `${(x.detail || 'no description').toLowerCase().slice(0, 300)}. Builder of record: ${company || (x.contractor ? `not a GC (${tc(x.contractor)})` : 'owner-builder or not listed')}` +
      `${gc?.license ? ` (FL license ${gc.license})` : ''}.${parcelUrl ? ` Parcel ${x.parcel}.` : ''}`,
    services_likely: cls.services, relevance: cls.relevance, relevance_score: cls.score, evidence: cls.evidence, category: cls.category, review_reason: cls.reason,
    pocs: company && (gc?.phone || gc?.email) ? [{ name: company, title: 'Permit contractor of record', phone: gc!.phone, email: gc!.email }] : [],
    extras: { stakeholders: st, parcel_id: x.parcel, signal_type: 'permit' },
  };
  if (cls.relevance !== 'low') p.opportunity = company ? {
    kind: 'private_project', approach: 'approach_prime', title: `${company} — ${name}`.slice(0, 200), company_name: company, company_phone: gc!.phone,
    company_address: gc!.contractorAddress ? tc(gc!.contractorAddress) : null,
    next_action: nextActionFor(stage, 'approach_prime', { company, services: cls.services }), services: cls.services,
  } : {
    kind: 'private_project', approach: 'approach_developer', title: `${x.owner ? tc(x.owner) + ' — ' : ''}${name}`.slice(0, 200),
    next_action: `No general contractor on the ${cfg.jurisdiction} permit yet: call the owner${arch ? ' or the architect' : ''} to find out who is building it.`, services: cls.services,
  };
  return p;
}

// ---------------------------------------------------------------- site-development permits (water management district ERPs) as Early signals
// A stormwater (ERP) application is filed while the site plan is being engineered, months before a building permit. It names the
// owner and the applicant (usually the civil engineer) and covers every county in the district, not only cities with open permit data.
const ERP_SKIP = /\b(mitigation bank|wetland determination|exemption|silvicultur\w*|dock|boat ?(?:lift|ramp)|seawall|shoreline|dredg\w*|living shoreline|aquatic|pond (?:maintenance|dredging)|well|single[- ]family (?:home|residence)|lot \d+|transfer)\b/i;
const RES_DEV = /\b(subdivision|unit \d+\w*|phases? \d+\w*\s*(?:lots|homes)|homes?|townhomes?|estates|preserve at|villas|residences|lots?\b|single[- ]family|plantation|reserve|landing|cove|trails?\b|meadows|hammock|ranch)\b/i;
const NONRES_WORD = /\b(commercial|office|retail|restaurant|hotel|warehouse|industrial|logistics|distribution|manufactur\w*|plant|facility|center|centre|hospital|medical|clinic|school|college|university|campus|church|bank|car wash|collision|dealership|storage|apartments?|multi-?family|mixed[- ]use|station|terminal|airport|port|hangar|laborator\w*|data center|stadium|arena|park and ride|parking|garage|shopping|plaza|market|store|mall|complex|sports|recreation\w*|assisted living|senior living|memory care|inspired living|library|courthouse|jail|fire station|police|infrastructure|treatment plant|reclamation|lift station|pump station|substation|elementary|middle school|high school|academy|hospice|fitness|gym|theater|cinema|museum|convention|airport|spaceport|launch|publix|walmart|costco|wawa|racetrac|7-eleven|buc-ee'?s|target|lowe'?s|home depot|amazon|fedex|ups)\b/i;
const ROADWORK = /\b(sr|state road|cr|county road|us|i-\d+|interstate|road|rd|blvd|boulevard|parkway|pkwy|avenue|ave|street|st|highway|hwy|bridge|interchange|widening|extension|intersection|expressway|turnpike|trail)\b/i;
const PUBLIC_OWNER = /\b(fdot|department of transportation|expressway|turnpike|county|city of|town of|village of|school board|district|authority|university|state of florida|united states)\b/i;
export function erpWanted(g: GPermit[]): boolean {
  const x = g[0];
  const text = `${x.project} ${x.detail} ${x.type}`;
  if (!x.number || ERP_SKIP.test(text)) return false;
  return true;
}
export function erpPoolWorthy(x: GPermit): boolean {
  const name = `${x.project} ${x.detail}`;
  // districts that record a land use: commercial, industrial, institutional and public works sites count, homes and farms do not
  if (/\b(commercial|industrial|institutional|government|transportation|utilit\w*|mixed|public)\b/i.test(x.use) && !ERP_SKIP.test(name)) return true;
  if (/^(residential|agricultur\w*|mitigation|recreational.*|conservation|silvicultur\w*)$/i.test(x.use.trim()) && !NONRES_WORD.test(name)) return false;
  if (NONRES_WORD.test(name) && !/\b(single[- ]family|townhomes?)\b/i.test(name)) return true;
  return PUBLIC_OWNER.test(`${x.owner} ${x.applicant || ''}`) && ROADWORK.test(name) && !RES_DEV.test(name);
}
export function erpSections(g: GPermit[], cfg: ArcgisPermitConfig): Section[] {
  const x = g[0], doc = `${cfg.agency || cfg.jurisdiction} permit ${x.number}`, url = x.link || undefined;
  const out: Section[] = [{ field: 'project name', text: x.project, doc, url }, { field: 'site name', text: x.detail, doc, url }, { field: 'permit type', text: x.type, doc, url }];
  // a commercial, institutional or public works site in engineering is worth a look; the label says it is inferred, not documented
  if (erpPoolWorthy(x)) out.push({ field: 'project type (inferred from the name)', text: 'site development for a large construction project', doc, url });
  return out;
}
export function erpPayload(g: GPermit[], cls: Classification, cfg: ArcgisPermitConfig & { source_id: string; source_name: string }) {
  const x = g[0], key = `${cfg.prefix}:${x.group}`;
  const county = x.county || cfg.county;
  const name = tc((x.project || x.detail || 'Site development').replace(/\s+/g, ' ').trim()).slice(0, 110);
  const agency = cfg.agency || cfg.jurisdiction;
  const kind = (cfg as any).kind_label || (/pre-?app/i.test(x.type) ? 'pre-application meeting' : /modification/i.test(x.type) ? 'permit modification' : 'stormwater permit application');
  const title = `${name} (${kind}, ${county} County)`.slice(0, 160);
  const url = x.link || cfg.layer;
  const st: Stakeholder[] = [];
  const people = (s: string | null) => (s || '').split(/\s*;\s*/).map(t => t.trim()).filter(Boolean);
  for (const o of [...new Set(people(x.owner))]) st.push({ role: 'owner', name: tc(o), source: `${agency} permit ${x.number}`, url });
  for (const a of [...new Set(people(x.applicant))]) if (!people(x.owner).some(o => o.toUpperCase() === a.toUpperCase()))
    st.push({ role: applicantRole(a), name: tc(a), source: `${agency} permit ${x.number} (applicant)`, url });
  const lead = st.find(s => s.role === 'developer' || s.role === 'owner') || st[0];
  const eng = st.find(s => s.role === 'engineer' || s.role === 'architect');
  const stage = cfg.stage || 'design';
  const p: Record<string, unknown> = {
    external_key: key, alt_keys: [...new Set(g.map(q => `${cfg.prefix}:${q.number}`))].filter(k => k !== key),
    source_id: cfg.source_id, source_url: url, source_name: cfg.source_name, solicitation_no: null,
    title, short_title: title.length > 60 ? title.slice(0, 57) + '...' : title,
    owner_name: x.owner ? tc(people(x.owner)[0]) : null,
    level: PUBLIC_OWNER.test(x.owner) ? (/\b(fdot|department of transportation|turnpike|state of florida)\b/i.test(x.owner) ? 'State' : 'Local') : 'Private',
    city: null, county, region: regionForCounty(county), location_text: `${x.detail && x.detail !== x.project ? tc(x.detail) + ', ' : ''}${county} County`, stage,
    status_text: `${x.type}: ${x.status.toLowerCase()}${x.processed ? `, received ${x.processed}` : ''}${x.issued ? `, decision ${x.issued}` : ''}`.slice(0, 400),
    project_value: null, value_label: null, published_at: x.processed,
    size_note: x.acres && x.acres < 5000 ? `${x.acres.toLocaleString('en-US', { maximumFractionDigits: 1 })} acres (permit area)` : null,
    source_summary: `${agency} ${kind} ${x.number} for "${x.project || x.detail}" in ${county} County (${x.type}). Owner: ${x.owner ? tc(x.owner) : 'not listed'}; applicant: ${x.applicant ? tc(x.applicant) : 'not listed'}. ` +
      ((cfg as any).summary_note || 'A stormwater permit is filed while the site plan is engineered, before building permits; scope is inferred from the project name, never confirmed.'),
    services_likely: cls.services, relevance: cls.relevance, relevance_score: cls.score, evidence: cls.evidence, category: cls.category, review_reason: cls.reason,
    pocs: [], extras: { stakeholders: st, parcel_id: null, signal_type: cfg.signal_type || 'site_plan' },
  };
  if (erpPoolWorthy(x) && cls.relevance !== 'low') p.opportunity = {
    kind: 'private_project', approach: 'approach_developer', title: `${lead ? lead.name + ' — ' : ''}${name}`.slice(0, 200),
    company_name: lead && lead.role !== 'owner' ? lead.name : (lead?.name || null),
    next_action: `Site is in engineering (${kind} with ${agency}). Call ${eng ? eng.name + ' (the engineer)' : (lead?.name || 'the applicant')} to ask who will build it and when it bids; offer scanning, coring and cutting for tie-ins and demolition.`,
    services: cls.services,
  };
  return p;
}

// ---------------------------------------------------------------- county from a map location (for feeds with no county field)
// Florida county outlines come from the Census TIGERweb service once per run (about 30 KB, generalized); a point is placed by ray casting.
export type CountyShape = { name: string; rings: number[][][]; box: [number, number, number, number] };
export function countyShapes(geojsonLike: any): CountyShape[] {
  return (geojsonLike?.features || []).map((f: any) => {
    const rings: number[][][] = f.geometry?.rings || [];
    let x0 = 180, y0 = 90, x1 = -180, y1 = -90;
    for (const r of rings) for (const [x, y] of r) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return { name: String(f.attributes?.NAME || '').replace(/\s+County$/i, ''), rings, box: [x0, y0, x1, y1] as [number, number, number, number] };
  }).filter((c: CountyShape) => c.name && c.rings.length);
}
export function countyAt(shapes: CountyShape[], lon: number, lat: number): string | null {
  if (!isFinite(lon) || !isFinite(lat)) return null;
  for (const c of shapes) {
    const [x0, y0, x1, y1] = c.box;
    if (lon < x0 || lon > x1 || lat < y0 || lat > y1) continue;
    let inside = false;
    for (const r of c.rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    if (inside) return c.name;
  }
  return null;
}
// centroid from the service, or the middle of the first ring, or a point
export function pointOf(f: any): [number, number] | null {
  if (f?.centroid && isFinite(f.centroid.x)) return [f.centroid.x, f.centroid.y];
  const g = f?.geometry;
  if (!g) return null;
  if (isFinite(g.x)) return [g.x, g.y];
  const r = g.rings?.[0];
  if (!r?.length) return null;
  let sx = 0, sy = 0; for (const [x, y] of r) { sx += x; sy += y; }
  return [sx / r.length, sy / r.length];
}
