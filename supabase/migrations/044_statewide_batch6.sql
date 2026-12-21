-- Statewide coverage, part 6 (2026-12-21): EnerGov portals for Winter Park, Marion County, Altamonte Springs and Melbourne.
-- City of Tampa's GIS server refuses the refresh job's requests (HTTP 403), so that source is switched off and recorded.

insert into public.sources (id, name, url, kind, category, method, geography, project_types, counties, coverage, schedule_note, access_notes, config)
select v.id, v.name, v.url, 'automated', 'Private construction', 'Permit portal (Tyler EnerGov public search)', v.geo,
  'Commercial and multifamily new buildings, additions, alterations and demolitions, with value, contractor, owner and parcel', array[v.county],
  'Commercial and structural permits applied for in the last 21 days, valued at $250,000 and up ($50,000 for demolition). Homeowner and trade-only permits are left out before details are read.',
  'Daily with the morning collection.', v.geo || ' EnerGov Citizen Self Service, public search, no login.',
  jsonb_build_object('adapter','energov','base',v.base,'tenant_name',split_part(v.tenant,'|',1),'tenant_url',split_part(v.tenant,'|',2),'jurisdiction',v.jur,'county',v.county,'city',v.city,'prefix',v.prefix,
    'min_value',250000,'min_demo_value',50000,'lookback_days',21,'max_pages',15,'max_details',40,'gap_ms',400,'max_requests',170,'expect_new_days',14)
from (values
 ('winterpark_permits','City of Winter Park building permits','https://selfservice.cityofwinterpark.org/energov_prod/selfservice#/home','City of Winter Park (Orange County)',
   'https://selfservice.cityofwinterpark.org/energov_prod/selfservice','City of Winter Park Permitting Self Service Portal|Home','City of Winter Park','Orange','Winter Park','wpark'),
 ('marion_permits','Marion County building permits','https://selfservice.marionfl.org/energov_prod/selfservice#/home','Marion County (Marion County)',
   'https://selfservice.marionfl.org/energov_prod/selfservice','Marion County EnerGov_Prod|home','Marion County','Marion',null,'marion'),
 ('altamonte_permits','City of Altamonte Springs building permits','https://altamontefl-energovpub.tylerhost.net/apps/selfservice#/home','City of Altamonte Springs (Seminole County)',
   'https://altamontefl-energovpub.tylerhost.net/apps/selfservice','AltamonteFLProd|AltamonteFLProd','City of Altamonte Springs','Seminole','Altamonte Springs','altamonte'),
 ('melbourne_permits','City of Melbourne building permits','https://energovweb25.mlbfl.org/energov_prod/selfservice#/home','City of Melbourne (Brevard County)',
   'https://energovweb25.mlbfl.org/energov_prod/selfservice','EnerGovProd|Home','City of Melbourne','Brevard','Melbourne','melbourne')
) v(id, name, url, geo, base, tenant, jur, county, city, prefix)
on conflict (id) do update set name = excluded.name, url = excluded.url, method = excluded.method, geography = excluded.geography,
  project_types = excluded.project_types, counties = excluded.counties, coverage = excluded.coverage, access_notes = excluded.access_notes,
  schedule_note = excluded.schedule_note, config = public.sources.config || excluded.config;


insert into public.coverage_registry (county, jurisdiction, data_type, source_id, url, method, scope_note, restrictions, status, business_value, checked_at) values
 ('Orange','City of Winter Park','permits','winterpark_permits','https://selfservice.cityofwinterpark.org/energov_prod/selfservice#/home','Permit portal (Tyler EnerGov public search)','All permits; value and contacts read for commercial and structural ones','Contractor phone is not published in the portal',null,0,'2026-12-21'),
 ('Marion','Marion County','permits','marion_permits','https://selfservice.marionfl.org/energov_prod/selfservice#/home','Permit portal (Tyler EnerGov public search)','All permits; value and contacts read for commercial and structural ones','Contractor phone is not published in the portal',null,0,'2026-12-21'),
 ('Seminole','City of Altamonte Springs','permits','altamonte_permits','https://altamontefl-energovpub.tylerhost.net/apps/selfservice#/home','Permit portal (Tyler EnerGov public search)','All permits; value and contacts read for commercial and structural ones','Contractor phone is not published in the portal',null,0,'2026-12-21'),
 ('Brevard','City of Melbourne','permits','melbourne_permits','https://energovweb25.mlbfl.org/energov_prod/selfservice#/home','Permit portal (Tyler EnerGov public search)','All permits; value and contacts read for commercial and structural ones','Contractor phone is not published in the portal',null,0,'2026-12-21'),
 ('Osceola','City of Kissimmee','permits',null,'https://cityofkissimmeefl-energovweb.tylerhost.net/apps/selfservice','Permit portal (Tyler EnerGov)','All permits','Bot check ("challenge-required"); not used, never bypassed','Not yet integrated',60,'2026-12-21'),
 ('Duval','City of Jacksonville','permits',null,'https://jaxepics.coj.net/Search/AdvancedSearch/','Permit portal (JaxEPICS)','All permits','Search requires a bot-verification token; not used, never bypassed','Not yet integrated',75,'2026-12-21'),
 ('Hillsborough','City of Tampa','permits','tampa_permits','https://arcgis.tampagov.net/arcgis/rest/services/Planning/PermitsAll/FeatureServer/0','City GIS service (ArcGIS)','Active commercial permits','The city server answers the refresh job with HTTP 403 (it answers ordinary browsers); switched off rather than worked around','Requires manual acquisition',70,'2026-12-21')
on conflict (county, jurisdiction, data_type) do update set source_id = excluded.source_id, url = excluded.url, method = excluded.method, scope_note = excluded.scope_note,
  restrictions = excluded.restrictions, status = excluded.status, business_value = excluded.business_value, checked_at = excluded.checked_at;

update public.sources set enabled = false,
  access_notes = 'City of Tampa GIS, public. Switched off on 2026-12-21: the server refuses the refresh job''s requests (HTTP 403); not worked around.'
where id = 'tampa_permits';
