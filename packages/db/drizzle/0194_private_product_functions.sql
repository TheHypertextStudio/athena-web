-- Product routines belong to the application and their integrity owner, not every
-- database login. Keep other owners, extension routines and named ACLs unchanged.
SET
  LOCAL search_path = pg_catalog,
  public;

--> statement-breakpoint
-- Match the temporary owner access and exact cleanup used by 0166/0167.
GRANT docket_template_copy_integrity TO CURRENT_USER
WITH
  INHERIT TRUE,
SET
  TRUE GRANTED BY CURRENT_USER;

--> statement-breakpoint
GRANT
EXECUTE ON FUNCTION public.docket_copy_active_actor (text, text),
public.docket_copy_acceptor_scope (text, text),
public.docket_copy_author (text, text),
public.docket_copy_template_visible (text, text, text) TO CURRENT_USER;

--> statement-breakpoint
-- Definer-owned copy guards call these invoker-owned helpers transitively.
GRANT
EXECUTE ON FUNCTION public.docket_copy_identity_lock (text[]),
public.docket_copy_source_valid (jsonb, text),
public.docket_schedule_keys (jsonb, text[]) TO docket_template_copy_integrity;

--> statement-breakpoint
DO $$
DECLARE routine record;
BEGIN
  FOR routine IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prokind IN ('f','p')
      AND p.proowner IN (CURRENT_USER::regrole, 'docket_template_copy_integrity'::regrole)
      AND (left(p.proname,7) = 'docket_' OR p.proname IN (
        'advance_work_schedule_aggregate_revision',
        'canonicalize_person_assignment',
        'enforce_work_schedule_plan_non_overlap'))
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid
          AND d.refclassid = 'pg_extension'::regclass AND d.deptype = 'e')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON ROUTINE %s FROM PUBLIC', routine.signature);
  END LOOP;
END $$;

--> statement-breakpoint
-- PostgreSQL's built-in PUBLIC execute default is global; a schema-only revoke
-- cannot remove it. Existing routines outside the reviewed product set are untouched.
ALTER DEFAULT PRIVILEGES FOR ROLE CURRENT_USER
REVOKE
EXECUTE ON FUNCTIONS
FROM
  PUBLIC;

--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE docket_template_copy_integrity
REVOKE
EXECUTE ON FUNCTIONS
FROM
  PUBLIC;

--> statement-breakpoint
-- Preserve the provider's ADMIN-only bootstrap grant; remove only our temporary grant.
REVOKE docket_template_copy_integrity
FROM
  CURRENT_USER GRANTED BY CURRENT_USER;
