-- Statewide coverage, part 4: Tyler EnerGov public permit portals (Citizen Self Service). Many Florida cities and counties
-- publish every permit there with no login; the refresh job uses the same search the portal's own page makes, newest first,
-- and reads value and contacts only for commercial and structural permits. One row per jurisdiction.

insert into public.sources (id, name, url, kind, category, method, geography, project_types, counties, coverage, schedule_note, access_notes, config) values
 ('clay_permits', 'Clay County building permits', 'https://claycountyfl-energovpub.tylerhost.net/apps/SelfService#/home',
  'automated', 'Private construction', 'County permit portal (Tyler EnerGov public search)', 'Clay County (county-issued permits)',
  'Commercial and multifamily new buildings, additions, alterations and demolitions, with value, contractor, owner and parcel',
  array['Clay'],
  'Commercial and structural permits applied for in the last 10 days, valued at $250,000 and up ($50,000 for demolition). Homeowner and trade-only permits are left out before details are read.',
  'Daily with the morning collection.', 'Clay County EnerGov Citizen Self Service, public search, no login.',
  '{"adapter":"energov","base":"https://claycountyfl-energovpub.tylerhost.net/apps/selfservice","tenant_name":"ClayCountyFL","tenant_url":"ClayCountyFL",
    "jurisdiction":"Clay County","county":"Clay","prefix":"clay","min_value":250000,"min_demo_value":50000,"lookback_days":10,"max_pages":10,"max_details":40,
    "gap_ms":400,"max_requests":160,"expect_new_days":10}')
on conflict (id) do update set name = excluded.name, url = excluded.url, method = excluded.method, geography = excluded.geography,
  project_types = excluded.project_types, counties = excluded.counties, coverage = excluded.coverage, access_notes = excluded.access_notes,
  schedule_note = excluded.schedule_note, config = public.sources.config || excluded.config;

insert into public.coverage_registry (county, jurisdiction, data_type, source_id, url, method, scope_note, restrictions, status, business_value, checked_at) values
 ('Clay', 'Clay County', 'permits', 'clay_permits', 'https://claycountyfl-energovpub.tylerhost.net/apps/SelfService#/home',
  'County permit portal (Tyler EnerGov public search)', 'All county permits; value and contacts read for commercial and structural ones', 'Contractor phone is not published in the portal', null, 0, '2026-12-21')
on conflict (county, jurisdiction, data_type) do update set source_id = excluded.source_id, url = excluded.url, method = excluded.method, scope_note = excluded.scope_note,
  restrictions = excluded.restrictions, status = excluded.status, business_value = excluded.business_value, checked_at = excluded.checked_at;
