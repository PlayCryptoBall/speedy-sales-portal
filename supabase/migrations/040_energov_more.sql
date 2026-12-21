-- More Tyler EnerGov public portals found on 2026-12-21 (St. Lucie County, Boca Raton, Hialeah).
insert into public.sources (id, name, url, kind, category, method, geography, project_types, counties, coverage, schedule_note, access_notes, config)
select v.id, v.name, v.url, 'automated', 'Private construction', 'Permit portal (Tyler EnerGov public search)', v.geo,
  'Commercial and multifamily new buildings, additions, alterations and demolitions, with value, contractor, owner and parcel', array[v.county],
  'Commercial and structural permits applied for in the last 10 days, valued at $250,000 and up ($50,000 for demolition). Homeowner and trade-only permits are left out before details are read.',
  'Daily with the morning collection.', v.geo || ' EnerGov Citizen Self Service, public search, no login.',
  jsonb_build_object('adapter','energov','base',v.base,'tenant_name',v.tenant,'tenant_url',v.tenant,'jurisdiction',v.jur,'county',v.county,'city',v.city,'prefix',v.prefix,
    'min_value',250000,'min_demo_value',50000,'lookback_days',10,'max_pages',12,'max_details',40,'gap_ms',400,'max_requests',170,'expect_new_days',10)
from (values
 ('stlucie_permits','St. Lucie County building permits','https://stluciecountyfl-energovpub.tylerhost.net/apps/selfservice#/home','St. Lucie County (county-issued permits)',
   'https://stluciecountyfl-energovpub.tylerhost.net/apps/selfservice','StLucieCountyFLProd','St. Lucie County','St. Lucie',null,'stlucie'),
 ('bocaraton_permits','City of Boca Raton building permits','https://bocaratonfl-energovpub.tylerhost.net/apps/selfservice#/home','City of Boca Raton (Palm Beach County)',
   'https://bocaratonfl-energovpub.tylerhost.net/apps/selfservice','BocaRatonFLProd','City of Boca Raton','Palm Beach','Boca Raton','boca'),
 ('hialeah_permits','City of Hialeah building permits','https://hialeahfl-energovpub.tylerhost.net/apps/selfservice#/home','City of Hialeah (Miami-Dade County)',
   'https://hialeahfl-energovpub.tylerhost.net/apps/selfservice','HialeahFLProd','City of Hialeah','Miami-Dade','Hialeah','hialeah')
) v(id, name, url, geo, base, tenant, jur, county, city, prefix)
on conflict (id) do update set name = excluded.name, url = excluded.url, method = excluded.method, geography = excluded.geography,
  project_types = excluded.project_types, counties = excluded.counties, coverage = excluded.coverage, access_notes = excluded.access_notes,
  schedule_note = excluded.schedule_note, config = public.sources.config || excluded.config;

insert into public.coverage_registry (county, jurisdiction, data_type, source_id, url, method, scope_note, restrictions, status, business_value, checked_at)
select county, jur, 'permits', id, url, 'Permit portal (Tyler EnerGov public search)', 'All permits; value and contacts read for commercial and structural ones',
  'Contractor phone is not published in the portal', null, 0, '2026-12-21'
from (values ('St. Lucie','St. Lucie County','stlucie_permits','https://stluciecountyfl-energovpub.tylerhost.net/apps/selfservice#/home'),
             ('Palm Beach','City of Boca Raton','bocaraton_permits','https://bocaratonfl-energovpub.tylerhost.net/apps/selfservice#/home'),
             ('Miami-Dade','City of Hialeah','hialeah_permits','https://hialeahfl-energovpub.tylerhost.net/apps/selfservice#/home')) v(county, jur, id, url)
on conflict (county, jurisdiction, data_type) do update set source_id = excluded.source_id, url = excluded.url, method = excluded.method, scope_note = excluded.scope_note,
  restrictions = excluded.restrictions, status = excluded.status, business_value = excluded.business_value, checked_at = excluded.checked_at;
