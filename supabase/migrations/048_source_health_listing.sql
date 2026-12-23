-- Source health: "read zero records" means the source returned nothing. The FDOT bid tabulation check reads the
-- tabulation listing (500+ entries) and only counts the ones that match a tracked contract, so a quiet week showed
-- as Degraded. A run that read its listing (fetched) is not flagged.
create or replace function private.source_health(p_id text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.sources; last_new timestamptz; last_run public.refresh_runs; n_pipeline int; expect int; v_status text; why text; zero_read boolean;
begin
  select * into s from public.sources where id = p_id;
  if s.id is null then return null; end if;
  select max(started_at) into last_new from public.refresh_runs where source_id = s.id and discovered > 0 and started_at <= now();
  select * into last_run from public.refresh_runs where source_id = s.id and status <> 'running' and started_at <= now() order by started_at desc limit 1;
  select count(*) into n_pipeline from public.projects p where p.source_id = s.id and p.merged_into is null
    and exists (select 1 from private.v_opportunities o where o.project_id = p.id and o.stage <> 'archived');
  expect := coalesce((s.config->>'expect_new_days')::int, 14);
  -- nothing read at all; a source that read its listing but had nothing to match (FDOT bid tabulations) is fine
  zero_read := last_run.status = 'success' and coalesce(last_run.examined, 0) = 0 and coalesce(last_run.fetched, 0) = 0;
  if s.kind = 'paid' then v_status := 'Unsupported'; why := 'Paid service; not collected.';
  elsif s.kind = 'needs_credentials' then v_status := 'Requires manual acquisition'; why := coalesce(s.access_notes, 'Needs a login; records are added by hand.');
  elsif s.kind <> 'automated' then v_status := 'Requires manual acquisition'; why := 'Added by hand or imported.';
  elsif not s.enabled then v_status := 'Not yet integrated'; why := 'Turned off.';
  elsif s.last_run_at is null then v_status := 'Not yet integrated'; why := 'Configured, never run.';
  elsif s.last_success_at is null or s.last_status = 'failed' then v_status := 'Failed'; why := coalesce(left(s.last_error, 160), 'Last run failed.');
  elsif s.last_success_at < now() - interval '30 hours' then v_status := 'Stale'; why := 'No successful run in 30 hours.';
  elsif zero_read then v_status := 'Degraded'; why := 'Last run succeeded but read zero records from the source. Check the feed.';
  elsif last_new is not null and last_new < now() - make_interval(days => expect) then v_status := 'Stale'; why := format('No new records in %s days (normal is within %s).', extract(day from now() - last_new)::int, expect);
  elsif s.last_status = 'partial' then v_status := 'Degraded'; why := coalesce(left(s.last_error, 160), 'Part of the last run failed.');
  else v_status := 'Healthy'; why := case when last_run.discovered > 0 then format('%s new on the last run.', last_run.discovered) else 'Working; nothing new on the last run, which is normal for this source.' end;
  end if;
  return jsonb_build_object('id', s.id, 'name', s.name, 'kind', s.kind, 'category', s.category, 'url', s.url, 'geography', s.geography, 'counties', s.counties,
    'status', v_status, 'why', why, 'last_attempt', s.last_run_at, 'last_success', s.last_success_at, 'last_new', last_new, 'expect_new_days', expect,
    'last_examined', last_run.examined, 'last_discovered', last_run.discovered, 'last_updated', last_run.updated, 'in_pipeline', n_pipeline,
    'access', s.access_notes, 'method', s.method);
end $$;
