-- More Tyler EnerGov public portals (2026-12-21): Miami Gardens, Oakland Park, Maitland, Winter Springs, Zephyrhills, Town of Palm Beach, Surfside, Sanibel, South Pasadena.
-- All EnerGov sources look back 21 days (was 10) so slower cities still surface their commercial permits.
insert into public.sources (id, name, url, kind, category, method, geography, project_types, counties, coverage, schedule_note, access_notes, config)
select v.id, v.name, v.url, 'automated', 'Private construction', 'Permit portal (Tyler EnerGov public search)', v.geo,
  'Commercial and multifamily new buildings, additions, alterations and demolitions, with value, contractor, owner and parcel', array[v.county],
  'Commercial and structural permits applied for in the last 10 days, valued at $250,000 and up ($50,000 for demolition). Homeowner and trade-only permits are left out before details are read.',
  'Daily with the morning collection.', v.geo || ' EnerGov Citizen Self Service, public search, no login.',
  jsonb_build_object('adapter','energov','base',v.base,'tenant_name',split_part(v.tenant,'|',1),'tenant_url',split_part(v.tenant,'|',2),'jurisdiction',v.jur,'county',v.county,'city',v.city,'prefix',v.prefix,
    'min_value',250000,'min_demo_value',50000,'lookback_days',10,'max_pages',12,'max_details',40,'gap_ms',400,'max_requests',170,'expect_new_days',10)
from (values
 ('miamigardens_permits','City of Miami Gardens building permits','https://miamigardensfl-energovpub.tylerhost.net/apps/selfservice#/home','City of Miami Gardens (Miami-Dade County)',
   'https://miamigardensfl-energovpub.tylerhost.net/apps/selfservice','MiamiGardensFLProd|MiamiGardensFLProd','City of Miami Gardens','Miami-Dade','Miami Gardens','mgardens'),
 ('oaklandpark_permits','City of Oakland Park building permits','https://oaklandparkfl-energovweb.tylerhost.net/apps/selfservice#/home','City of Oakland Park (Broward County)',
   'https://oaklandparkfl-energovweb.tylerhost.net/apps/selfservice','EnerGovProd|home','City of Oakland Park','Broward','Oakland Park','oakpark'),
 ('maitland_permits','City of Maitland building permits','https://maitlandfl-energovpub.tylerhost.net/apps/selfservice#/home','City of Maitland (Orange County)',
   'https://maitlandfl-energovpub.tylerhost.net/apps/selfservice','MaitlandFLProd|MaitlandFLProd','City of Maitland','Orange','Maitland','maitland'),
 ('wintersprings_permits','City of Winter Springs building permits','https://winterspringsfl-energovweb.tylerhost.net/apps/selfservice#/home','City of Winter Springs (Seminole County)',
   'https://winterspringsfl-energovweb.tylerhost.net/apps/selfservice','EnerGovProd|Home','City of Winter Springs','Seminole','Winter Springs','wsprings'),
 ('zephyrhills_permits','City of Zephyrhills building permits','https://zephyrhillsfl-energovweb.tylerhost.net/apps/selfservice#/home','City of Zephyrhills (Pasco County)',
   'https://zephyrhillsfl-energovweb.tylerhost.net/apps/selfservice','EnerGovProd|EnerGovProd','City of Zephyrhills','Pasco','Zephyrhills','zephyr'),
 ('palmbeachtown_permits','Town of Palm Beach building permits','https://townofpalmbeachfl-energovweb.tylerhost.net/apps/selfservice#/home','Town of Palm Beach (Palm Beach County)',
   'https://townofpalmbeachfl-energovweb.tylerhost.net/apps/selfservice','TownofPalmBeachFL|TownofPalmBeachFL','Town of Palm Beach','Palm Beach','Palm Beach','pbtown'),
 ('surfside_permits','Town of Surfside building permits','https://surfsidefl-energovpub.tylerhost.net/apps/selfservice#/home','Town of Surfside (Miami-Dade County)',
   'https://surfsidefl-energovpub.tylerhost.net/apps/selfservice','SurfsideFLProd|SurfsideFLProd','Town of Surfside','Miami-Dade','Surfside','surfside'),
 ('sanibel_permits','City of Sanibel building permits','https://sanibelfl-energovweb.tylerhost.net/apps/selfservice#/home','City of Sanibel (Lee County)',
   'https://sanibelfl-energovweb.tylerhost.net/apps/selfservice','EnerGovProd|home','City of Sanibel','Lee','Sanibel','sanibel'),
 ('southpasadena_permits','City of South Pasadena building permits','https://southpasadenafl-energovweb.tylerhost.net/apps/selfservice#/home','City of South Pasadena (Pinellas County)',
   'https://southpasadenafl-energovweb.tylerhost.net/apps/selfservice','SouthPasadenaFLProd|SouthPasadenaFLProd','City of South Pasadena','Pinellas','South Pasadena','spasadena')
) v(id, name, url, geo, base, tenant, jur, county, city, prefix)
on conflict (id) do update set name = excluded.name, url = excluded.url, method = excluded.method, geography = excluded.geography,
  project_types = excluded.project_types, counties = excluded.counties, coverage = excluded.coverage, access_notes = excluded.access_notes,
  schedule_note = excluded.schedule_note, config = public.sources.config || excluded.config;

insert into public.coverage_registry (county, jurisdiction, data_type, source_id, url, method, scope_note, restrictions, status, business_value, checked_at)
select county, jur, 'permits', id, url, 'Permit portal (Tyler EnerGov public search)', 'All permits; value and contacts read for commercial and structural ones',
  'Contractor phone is not published in the portal', null, 0, '2026-12-21'
from (values ('Miami-Dade','City of Miami Gardens','miamigardens_permits','https://miamigardensfl-energovpub.tylerhost.net/apps/selfservice#/home'),
             ('Broward','City of Oakland Park','oaklandpark_permits','https://oaklandparkfl-energovweb.tylerhost.net/apps/selfservice#/home'),
             ('Orange','City of Maitland','maitland_permits','https://maitlandfl-energovpub.tylerhost.net/apps/selfservice#/home'),
             ('Seminole','City of Winter Springs','wintersprings_permits','https://winterspringsfl-energovweb.tylerhost.net/apps/selfservice#/home'),
             ('Pasco','City of Zephyrhills','zephyrhills_permits','https://zephyrhillsfl-energovweb.tylerhost.net/apps/selfservice#/home'),
             ('Palm Beach','Town of Palm Beach','palmbeachtown_permits','https://townofpalmbeachfl-energovweb.tylerhost.net/apps/selfservice#/home'),
             ('Miami-Dade','Town of Surfside','surfside_permits','https://surfsidefl-energovpub.tylerhost.net/apps/selfservice#/home'),
             ('Lee','City of Sanibel','sanibel_permits','https://sanibelfl-energovweb.tylerhost.net/apps/selfservice#/home'),
             ('Pinellas','City of South Pasadena','southpasadena_permits','https://southpasadenafl-energovweb.tylerhost.net/apps/selfservice#/home')) v(county, jur, id, url)
on conflict (county, jurisdiction, data_type) do update set source_id = excluded.source_id, url = excluded.url, method = excluded.method, scope_note = excluded.scope_note,
  restrictions = excluded.restrictions, status = excluded.status, business_value = excluded.business_value, checked_at = excluded.checked_at;

update public.sources set config = config || '{"lookback_days":21,"max_pages":15}'::jsonb where config->>'adapter' = 'energov';
