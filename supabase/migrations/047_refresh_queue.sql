-- Refresh queue. The morning collection used to start every source at the same moment. The server ran all of them in
-- one worker, that worker hit its CPU limit after 11 seconds, and every run still in progress died without a trace
-- (left "running", so nothing retried it). A worker also lives at most 150 seconds from its start, so a run that joins a
-- busy worker inherits its clock and can be cut off. Now sources wait in a queue and go out in small batches, each
-- batch only once the last one is done, so every batch gets a fresh worker; heavy sources go alone. Runs that die are
-- found and retried, and the morning snapshot counts late successes.

-- ---------------------------------------------------------------- settings
update public.settings set value = value || jsonb_build_object(
    'max_parallel', coalesce((value->>'max_parallel')::int, 3),
    'run_timeout_s', coalesce((value->>'run_timeout_s')::int, 240),
    'max_attempts', coalesce((value->>'max_attempts')::int, 3))
 where key = 'refresh_schedule';

-- heavy parsers (a 12 MB attribute table, many PDFs) get a fresh worker to themselves
update public.sources set config = config || '{"solo": true}'::jsonb where id in ('swfwmd_erp', 'fdot_bidtabs');

-- "no new records in N days" alarms, set from each source's real history (longest quiet gap seen, with room)
update public.sources s set config = s.config || jsonb_build_object('expect_new_days', v.d)
  from (values ('sam_gov', 21), ('usaspending_awards', 45), ('orlando_planning', 10), ('orlando_permits', 10),
               ('miamidade_permits', 10), ('miami_city_permits', 10), ('capecoral_permits', 10), ('sfwmd_erp', 10),
               ('orange_land_sales', 35)) v(id, d)
 where s.id = v.id;

-- ---------------------------------------------------------------- queue
create table if not exists private.refresh_queue (
  source_id text primary key references public.sources(id) on delete cascade,
  reason text not null default 'schedule',
  queued_at timestamptz not null default now(),
  dispatched_at timestamptz,
  attempts int not null default 0,
  solo boolean not null default false,
  last_run_id bigint
);
revoke all on private.refresh_queue from public, anon, authenticated;

create or replace function private.refresh_timeout() returns interval language sql stable set search_path = '' as $$
  select make_interval(secs => greatest(60, coalesce((select (value->>'run_timeout_s')::int from public.settings where key = 'refresh_schedule'), 240)))
$$;

-- add sources to the queue; a source already waiting or running is left as it is
create or replace function private.enqueue_refresh(p_sources text[], p_reason text default 'schedule', p_now timestamptz default now())
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  insert into private.refresh_queue (source_id, reason, queued_at, solo)
  select s.id, p_reason, p_now, coalesce((s.config->>'solo')::boolean, false)
    from public.sources s where s.id = any(p_sources) and s.kind = 'automated' and s.enabled
  on conflict (source_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- runs that stopped without finishing (worker killed for CPU or time): close them so they are counted and retried
create or replace function private.reap_dead_runs(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = '' as $$
declare n int; msg text := 'Stopped before finishing (the server ran out of time or CPU). Retried automatically.';
begin
  with dead as (
    update public.refresh_runs set status = 'failed', finished_at = p_now, error = msg
     where status = 'running' and started_at < p_now - private.refresh_timeout()
    returning id, source_id, started_at),
  src as (
    update public.sources s set last_status = 'failed', last_error = msg, consecutive_failures = s.consecutive_failures + 1
      from dead d
     where s.id = d.source_id
       and not exists (select 1 from public.refresh_runs r where r.source_id = d.source_id and r.started_at > d.started_at)
    returning s.id)
  select count(*) into n from dead;
  return n;
end $$;

-- once the 5:30 snapshot is taken, later successes (verify retries, the queue finishing) update it
create or replace function private.update_morning_snapshot(p_now timestamptz default now()) returns void
language plpgsql security definer set search_path = '' as $$
declare d date := (p_now at time zone 'America/New_York')::date; snap public.morning_snapshots; srcs jsonb; n_ok int; n_total int;
begin
  select * into snap from public.morning_snapshots where day = d;
  if snap.day is null or snap.status = 'ready' then return; end if;
  if not exists (select 1 from private.scheduler_steps where day = d and step = 'snapshot') then return; end if;
  srcs := private.cycle_sources(snap.started_at);
  select count(*) filter (where x->>'status' = 'success'), count(*) into n_ok, n_total from jsonb_array_elements(srcs) x;
  update public.morning_snapshots set sources = srcs, verified_at = p_now,
    status = case when n_total > 0 and n_ok = n_total then 'ready' when n_ok > 0 then 'partial' else 'failed' end,
    summary = coalesce(summary, '{}'::jsonb) || jsonb_build_object('sources_ok', n_ok, 'sources_total', n_total)
  where day = d;
end $$;

-- start the next batch once the server is idle (nothing in flight or running, last run finished 5+ seconds ago, so the
-- old worker has shut down and the batch gets a fresh one): up to max_parallel sources, or one heavy source alone
create or replace function private.dispatch_refresh(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cfg jsonb; v_max int; v_attempts int; q record; r public.refresh_runs; n_inflight int; v_idle boolean;
  started text[] := '{}'; n_reaped int;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_dispatch')) then return jsonb_build_object('skipped', 'busy'); end if;
  select value into cfg from public.settings where key = 'refresh_schedule';
  v_max := greatest(1, least(5, coalesce((cfg->>'max_parallel')::int, 3)));
  v_attempts := greatest(1, least(5, coalesce((cfg->>'max_attempts')::int, 3)));
  n_reaped := private.reap_dead_runs(p_now);

  -- settle what was started: finished runs leave the queue; failures go back in line until the attempts run out
  for q in select * from private.refresh_queue where dispatched_at is not null loop
    r := null;
    select * into r from public.refresh_runs x
     where x.source_id = q.source_id and x.started_at >= q.dispatched_at - interval '5 seconds'
     order by x.started_at desc limit 1;
    if not exists (select 1 from public.sources s where s.id = q.source_id and s.enabled and s.kind = 'automated') then
      delete from private.refresh_queue where source_id = q.source_id;
    elsif r.id is null then
      -- the request never started a run (lost, or the source was busy): try again after three minutes
      if q.dispatched_at < p_now - interval '3 minutes' then
        if q.attempts < v_attempts then update private.refresh_queue set dispatched_at = null, queued_at = p_now where source_id = q.source_id;
        else delete from private.refresh_queue where source_id = q.source_id; end if;
      end if;
    elsif r.status = 'running' then
      null;
    elsif r.status = 'failed' and q.attempts < v_attempts then
      update private.refresh_queue set dispatched_at = null, queued_at = p_now, last_run_id = r.id where source_id = q.source_id;
    else
      delete from private.refresh_queue where source_id = q.source_id;
      -- out of attempts after the server stopped it (a normal failure already told managers when it finished)
      if r.status = 'failed' and r.error like 'Stopped before finishing%' then
        perform private.notify_managers(null, 'refresh_failed', 'Refresh failed: ' || (select name from public.sources where id = q.source_id),
          r.error || ' Tried ' || q.attempts || ' times; existing records were kept and are not marked as freshly verified.',
          'fail:' || q.source_id || ':' || (p_now at time zone 'America/New_York')::date);
      end if;
    end if;
  end loop;

  select count(*) into n_inflight from private.refresh_queue where dispatched_at is not null;
  v_idle := n_inflight = 0
    and not exists (select 1 from public.refresh_runs x where x.status = 'running')
    and not exists (select 1 from public.refresh_runs x where x.finished_at > p_now - interval '5 seconds' and x.finished_at <= p_now
                    and x.error is distinct from 'Stopped before finishing (the server ran out of time or CPU). Retried automatically.');
  if v_idle then
    for q in select * from private.refresh_queue where dispatched_at is null order by queued_at, source_id loop
      exit when n_inflight >= v_max;
      -- a heavy source goes alone: first in line, it is the whole batch; otherwise it waits for its turn at the front
      continue when q.solo and n_inflight > 0;
      perform private.call_refresh(q.source_id);
      update private.refresh_queue set dispatched_at = p_now, attempts = attempts + 1 where source_id = q.source_id;
      n_inflight := n_inflight + 1; started := started || q.source_id;
      exit when q.solo;
    end loop;
  end if;

  if not exists (select 1 from private.refresh_queue) then perform private.update_morning_snapshot(p_now); end if;
  return jsonb_build_object('started', to_jsonb(started), 'in_flight', n_inflight, 'reaped', n_reaped,
                            'waiting', (select count(*) from private.refresh_queue where dispatched_at is null));
end $$;

-- hourly safety net: failed sources, and any source without a success in 26 hours, go back in the queue
create or replace function private.enqueue_failed(p_now timestamptz default now()) returns int
language sql security definer set search_path = '' as $$
  select private.enqueue_refresh(coalesce(array_agg(id), '{}'), 'retry', p_now) from public.sources
   where kind = 'automated' and enabled and consecutive_failures < 4
     and (last_status = 'failed' or last_success_at is null or last_success_at < p_now - interval '26 hours')
     and (last_run_at is null or last_run_at < p_now - interval '45 minutes')
$$;

-- ---------------------------------------------------------------- runs: same timeout everywhere; finishing starts the next
create or replace function public.refresh_start_run(p_source text, p_trigger text default 'schedule', p_user uuid default null, p_attempt integer default 1)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v bigint;
begin
  perform pg_advisory_xact_lock(hashtext('refresh:' || p_source));
  if p_trigger <> 'test' and exists (select 1 from public.refresh_runs where source_id = p_source and status = 'running' and started_at > now() - private.refresh_timeout()) then
    raise exception 'already_running' using errcode = '55P03', hint = 'This source is already refreshing.';
  end if;
  update public.refresh_runs set status = 'failed', finished_at = now(), error = 'Stopped before finishing (the server ran out of time or CPU). Retried automatically.'
   where source_id = p_source and status = 'running' and started_at <= now() - private.refresh_timeout();
  insert into public.refresh_runs (source_id, trigger, triggered_by, attempt) values (p_source, p_trigger, p_user, p_attempt) returning id into v;
  update public.sources set last_run_at = now() where id = p_source;
  return v;
end $$;

create or replace function public.refresh_finish_run(p_run bigint, p_status text, p_counts jsonb, p_log jsonb, p_error text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.refresh_runs;
begin
  update public.refresh_runs set status = p_status, finished_at = now(),
    fetched = coalesce((p_counts->>'fetched')::int, 0), discovered = coalesce((p_counts->>'discovered')::int, 0),
    updated = coalesce((p_counts->>'updated')::int, 0), merged = coalesce((p_counts->>'merged')::int, 0),
    flagged = coalesce((p_counts->>'flagged')::int, 0), unchanged = coalesce((p_counts->>'unchanged')::int, 0),
    errors = coalesce((p_counts->>'errors')::int, 0), examined = coalesce((p_counts->>'examined')::int, 0),
    relevant = coalesce((p_counts->>'relevant')::int, 0), low = coalesce((p_counts->>'low')::int, 0),
    log = coalesce(p_log, '[]'), error = p_error
  where id = p_run returning * into r;
  update public.sources set last_status = p_status, last_error = case when p_status = 'success' then null else p_error end,
    last_success_at = case when p_status in ('success','partial') then now() else last_success_at end,
    consecutive_failures = case when p_status = 'failed' then consecutive_failures + 1 else 0 end
  where id = r.source_id;
  -- a failure that the queue will retry is not news yet; managers hear about it once the retries are used up
  if p_status = 'failed' and not exists (select 1 from private.refresh_queue q where q.source_id = r.source_id
       and q.attempts < coalesce((select (value->>'max_attempts')::int from public.settings where key = 'refresh_schedule'), 3)) then
    perform private.notify_managers(null, 'refresh_failed', 'Refresh failed: ' || (select name from public.sources where id = r.source_id),
      coalesce(p_error, 'See Sources and refreshes for the log.') || ' Existing records were kept and are not marked as freshly verified.',
      'fail:' || r.source_id || ':' || current_date);
  end if;
  perform private.snapshot_pool();
  -- settle the queue right away; the next batch starts once the worker has shut down (the dispatcher runs every 20 seconds)
  begin perform private.dispatch_refresh(); exception when others then null; end;
end $$;

-- ---------------------------------------------------------------- scheduler: every step goes through the queue
create or replace function private.scheduler_tick(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cfg jsonb; loc timestamp := p_now at time zone 'America/New_York'; d date; m int; did text[] := '{}';
  s record; snap public.morning_snapshots; srcs jsonb; n_ok int; n_total int; delayed text; retried jsonb := '[]'; v_all text[];
begin
  d := loc::date; m := extract(hour from loc)::int * 60 + extract(minute from loc)::int;
  select value into cfg from public.settings where key = 'refresh_schedule';
  if cfg is null or not coalesce((cfg->>'enabled')::boolean, true) then return jsonb_build_object('skipped', 'disabled'); end if;
  select coalesce(array_agg(id order by id), '{}') into v_all from public.sources where kind = 'automated' and enabled;

  -- 1. morning collection: every automated source once, through the queue (late ticks inside 75 minutes still start it)
  if m >= private.hhmm(cfg->>'morning') and m < private.hhmm(cfg->>'morning') + 75 then
    insert into private.scheduler_steps (day, step) values (d, 'morning') on conflict do nothing;
    if found then
      insert into public.morning_snapshots (day, started_at, status) values (d, p_now, 'collecting')
      on conflict (day) do update set started_at = excluded.started_at, status = 'collecting';
      perform private.enqueue_refresh(v_all, 'morning', p_now);
      did := did || 'morning'::text;
    end if;
  end if;

  -- 2. verify: retry anything that failed, stopped, is stuck or never started
  if m >= private.hhmm(cfg->>'verify') and m < private.hhmm(cfg->>'verify') + 60 then
    insert into private.scheduler_steps (day, step) values (d, 'verify') on conflict do nothing;
    if found then
      perform private.reap_dead_runs(p_now);
      select * into snap from public.morning_snapshots where day = d;
      if snap.day is null then
        -- the morning step was missed: start the full collection now instead of only reporting it later
        insert into public.morning_snapshots (day, started_at, status, verify_at) values (d, p_now, 'collecting', p_now);
        insert into private.scheduler_steps (day, step, detail) values (d, 'morning', jsonb_build_object('late_start', p_now)) on conflict do nothing;
        perform private.enqueue_refresh(v_all, 'morning', p_now);
      else
        for s in select x->>'id' id, x->>'status' st from jsonb_array_elements(private.cycle_sources(snap.started_at)) x
                 where x->>'status' in ('failed','partial','not_run','running') loop
          if private.enqueue_refresh(array[s.id], 'verify', p_now) > 0 then
            retried := retried || jsonb_build_object('id', s.id, 'was', s.st, 'at', p_now);
          end if;
        end loop;
        update public.morning_snapshots set status = 'verifying', verify_at = p_now, retries = retried where day = d;
      end if;
      did := did || 'verify'::text;
    end if;
  end if;

  -- 3. snapshot: re-rank and close out, then record what is verified. It waits while the queue is still working
  --    (up to an hour), and a collection started in the last 20 minutes gets time to finish.
  if m >= private.hhmm(cfg->>'snapshot') and m < private.hhmm(cfg->>'snapshot') + 120
     and (not exists (select 1 from private.refresh_queue) or m >= private.hhmm(cfg->>'snapshot') + 60)
     and not exists (select 1 from public.morning_snapshots x where x.day = d and x.status in ('collecting','verifying')
                     and greatest(x.started_at, coalesce(x.verify_at, x.started_at)) > p_now - interval '20 minutes'
                     and exists (select 1 from jsonb_array_elements(private.cycle_sources(x.started_at)) c where c->>'status' in ('running','not_run'))) then
    insert into private.scheduler_steps (day, step) values (d, 'snapshot') on conflict do nothing;
    if found then
      perform public.daily_maintenance();
      insert into public.morning_snapshots (day, started_at, status) values (d, (d::timestamp at time zone 'America/New_York'), 'failed') on conflict (day) do nothing;
      select * into snap from public.morning_snapshots where day = d;
      srcs := private.cycle_sources(snap.started_at);
      select count(*) filter (where x->>'status' = 'success'), count(*) into n_ok, n_total from jsonb_array_elements(srcs) x;
      update public.morning_snapshots set sources = srcs, verified_at = p_now,
        status = case when n_total > 0 and n_ok = n_total then 'ready' when n_ok > 0 then 'partial' else 'failed' end,
        summary = private.snapshot_summary(snap.started_at) || jsonb_build_object('sources_ok', n_ok, 'sources_total', n_total)
      where day = d;
      did := did || 'snapshot'::text;
    end if;
  end if;

  -- 4. alert managers if the morning data is not complete by the alert time (late successes are counted first)
  if m >= private.hhmm(cfg->>'alert') and m < private.hhmm(cfg->>'alert') + 120 then
    insert into private.scheduler_steps (day, step) values (d, 'alert') on conflict do nothing;
    if found then
      select * into snap from public.morning_snapshots where day = d;
      if snap.day is not null and snap.status in ('partial','failed','collecting','verifying') then
        srcs := private.cycle_sources(snap.started_at);
        select count(*) filter (where x->>'status' = 'success'), count(*) into n_ok, n_total from jsonb_array_elements(srcs) x;
        update public.morning_snapshots set sources = srcs, verified_at = case when n_total > 0 and n_ok = n_total then p_now else verified_at end,
          status = case when n_total > 0 and n_ok = n_total then 'ready' when n_ok > 0 then 'partial' else 'failed' end,
          summary = summary || jsonb_build_object('sources_ok', n_ok, 'sources_total', n_total) where day = d;
        select * into snap from public.morning_snapshots where day = d;
      end if;
      if snap.day is null or snap.status <> 'ready' then
        select string_agg((x->>'name') || ' (' || replace(x->>'status', '_', ' ') || coalesce(': ' || left(x->>'error', 120), '') || ')', '; ')
          into delayed from jsonb_array_elements(coalesce(snap.sources, '[]')) x where x->>'status' <> 'success';
        perform private.notify_managers(null, 'morning_refresh',
          case when snap.day is null or not exists (select 1 from private.scheduler_steps where day = d and step = 'morning') then 'Morning refresh did not start on schedule' else 'Morning refresh incomplete: ' || coalesce(snap.summary->>'sources_ok', '0') || ' of ' || coalesce(snap.summary->>'sources_total', '?') || ' sources' end,
          coalesce('Delayed: ' || delayed || '. ', '') || 'Leads from the sources that worked are up to date; the others keep their last verified data and are retried automatically. Sources and refreshes has the logs.',
          'morning:' || d);
        update public.morning_snapshots set alerted_at = p_now where day = d;
      end if;
      did := did || 'alert'::text;
    end if;
  end if;

  -- 5. lighter midday and afternoon checks
  if m >= private.hhmm(cfg->>'midday') and m < private.hhmm(cfg->>'midday') + 60 then
    insert into private.scheduler_steps (day, step) values (d, 'midday') on conflict do nothing;
    if found then
      perform private.enqueue_refresh(array(select jsonb_array_elements_text(cfg->'midday_sources')), 'midday', p_now);
      did := did || 'midday'::text;
    end if;
  end if;
  if m >= private.hhmm(cfg->>'afternoon') and m < private.hhmm(cfg->>'afternoon') + 60 then
    insert into private.scheduler_steps (day, step) values (d, 'afternoon') on conflict do nothing;
    if found then
      perform private.enqueue_refresh(array(select jsonb_array_elements_text(cfg->'afternoon_sources')), 'afternoon', p_now);
      did := did || 'afternoon'::text;
    end if;
  end if;

  -- 6. start whatever is waiting
  perform private.dispatch_refresh(p_now);
  return jsonb_build_object('et', to_char(loc, 'YYYY-MM-DD HH24:MI'), 'ran', did);
end $$;

-- ---------------------------------------------------------------- what the app calls
-- managers: queue every source ("Refresh all now")
create or replace function public.queue_refresh_all() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.require_manager();
  n := private.enqueue_refresh(array(select id from public.sources where kind = 'automated' and enabled), 'manual');
  perform private.dispatch_refresh();
  return jsonb_build_object('queued', n, 'waiting', (select count(*) from private.refresh_queue));
end $$;

-- managers: what is waiting and what is running
create or replace function public.refresh_queue_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_manager();
  return jsonb_build_object(
    'waiting', (select count(*) from private.refresh_queue where dispatched_at is null),
    'in_flight', (select count(*) from private.refresh_queue where dispatched_at is not null),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', q.source_id, 'name', s.name, 'state', case when q.dispatched_at is null then 'waiting' else 'running' end,
        'attempts', q.attempts, 'reason', q.reason) order by q.dispatched_at nulls last, q.queued_at)
      from private.refresh_queue q join public.sources s on s.id = q.source_id), '[]'));
end $$;

-- the refresh function landed in a worker without enough time left: put the source back in line without using a try
create or replace function public.refresh_defer(p_source text) returns void
language sql security definer set search_path = '' as $$
  update private.refresh_queue set dispatched_at = null, attempts = greatest(attempts - 1, 0) where source_id = p_source
$$;

-- the refresh function ("all" and "retry_failed" requests) puts sources in the queue instead of running them in one worker
create or replace function public.refresh_enqueue(p_sources text[], p_reason text default 'schedule') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  n := case when p_sources is null then private.enqueue_failed() else private.enqueue_refresh(p_sources, p_reason) end;
  perform private.dispatch_refresh();
  return jsonb_build_object('queued', n);
end $$;

revoke execute on function private.enqueue_refresh(text[], text, timestamptz), private.reap_dead_runs(timestamptz), private.update_morning_snapshot(timestamptz),
  private.dispatch_refresh(timestamptz), private.enqueue_failed(timestamptz), private.refresh_timeout(),
  public.queue_refresh_all(), public.refresh_queue_status(), public.refresh_enqueue(text[], text), public.refresh_defer(text) from public, anon, authenticated;
grant execute on function public.queue_refresh_all(), public.refresh_queue_status() to authenticated;
grant execute on function public.refresh_enqueue(text[], text), public.refresh_defer(text) to service_role;

-- ---------------------------------------------------------------- jobs (Supabase only: pg_cron)
do $jobs$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('cutcore-dispatch', '20 seconds', 'select private.dispatch_refresh()');
    perform cron.schedule('cutcore-retry', '25 * * * *', 'select public.refresh_enqueue(null, ''retry'')');
    perform cron.schedule('cutcore-cron-cleanup', '45 7 * * *', $c$delete from cron.job_run_details where end_time < now() - interval '14 days'$c$);
  end if;
end
$jobs$;
