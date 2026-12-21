// Tyler EnerGov "Citizen Self Service" portals: many Florida cities and counties publish every permit through this public,
// no-login search (the same calls the portal's own search page makes). One adapter, one config row per jurisdiction:
// search newest applications first, keep commercial and structural work, then read the value and contacts of those only.
import type { ArcgisPermitConfig, GPermit } from './arcgis_permits.ts';
import { splitLicense } from './arcgis_permits.ts';

export interface EnerGovConfig extends Omit<ArcgisPermitConfig, 'adapter' | 'layer' | 'date_field' | 'fields'> {
  adapter: 'energov';
  base: string;                        // e.g. https://energovweb.capecoral.gov/EnerGovProd/selfservice
  tenant_id?: string; tenant_name: string; tenant_url?: string;
  include?: string;                    // regex on permit type + work class + description that marks commercial/structural work
  exclude?: string;                    // regex that drops trade-only and homeowner work before details are read
  page_size?: number; max_details?: number;
}
export const energovHeaders = (c: EnerGovConfig) => ({ tenantId: c.tenant_id || '1', tenantName: c.tenant_name, 'Tyler-TenantUrl': c.tenant_url || c.tenant_name });
export function energovSearchBody(page: number, size: number) {
  return {
    Keyword: '', ExactMatch: false, SearchModule: 1, FilterModule: 2, SearchMainAddress: false, PlanCriteria: {},
    PermitCriteria: { PermitNumber: null, PermitTypeId: 'none', PermitWorkclassId: 'none', PermitStatusId: 'none', ProjectName: null, IssueDateFrom: null, IssueDateTo: null,
      Address: null, Description: null, ExpireDateFrom: null, ExpireDateTo: null, FinalDateFrom: null, FinalDateTo: null, ApplyDateFrom: null, ApplyDateTo: null,
      SearchMainAddress: false, ContactId: null, TypeId: null, WorkClassIds: null, ParcelNumber: null, ExcludeCases: null, EnableDescriptionSearch: false,
      PageNumber: page, PageSize: size, SortBy: 'ApplyDate', SortAscending: false },
    InspectionCriteria: {}, CodeCaseCriteria: {}, RequestCriteria: {}, BusinessLicenseCriteria: {}, ProfessionalLicenseCriteria: {}, LicenseCriteria: {}, ProjectCriteria: {},
    PlanSortList: [], PermitSortList: [], PageNumber: page, PageSize: size, SortBy: 'ApplyDate', SortAscending: false,
  };
}
const DEFAULT_INCLUDE = String.raw`commercial|non-?residential|multi-?family|apartment|new (?:building|construction)|shell|addition|alteration|remodel|renovat|tenant|build-?out|interior|demoli|foundation|site (?:work|development|improvement)|parking|structural|industrial|warehouse|office|retail|restaurant|hotel|school|church|hospital|medical`;
const DEFAULT_EXCLUDE = String.raw`residential (?:roof|re-?roof|window|door|fence|pool|screen|solar|generator|electrical|plumbing|mechanical|a\/c|repipe)|single[- ]family|one and two family|1 and 2 family|mobile home|manufactured home|\bsfd\b|\bsfr\b|re-?roof|roofing|fence|pool|spa\b|screen enclosure|shade structure|pergola|gazebo|shed|window|door|shutter|awning|solar|generator|irrigation|sign\b|signs\b|tent|special event|business tax|btr|zoning compliance|tree|dock|seawall|boat ?lift|lien|violation|a\/c change|electrical|plumbing|mechanical|gas\b|low voltage|fire alarm|sprinkler|elevator`;
const rx = (s: string) => new RegExp(s, 'i');
export function energovCandidate(e: any, c: EnerGovConfig): boolean {
  const text = `${e.CaseType || ''} ${e.CaseWorkclass || ''} ${e.Description || ''} ${e.ProjectName || ''}`;
  const kind = `${e.CaseType || ''} ${e.CaseWorkclass || ''}`;
  if (rx(c.exclude ?? DEFAULT_EXCLUDE).test(kind)) return false;
  // homes: "Building Residential - New Construction", "(Residential)" permits, unless the work is multifamily
  if (/\bresidential\b/i.test(kind) && !/multi-?family|apartment|commercial|mixed[- ]use/i.test(text)) return false;
  if (/sub[- ]?permit|zoning compliance|certificate of (?:use|occupancy)/i.test(kind)) return false;
  return rx(c.include ?? DEFAULT_INCLUDE).test(text);
}
const clean = (s: any) => String(s ?? '').replace(/\s+/g, ' ').trim();
const day = (v: any) => v ? String(v).slice(0, 10) : null;
// contacts: the contractor is a company on a "Contractor" contact; owners and applicants are kept for outreach
export function energovContacts(list: any[]) {
  const name = (x: any) => clean(x.GlobalEntityName) || clean(`${x.FirstName || ''} ${x.LastName || ''}`);
  const of = (re: RegExp, not?: RegExp) => list.filter(x => re.test(x.ContactTypeName || '') && !(not && not.test(x.ContactTypeName || ''))).map(name).filter(Boolean);
  return {
    contractor: of(/contractor|builder|general/i, /owner/i)[0] || null,
    owner: of(/owner(?!\/builder)|property owner/i)[0] || null,
    applicant: of(/applicant|agent|engineer|architect/i)[0] || null,
    ownerBuilder: list.some(x => /owner\/builder|owner builder/i.test(x.ContactTypeName || '')),
  };
}
export function normalizeEnerGov(e: any, detail: any, contacts: any[], c: EnerGovConfig): GPermit {
  const ct = energovContacts(contacts || []);
  const lic = splitLicense(ct.contractor || '');
  const d = detail || {};
  const value = Number(d.Value); const sqft = Number(d.SquareFeet);
  const work = `${e.CaseType || ''} ${e.CaseWorkclass || d.WorkClassName || ''}`;
  const inferred = /demoli/i.test(work) ? 'Demolition' : /addition/i.test(work) ? 'Addition' : /\bnew\b|shell/i.test(work) ? 'New'
    : /alter|remodel|renovat|tenant|build-?out|interior|conversion/i.test(work) ? 'Alteration' : /repair|structural|restor/i.test(work) ? 'Repair' : 'Other';
  return {
    number: clean(e.CaseNumber), group: clean(e.CaseNumber), type: clean(e.CaseType), use: clean(e.CaseWorkclass || d.WorkClassName),
    detail: clean(d.Description || e.Description), worktype: inferred, appType: clean(e.CaseType),
    address: clean(e.AddressDisplay || d.MainAddress).replace(/\s+Parcel\b/i, ''), owner: ct.owner || '',
    contractor: ct.ownerBuilder && !ct.contractor ? 'OWNER' : lic.name, phone: null, email: null, contractorAddress: null, license: lic.license,
    value: isFinite(value) && value > 1 ? value : null, status: clean(e.CaseStatus || d.PermitStatus) || 'in review',
    processed: day(e.ApplyDate), issued: day(e.IssueDate), project: clean(e.ProjectName || d.ProjectName),
    sqft: isFinite(sqft) && sqft > 1 ? sqft : null, provider: null, parcel: clean(e.MainParcel || d.MainParcelNumber) || null,
    architect: null, engineer: null, applicant: ct.applicant, link: `${c.base}#/permit/${encodeURIComponent(e.CaseId)}`,
    county: c.county, acres: null,
  };
}
