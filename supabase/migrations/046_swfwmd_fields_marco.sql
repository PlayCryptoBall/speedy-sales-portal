-- Southwest Florida WMD ERPs: field map set from the file's own columns (first run on 2026-12-21). Permits issued in the last 45 days;
-- each one is placed in a county from its site outline (state plane West feet). Plus the Marco Island EnerGov portal.
update public.sources set config = (config - 'diag_entry') || '{
  "date_field":"PERMIT_ISS","county_from_shape":true,"state_plane":"west","stage":"preconstruction","kind_label":"stormwater permit issued",
  "summary_note":"An issued stormwater (ERP) permit lets site construction start; scope is inferred from the project name and activity type, never confirmed.",
  "fields":{"number":"ERP_APPLIC","group":"ERP_PERMIT","project":"PROJECT_NA","owner":"PERMITTEE_","type":["ERP_PERM_1","ERP_STATUS"],"use":"ERP_ACTIVI",
    "status":"ERP_STATUS","applied":"APPLICATIO","issued":"PERMIT_ISS","acres":"PROJECT_AC","link":"ERP_EXT_UR","county":"__county"}}'::jsonb,
  coverage = 'Stormwater (ERP) permits issued in the last 45 days. Commercial, institutional and public works sites go to the pool; home subdivisions stay on Early signals.'
where id = 'swfwmd_erp';

insert into public.sources (id, name, url, kind, category, method, geography, project_types, counties, coverage, schedule_note, access_notes, config) values
 ('marco_permits', 'City of Marco Island building permits', 'https://marcoislandfl-energovpub.tylerhost.net/apps/selfservice#/home',
  'automated', 'Private construction', 'Permit portal (Tyler EnerGov public search)', 'City of Marco Island (Collier County)',
  'Commercial and multifamily new buildings, additions, alterations and demolitions, with value, contractor, owner and parcel', array['Collier'],
  'Commercial and structural permits applied for in the last 21 days, valued at $250,000 and up ($50,000 for demolition).',
  'Daily with the morning collection.', 'City of Marco Island EnerGov Citizen Self Service, public search, no login.',
  '{"adapter":"energov","base":"https://marcoislandfl-energovpub.tylerhost.net/apps/selfservice","tenant_name":"MarcoIslandFLProd","tenant_url":"MarcoIslandFLProd",
    "jurisdiction":"City of Marco Island","county":"Collier","city":"Marco Island","prefix":"marco","min_value":250000,"min_demo_value":50000,"lookback_days":21,
    "max_pages":15,"max_details":40,"gap_ms":400,"max_requests":170,"expect_new_days":21}')
on conflict (id) do update set name = excluded.name, url = excluded.url, method = excluded.method, geography = excluded.geography,
  project_types = excluded.project_types, counties = excluded.counties, coverage = excluded.coverage, access_notes = excluded.access_notes,
  schedule_note = excluded.schedule_note, config = public.sources.config || excluded.config;

insert into public.coverage_registry (county, jurisdiction, data_type, source_id, url, method, scope_note, restrictions, status, business_value, checked_at) values
 ('Collier','City of Marco Island','permits','marco_permits','https://marcoislandfl-energovpub.tylerhost.net/apps/selfservice#/home','Permit portal (Tyler EnerGov public search)',
  'All permits; value and contacts read for commercial and structural ones','Contractor phone is not published in the portal',null,0,'2026-12-21'),
 ('Multiple','Southwest Florida Water Management District (16 counties)','planning','swfwmd_erp','https://www.arcgis.com/home/item.html?id=070968795b44403292f3d2a0a6975242',
  'Water management district daily file (zipped shapefile)','Issued ERP permits with permittee, project name, activity type and record link; county from the site outline',
  'The district map servers were down on 2026-12-20/21, so the daily open-data file is read instead',null,0,'2026-12-21')
on conflict (county, jurisdiction, data_type) do update set source_id = excluded.source_id, url = excluded.url, method = excluded.method, scope_note = excluded.scope_note,
  restrictions = excluded.restrictions, status = excluded.status, business_value = excluded.business_value, checked_at = excluded.checked_at;
