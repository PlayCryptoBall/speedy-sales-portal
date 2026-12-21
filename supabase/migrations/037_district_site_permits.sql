-- Statewide coverage, part 2: stormwater (ERP) applications from the St. Johns River Water Management District as Early signals.
-- One feed covers every county in the district (Orange, Seminole, Osceola, Lake, Volusia, Brevard, Duval, St. Johns, Flagler and more),
-- including the many cities and counties that publish no permit data. Applications are filed while the site plan is engineered.

insert into public.sources (id, name, url, kind, category, method, geography, project_types, counties, coverage, schedule_note, access_notes, config) values
 ('sjrwmd_erp', 'St. Johns River WMD site permits (stormwater ERP applications)', 'https://services.arcgis.com/s8wtJX9suxFen6TA/arcgis/rest/services/Environmental_Resource_Permit_ERP/FeatureServer/0',
  'automated', 'Early signals', 'Water management district open data (ArcGIS)',
  'St. Johns River Water Management District: northeast and east-central Florida, every city and county in the district',
  'New and modified stormwater permits and pre-application meetings for site development: commercial, industrial, institutional, multifamily and road projects, with owner, applicant and engineer',
  array['Alachua','Baker','Bradford','Brevard','Clay','Duval','Flagler','Indian River','Lake','Marion','Nassau','Okeechobee','Orange','Osceola','Polk','Putnam','St. Johns','Seminole','Volusia'],
  'Applications received in the last 45 days (initial, modification and pre-application). Mitigation banks, exemptions, wetland determinations, docks and ownership transfers are left out. Commercial, institutional and public road projects go to the pool; home subdivisions stay on Early signals.',
  'Daily with the morning collection.', 'SJRWMD open data, public, no login. Updated weekly. The acreage field is unreliable and is shown only when plausible.',
  '{"adapter":"arcgis","mode":"early_signal","stage":"design","signal_type":"site_plan","agency":"St. Johns River WMD",
    "layer":"https://services.arcgis.com/s8wtJX9suxFen6TA/arcgis/rest/services/Environmental_Resource_Permit_ERP/FeatureServer/0",
    "jurisdiction":"St. Johns River Water Management District","county":"Orange","prefix":"sjr","date_field":"RECV_DT",
    "where":"SEQ_TYPE IN (''Initial Sequence'',''Pre-Application'',''Modification'') AND RULE_TYPE_DESC LIKE ''ERP%'' AND RULE_TYPE_DESC NOT LIKE ''%Determination%'' AND RULE_TYPE_DESC NOT LIKE ''%Exemption%''",
    "fields":{"number":"DTL_APP_NO","group":"OFFCL_PRMT_ID","project":"PRMT_PROJ_NM","description":"SITE_NM","type":["RULE_TYPE_DESC","SEQ_TYPE"],"owner":"OWNER","applicant":"APPLICANT",
      "county":"COUNTY","status":"PRMT_STTS","applied":"RECV_DT","issued":"PRMT_DECISION_DT","link":"LINK","acres":"PROJ_ACRES"},
    "lookback_days":45,"max_pages":2,"max_new_per_run":80,"expect_new_days":10}')
on conflict (id) do update set name = excluded.name, url = excluded.url, category = excluded.category, method = excluded.method, geography = excluded.geography,
  project_types = excluded.project_types, counties = excluded.counties, coverage = excluded.coverage, access_notes = excluded.access_notes,
  schedule_note = excluded.schedule_note, config = public.sources.config || excluded.config;

insert into public.coverage_registry (county, jurisdiction, data_type, source_id, url, method, scope_note, restrictions, status, business_value, checked_at) values
 ('Multiple', 'St. Johns River Water Management District (18 counties)', 'planning', 'sjrwmd_erp', 'https://services.arcgis.com/s8wtJX9suxFen6TA/arcgis/rest/services/Environmental_Resource_Permit_ERP/FeatureServer/0',
  'Water management district open data (ArcGIS)', 'Stormwater permit applications and pre-application meetings with owner, applicant, engineer and county', 'No valuation; scope is inferred from the project name', null, 0, '2026-12-21'),
 ('Multiple', 'Southwest Florida Water Management District (16 counties)', 'planning', null, 'https://www25.swfwmd.state.fl.us/arcgis12/rest/services',
  'District GIS server', 'ERP permits for Tampa Bay and southwest Florida', 'The district GIS server answered "could not access any server machines" on 2026-12-20; retry later', 'Not yet integrated', 85, '2026-12-21'),
 ('Multiple', 'South Florida Water Management District (16 counties)', 'planning', null, 'https://geoweb.sfwmd.gov/agsext1/rest/services',
  'District GIS server', 'ERP permits for southeast and southwest Florida', 'The district GIS server did not answer on 2026-12-20; retry later', 'Not yet integrated', 85, '2026-12-21'),
 ('Multiple', 'Florida DEP (statewide)', 'planning', null, 'https://ca.dep.state.fl.us/arcgis/rest/services/OpenData/ERP/MapServer/1',
  'State open data (ArcGIS)', 'DEP-issued environmental resource permits since 2007', 'Mostly coastal, beach and state-land work that DEP keeps; site development is permitted by the districts', 'Not yet integrated', 30, '2026-12-21')
on conflict (county, jurisdiction, data_type) do update set source_id = excluded.source_id, url = excluded.url, method = excluded.method, scope_note = excluded.scope_note,
  restrictions = excluded.restrictions, status = excluded.status, business_value = excluded.business_value, checked_at = excluded.checked_at;
