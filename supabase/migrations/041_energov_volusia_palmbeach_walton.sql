-- More Tyler EnerGov public portals found on 2026-12-21 (Deltona, New Smyrna Beach, Ormond Beach, Palm Beach Gardens, Riviera Beach, Walton County).
insert into public.sources (id, name, url, kind, category, method, geography, project_types, counties, coverage, schedule_note, access_notes, config)
select v.id, v.name, v.url, 'automated', 'Private construction', 'Permit portal (Tyler EnerGov public search)', v.geo,
  'Commercial and multifamily new buildings, additions, alterations and demolitions, with value, contractor, owner and parcel', array[v.county],
  'Commercial and structural permits applied for in the last 10 days, valued at $250,000 and up ($50,000 for demolition). Homeowner and trade-only permits are left out before details are read.',
  'Daily with the morning collection.', v.geo || ' EnerGov Citizen Self Service, public search, no login.',
  jsonb_build_object('adapter','energov','base',v.base,'tenant_name',split_part(v.tenant,'|',1),'tenant_url',split_part(v.tenant,'|',2),'jurisdiction',v.jur,'county',v.county,'city',v.city,'prefix',v.prefix,
    'min_value',250000,'min_demo_value',50000,'lookback_days',10,'max_pages',12,'max_details',40,'gap_ms',400,'max_requests',170,'expect_new_days',10)
from (values
 ('deltona_permits','City of Deltona building permits','https://deltonafl-energovweb.tylerhost.net/apps/selfservice#/home','City of Deltona (Volusia County)',
   'https://deltonafl-energovweb.tylerhost.net/apps/selfservice','Prod|Home','City of Deltona','Volusia','Deltona','deltona'),
 ('newsmyrna_permits','City of New Smyrna Beach building permits','https://newsmyrnabeachfl-energovweb.tylerhost.net/apps/selfservice#/home','City of New Smyrna Beach (Volusia County)',
   'https://newsmyrnabeachfl-energovweb.tylerhost.net/apps/selfservice','EnerGovProd|home','City of New Smyrna Beach','Volusia','New Smyrna Beach','nsb'),
 ('ormond_permits','City of Ormond Beach building permits','https://ormondbeachfl-energovweb.tylerhost.net/apps/selfservice#/home','City of Ormond Beach (Volusia County)',
   'https://ormondbeachfl-energovweb.tylerhost.net/apps/selfservice','OrmondBeachFLProd|OrmondBeachFLProd','City of Ormond Beach','Volusia','Ormond Beach','ormond'),
 ('pbgardens_permits','City of Palm Beach Gardens building permits','https://palmbeachgardensfl-energovweb.tylerhost.net/apps/selfservice#/home','City of Palm Beach Gardens (Palm Beach County)',
   'https://palmbeachgardensfl-energovweb.tylerhost.net/apps/selfservice','EnerGovProd|home','City of Palm Beach Gardens','Palm Beach','Palm Beach Gardens','pbg'),
 ('riviera_permits','City of Riviera Beach building permits','https://rivierabeachfl-energovweb.tylerhost.net/apps/selfservice#/home','City of Riviera Beach (Palm Beach County)',
   'https://rivierabeachfl-energovweb.tylerhost.net/apps/selfservice','City of Riviera Beach, FL|Home','City of Riviera Beach','Palm Beach','Riviera Beach','riviera'),
 ('walton_permits','Walton County building permits','https://waltoncountyfl-energovweb.tylerhost.net/apps/selfservice#/home','Walton County (county-issued permits)',
   'https://waltoncountyfl-energovweb.tylerhost.net/apps/selfservice','EnerGovProd|home','Walton County','Walton',null,'walton')
) v(id, name, url, geo, base, tenant, jur, county, city, prefix)
on conflict (id) do update set name = excluded.name, url = excluded.url, method = excluded.method, geography = excluded.geography,
  project_types = excluded.project_types, counties = excluded.counties, coverage = excluded.coverage, access_notes = excluded.access_notes,
  schedule_note = excluded.schedule_note, config = public.sources.config || excluded.config;

insert into public.coverage_registry (county, jurisdiction, data_type, source_id, url, method, scope_note, restrictions, status, business_value, checked_at)
select county, jur, 'permits', id, url, 'Permit portal (Tyler EnerGov public search)', 'All permits; value and contacts read for commercial and structural ones',
  'Contractor phone is not published in the portal', null, 0, '2026-12-21'
from (values ('Volusia','City of Deltona','deltona_permits','https://deltonafl-energovweb.tylerhost.net/apps/selfservice#/home'),
             ('Volusia','City of New Smyrna Beach','newsmyrna_permits','https://newsmyrnabeachfl-energovweb.tylerhost.net/apps/selfservice#/home'),
             ('Volusia','City of Ormond Beach','ormond_permits','https://ormondbeachfl-energovweb.tylerhost.net/apps/selfservice#/home'),
             ('Palm Beach','City of Palm Beach Gardens','pbgardens_permits','https://palmbeachgardensfl-energovweb.tylerhost.net/apps/selfservice#/home'),
             ('Palm Beach','City of Riviera Beach','riviera_permits','https://rivierabeachfl-energovweb.tylerhost.net/apps/selfservice#/home'),
             ('Walton','Walton County','walton_permits','https://waltoncountyfl-energovweb.tylerhost.net/apps/selfservice#/home')) v(county, jur, id, url)
on conflict (county, jurisdiction, data_type) do update set source_id = excluded.source_id, url = excluded.url, method = excluded.method, scope_note = excluded.scope_note,
  restrictions = excluded.restrictions, status = excluded.status, business_value = excluded.business_value, checked_at = excluded.checked_at;
