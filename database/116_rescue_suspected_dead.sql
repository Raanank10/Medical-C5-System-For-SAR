-- RPC / RCC learn which casualties a medic marked "חשד לנפטר" (owner 2026-12-27), so rescue
-- effort goes to the living first. A narrow exception to 074: only the ids, no colour, vitals,
-- reason or time. A casualty still only suspected in the sweep is red on the server, so not here.
-- Separate function: get_rescue_patient_board() is unchanged, and the phone works without this file.
-- Approved by the owner and applied live 2026-12-27 with apply_migration (116_rescue_suspected_dead).
-- Rollback: drop function if exists public.get_rescue_suspected_dead(uuid);
create or replace function public.get_rescue_suspected_dead(p_incident_id uuid)
returns table(id uuid)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
begin
  if coalesce(app.current_user_role()::text not in ('rpc','rcc','admin'), true)
     or not app.can_read_incident_patients(p_incident_id) then
    raise exception 'access denied to incident %', p_incident_id using errcode = '42501';
  end if;
  return query
  select p.id from patients p
   where p.incident_id = p_incident_id
     and (p.current_status::text = 'deceased' or p.current_triage::text = 'black');
end;
$function$;
revoke all on function public.get_rescue_suspected_dead(uuid) from public, anon;
grant execute on function public.get_rescue_suspected_dead(uuid) to authenticated;
