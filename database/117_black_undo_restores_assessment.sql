-- After a black is undone the casualty needs a full assessment again, on every phone.
-- NOT APPLIED LIVE. Waits for the owner's approval (and the drill, WP-21).
--
-- Gap (V2.99.121, docs/GAP_CLOSURE_PLAN.md): project_patient_state() (041) clears
-- patients.needs_full_assessment when a casualty becomes black, and a winning red / yellow / green
-- over the black restores the status but not that flag. Phones that saw the undo ask for vitals by
-- themselves (needsAssessmentAfterUndo() in index.html); a phone that joins later reads "false" from
-- the server and shows a casualty who was just called dead as fully assessed. The command counts
-- and the watchdog read the same column.
--
-- Rule, as on the phone: vitals from before the undo do not count at the undo. Until then
-- the flag is true, also when all five vitals were known before the black. Afterwards 073's trigger
-- decides on every VITALS_RECORDED, as always. Vitals taken after the undo but synced before it
-- (another phone) count, if the casualty's vitals are complete (app.vitals_set_complete, 073).
-- Known limit (073, not changed here): once all five vitals were counted at any time, the next
-- VITALS_RECORDED to arrive clears the flag, also one taken before the undo and synced after it.
-- Rows undone before this file is applied are not touched (drill data stays as recorded).
-- A casualty handed over, closed or self-evacuated keeps what the handover set.
--
-- How: a BEFORE UPDATE trigger on patients, instead of editing the 13 kB project_patient_state().
-- It changes only the row being written, so there is no second update and no extra version.
-- Who may undo a black, and whether a reason was sent, is NOT checked here: an owner decision.
--
-- Rollback:
--   drop trigger if exists trg_black_undo_restores_assessment on public.patients;
--   drop function if exists app.black_undo_restores_assessment();
create or replace function app.black_undo_restores_assessment()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if coalesce(new.current_status::text, '') in ('handed_over','closed','self_evacuated') then
    return new;
  end if;
  new.needs_full_assessment := true; -- the safe answer, kept if the check below fails
  -- Never raise: that would roll back the event insert and lose the field record (044, 073).
  begin
    if new.last_vitals_at >= new.triage_recorded_at and app.vitals_set_complete(new.id) then
      new.needs_full_assessment := false;
    end if;
  exception when others then
    raise warning 'black_undo_restores_assessment: % (patient %)', sqlerrm, new.id;
  end;
  return new;
end;
$function$;

create or replace trigger trg_black_undo_restores_assessment
before update of current_triage on public.patients
for each row
when (old.current_triage = 'black' and new.current_triage is distinct from old.current_triage)
execute function app.black_undo_restores_assessment();

revoke all on function app.black_undo_restores_assessment() from public, anon, authenticated;
