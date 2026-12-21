-- Statewide coverage, part 7: Southwest Florida WMD stormwater (ERP) permits. The district's map servers are down, but it publishes
-- the full ERP layer daily as a zipped shapefile on ArcGIS Online; the refresh job reads only the attribute table (.dbf) out of it
-- with range requests. This first row has no field map: its first run records the table's column names so the map can be set.
insert into public.sources (id, name, url, kind, category, method, geography, project_types, counties, coverage, schedule_note, access_notes, config) values
 ('swfwmd_erp', 'Southwest Florida WMD site permits (stormwater ERP)', 'https://www.arcgis.com/home/item.html?id=070968795b44403292f3d2a0a6975242',
  'automated', 'Early signals', 'Water management district daily file (zipped shapefile, attribute table only)', 'Southwest Florida Water Management District: Tampa Bay, Sarasota, Manatee, Polk and the Nature Coast',
  'ERP applications and permits for site development: commercial, industrial, institutional, multifamily and road projects',
  array['Hillsborough','Pinellas','Pasco','Hernando','Citrus','Levy','Sumter','Marion','Polk','Manatee','Sarasota','Hardee','DeSoto','Charlotte','Highlands','Lake'],
  'Applications received in the last 45 days. Commercial, institutional and public works sites go to the pool; home subdivisions stay on Early signals.',
  'Daily with the morning collection.', 'SWFWMD open data file on ArcGIS Online (erp.zip, about 78 MB, refreshed daily). Only the attribute table is read, by partial download.',
  '{"adapter":"zipdbf","mode":"early_signal","stage":"design","signal_type":"site_plan","agency":"Southwest Florida WMD",
    "url":"https://www.arcgis.com/sharing/rest/content/items/070968795b44403292f3d2a0a6975242/data","entry":"\\.dbf$",
    "jurisdiction":"Southwest Florida Water Management District","county":"Hillsborough","prefix":"swf",
    "lookback_days":45,"max_new_per_run":80,"expect_new_days":10,"max_requests":160}')
on conflict (id) do update set name = excluded.name, url = excluded.url, category = excluded.category, method = excluded.method, geography = excluded.geography,
  project_types = excluded.project_types, counties = excluded.counties, coverage = excluded.coverage, access_notes = excluded.access_notes,
  schedule_note = excluded.schedule_note, config = public.sources.config || excluded.config;
