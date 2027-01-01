# Live schema status (WP-35)

What each `database/` file from `004` on left in the live Supabase project, checked **read-only on 2026-12-24**. No row was written, also not to the migration list: a row there would claim a file was applied as a migration when it was pasted.

**Result.** Every file from `004` to `105` is applied. `081`-`092` and `099`-`101` have their own table in [GAP_CLOSURE_PLAN.md](GAP_CLOSURE_PLAN.md) (WP-35); `102`-`105` are in the migration list under their file names. `106`-`110` (rescue zone sweeps, entrapment starts, patient transit, medic at the נאפ״ל) are in the migration list too, seen 2026-12-27; their function bodies were not compared here. `111` (heartbeat history) was applied 2026-12-27 and its table, policy, grants and trigger checked. `112` (company-less sites) was applied 2026-12-27; the live function body equals the repo's. `113` is not applied. `120` (rescue board: every red before a stabilized yellow) was approved by the owner and applied 2026-12-30: the live function equals the repo file (md5 `cf497ea93cf25a844347966624634502`), owner, grants, SECURITY DEFINER and search_path unchanged. Read as an admin, all 6 incidents with patients (all closed) list every urgent casualty first; every other role is refused there, as before. RPC / RCC on an open incident: not yet seen live. `114` (waiting time at the נאפ״ל in the stored report) and `115` (link / unlink order) were applied 2026-12-27 and are in the migration list; on 2026-12-28 the live bodies of `app.build_incident_aar_evac_point`, `app.build_incident_aar`, `project_evacuation_tracking` and `get_rescue_suspected_dead` (`116`) had the same md5 as the repo's. `116` (who is marked dead, for RPC / RCC) was applied 2026-12-27, and depends on none of them. `117` (an undone black asks for a full assessment again) was applied 2026-12-30: the live body equals the repo's, and a rolled-back live test passed (undo asks for the assessment, new vitals clear it, a refused undo changes nothing). `118` (a red counts as active until a vehicle takes them) was applied 2026-12-30: the live view has the new rule, its counts were recomputed from `patients` for every incident and match, grants unchanged. `119` (each casualty's own times in the stored report) was applied 2026-12-30: both live bodies have the repo's md5, only `postgres` may execute them, and a read-only run over all 10 incidents gave a timeline for each with the older parts still there; the 7 reports stored before it were not changed. `121` (nobody chooses their own role at sign-up) was approved by the owner and applied 2027-01-01: both live bodies have the repo's md5, only `postgres` and `service_role` may execute them, the new trigger on `auth.users` is enabled, and no security advisor finding names them. Before it, a rolled-back live test passed 22 checks (every role by self sign-up and by invite, a planted role, an invite without a role), with the real `profiles` triggers; users and audit rows were unchanged after it. Not yet seen: a real invite through Supabase Auth. Later files are not applied unless the plan says so.

**How it was checked**
1. Every function, table, view, index, trigger, policy, enum value and added column the file creates (443 objects over 83 files) exists live.
2. The body of every live function in `public` and `app` (143 names) was compared with its newest definition in the repo, comments and spacing ignored. All match. Two differ from any single file on purpose, because a later file edits them in place: `project_patient_state()` (`041`, then `047` and `088`) and `app.build_incident_aar_ext()` (`069`'s body, then `088`'s golden-hour part).
3. No live function is missing from the repo.

An existing name does not prove an older file's own version ran, only that the object is there; the function bodies prove the newest one did. Policy texts were not compared.

**Found**
- `003`'s `project_patient_injury_zones()` and its trigger are not live. Nothing is lost: `project_patient_state()` handles `injury_zones` for the create event and `PATIENT_INJURY_UPDATED`.
- Four old trigger functions can still be executed by `authenticated` / `anon`: `prevent_event_mutation()`, `fill_sector_label()`, `autofill_inventory_location_at_time()`, `validate_inventory_transfer_rules()`. Postgres refuses to run a trigger function outside a trigger, so this is tidiness, not a hole. Revoking needs the owner's approval.

**For Phase 4C:** live migration names and repo numbers differ from `043` to `078` (live `042` is repo `043`, and so on), so a tool that matches by number will be wrong there.

| File | Objects found | Live migration row | Note |
| --- | --- | --- | --- |
| `004_rls_gap_fixes_and_trigger_security_definer` | 19 | 002, 003, 004 (three rows) |  |
| `005_rls_performance_fixes` | 45 | 005_rls_performance_fixes | 3 `supply_requests` policies dropped later by `084`, on purpose |
| `006_add_rpc_rcc_enum_values` | 2 | 006_add_rpc_rcc_enum_values |  |
| `007_rpc_rcc_site_authority_rls` | 6 | 007_rpc_rcc_site_authority_rls |  |
| `008_auto_create_profile_on_signup` | 2 | 008_auto_create_profile_on_signup |  |
| `009_add_rescue_chain_event_types` | 3 | 009_add_rescue_chain_event_types |  |
| `010_events_insert_add_rpc_rcc` | 1 | 010_events_insert_add_rpc_rcc |  |
| `011_handle_new_user_reads_role_from_metadata` | 1 | fix_handle_new_user_role_from_metadata |  |
| `012_tester_feedback_reports` | 3 | tester_feedback_reports |  |
| `013_consolidate_patient_status_projection` | 3 | consolidate_patient_status_projection |  |
| `014_command_dashboard_state_rpc` | 1 | command_dashboard_state_rpc (+ _revoke_anon) |  |
| `015_scope_sync_ingestion_errors_by_incident` | 1 | scope_sync_ingestion_errors_by_incident |  |
| `016_revoke_handle_new_user_direct_execute` | - | revoke_handle_new_user_direct_execute | grant checked: only postgres, service_role |
| `017_lock_out_inactive_profiles` | 4 | lock_out_inactive_profiles (twice) |  |
| `018_patient_identity_lifecycle` | 5 | patient_identity_lifecycle |  |
| `019_add_physician_paramedic_enum_values` | 2 | 019_add_physician_paramedic_enum_values |  |
| `020_physician_paramedic_rls` | 38 | 020_physician_paramedic_rls | same 3 policies, dropped by `084` |
| `021_field_level_conflict_resolution` | 8 | 021_field_level_conflict_resolution |  |
| `022_events_insert_add_physician` | 1 | 022_events_insert_add_physician |  |
| `023_high_risk_override_add_physician_paramedic` | 1 | 023_high_risk_override_add_physician_paramedic |  |
| `024_add_death_confirmed_event_type` | 1 | add_death_confirmed_event_type |  |
| `025_physician_death_confirmation` | 7 | physician_death_confirmation |  |
| `026_events_death_confirmed_physician_only` | 1 | events_death_confirmed_physician_only |  |
| `027_events_death_confirmed_admin_bypass` | 1 | events_death_confirmed_admin_bypass |  |
| `028_audit_retention_class_a_c_redaction` | 4 | 028_audit_retention_class_a_c_redaction |  |
| `029_revoke_public_execute_on_retention_functions` | - | 029_revoke_public_execute_on_retention_functions | grants checked: only postgres, service_role |
| `030_incident_command_state_sector_detail` | 1 | 030_incident_command_state_sector_detail |  |
| `031_fix_refresh_incident_command_state_search_path` | 1 | 031_fix_refresh_incident_command_state_search_path |  |
| `032_add_supply_event_types` | 9 | 032_add_supply_event_types |  |
| `033_supply_request_projection` | 8 | 033, 033b, 033c |  |
| `034_supply_request_dispatch_by_real_id` | 1 | 034_supply_request_dispatch_by_real_id |  |
| `035_inventory_items_client_key_reconciliation` | 1 | 035, 035b |  |
| `036_kit_templates_add_cc_write_access` | 6 | 036_kit_templates_add_cc_write_access |  |
| `037_incident_command_state_status` | 5 | 037, 037b |  |
| `038_incident_lifecycle_rpcs` | 8 | 038_incident_lifecycle_rpcs |  |
| `039_close_legacy_test_incidents` | - | 039_close_legacy_test_incidents | data: both `TEST-INC-*` incidents are closed |
| `040_close_incident_guard` | 5 | 040a, 040b, 040c |  |
| `041_expectant_follows_triage_authority` | 2 | 041_expectant_follows_triage_authority |  |
| `042_admin_user_management` | 11 | **no row** |  |
| `043_evacuation_tracking_enum_values` | 2 | 042_evacuation_tracking_enum_values |  |
| `044_evacuation_tracking_projection` | 7 | 043a, 043b_evacuation_tracking |  |
| `045_platoon_command_scope` | 20 | 044_platoon_command_scope |  |
| `046_revoke_trigger_function_execute` | - | 045_revoke_trigger_function_execute | grants: see "Found" |
| `047_admin_full_access` | 3 | **no row** |  |
| `048_admin_wins_tie_break` | 1 | **no row** |  |
| `049_pre_evacuation_enum_value` | 1 | 048_pre_evacuation_enum_value |  |
| `050_pre_evacuation_projection` | 4 | 049_pre_evacuation_projection |  |
| `051_medical_resource_request_enum_values` | 3 | 051_medical_resource_request_enum_values |  |
| `052_medical_resource_requests` | 5 | 052_medical_resource_requests |  |
| `053_platoons` | 43 | **no row** |  |
| `054_alert_acknowledgment` | 6 | 053_alert_acknowledgment |  |
| `055_treatment_history_view_airway_device` | 1 | 055_treatment_history_view_airway_device |  |
| `056_tourniquet_limb_recorded_enum_value` | 1 | 056_tourniquet_limb_recorded_enum_value |  |
| `057_tourniquet_followups` | 2 | 057, 057b_tourniquet_followups |  |
| `058_tourniquet_status_effectiveness` | - | 058_tourniquet_status_effectiveness | constraint has both new values |
| `059_supply_request_pc_decisions` | 1 | 059_supply_request_pc_decisions |  |
| `060_incident_site_authority` | 4 | 060_incident_site_authority |  |
| `061_inventory_ledger_v12_owner` | 6 | 061_inventory_ledger_v12_owner |  |
| `062_inventory_movement_projection` | 3 | 062_inventory_movement_projection |  |
| `063_mstart_sweep_completed_enum_value` | 1 | 063_mstart_sweep_completed_enum_value |  |
| `064_no_drafts_incident_open_alerts` | 10 | 064, 064b, 064c, 064d |  |
| `065_medics_in_platoons` | 3 | **no row** |  |
| `066_incident_merged_enum_value` | 1 | 065_incident_merged_enum_value |  |
| `067_merge_duplicate_incident` | 4 | 066_merge_duplicate_incident |  |
| `068_close_ends_access_stored_aar` | 7 | 068, 068b, 068c |  |
| `069_external_report_linking` | 2 | 069_external_report_linking |  |
| `070_archive_unused_tables` | 1 | 070_archive_unused_tables |  |
| `071_resolve_sync_rejections` | 4 | 071_resolve_sync_rejections |  |
| `072_server_clinical_watchdog` | 3 | 072_server_clinical_watchdog |  |
| `073_full_assessment_all_vitals` | 3 | **no row** |  |
| `074_role_clinical_scope` | 5 | **no row** |  |
| `075_events_actor_role_bound_and_advanced_procedures` | 1 | **no row** |  |
| `076_evac_point_arrival_enum` | 1 | 075_evac_point_arrival_enum |  |
| `077_evac_point_arrival_projection` | 5 | **no row** |  |
| `078_evac_point_arrival_revoke` | - | 078_evac_point_arrival_revoke | grant checked: only postgres, service_role |
| `079_tourniquet_decision_alert` | 2 | 079_tourniquet_decision_alert |  |
| `080_tourniquet_time_recorded_enum` | 1 | 080_tourniquet_time_recorded_enum |  |
| `093_pediatric_flag_and_weight_key` | 3 | **no row** |  |
| `094_pc_review_requests` | 8 | **no row** |  |
| `095_incident_unit_change_enum` | 5 | 095_incident_unit_change_enum |  |
| `096_incident_unit_handover_reinforce` | 38 | 096_incident_unit_handover_reinforce |  |
| `097_merge_keeps_full_membership` | 1 | 097_merge_keeps_full_membership |  |
| `098_merge_membership_decisions` | 3 | 098_merge_membership_decisions |  |
