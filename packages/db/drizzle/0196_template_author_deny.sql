-- A deny grant overrides an equal or higher allow in the application's evaluator. The row
-- policies still ignored it, so a person denied authoring could read and write template drafts
-- through them. Keep the ladder here in step with CAPABILITY_RANK in identity-access.
GRANT docket_template_copy_integrity TO CURRENT_USER
WITH
  INHERIT TRUE,
SET
  TRUE GRANTED BY CURRENT_USER;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.docket_template_author (tenant text, actor_key text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET
  search_path = pg_catalog,
  public AS $$
 SELECT public.docket_copy_active_actor(tenant,actor_key) AND EXISTS(
 SELECT 1 FROM public.actor a JOIN public.organization o ON o.id=a.organization_id
 LEFT JOIN public.role r ON r.id=a.role_id AND r.organization_id=a.organization_id
 JOIN public."grant" g ON g.organization_id=a.organization_id AND
 ((g.subject_kind='actor' AND g.subject_id=a.id) OR (g.subject_kind='role' AND g.subject_id=r.id))
 WHERE a.id=actor_key AND a.organization_id=tenant AND g.effect='allow'
 AND (g.expires_at IS NULL OR g.expires_at>now()) AND g.resource_kind='organization' AND g.resource_id=tenant
 AND (g.capabilities @> '["manage"]'::jsonb OR (o.work_template_authoring='contributors' AND g.capabilities ?| ARRAY['contribute','assign'])))
 AND NOT EXISTS(
 SELECT 1 FROM public.actor a JOIN public.organization o ON o.id=a.organization_id
 LEFT JOIN public.role r ON r.id=a.role_id AND r.organization_id=a.organization_id
 JOIN public."grant" g ON g.organization_id=a.organization_id AND
 ((g.subject_kind='actor' AND g.subject_id=a.id) OR (g.subject_kind='role' AND g.subject_id=r.id))
 WHERE a.id=actor_key AND a.organization_id=tenant AND g.effect='deny'
 AND (g.expires_at IS NULL OR g.expires_at>now()) AND g.resource_kind='organization' AND g.resource_id=tenant
 AND (g.capabilities ?| ARRAY['view','comment','contribute'] OR (o.work_template_authoring='admins' AND g.capabilities ?| ARRAY['assign','manage'])))
$$;

--> statement-breakpoint
-- Preserve the provider's ADMIN-only bootstrap grant; remove only our temporary grant.
REVOKE docket_template_copy_integrity
FROM
  CURRENT_USER GRANTED BY CURRENT_USER;
