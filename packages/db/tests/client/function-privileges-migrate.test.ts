import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { openPglite, fullSchema } from '../../src/client';
import { seedCopyStorageWorkspace, insertCopyStorageFixture } from '../fixtures/work-template-copy';

const client = openPglite('pglite://memory://');
const migrationPath = resolve(
  import.meta.dirname,
  '../../drizzle/0194_private_product_functions.sql',
);
const migrationsFolder = resolve(import.meta.dirname, '../../drizzle');
beforeAll(async () => {
  await client.exec(`CREATE ROLE function_migration_owner NOLOGIN CREATEROLE BYPASSRLS;
    GRANT CREATE ON DATABASE postgres TO function_migration_owner;
    ALTER SCHEMA public OWNER TO function_migration_owner;
    SET ROLE function_migration_owner`);
  await migrate(drizzle(client), { migrationsFolder });
  await client.exec(`CREATE ROLE aggregate_reader NOLOGIN NOINHERIT;
    GRANT USAGE ON SCHEMA public TO aggregate_reader;
    CREATE FUNCTION public.portal_metrics_paid_accounts(jsonb) RETURNS integer LANGUAGE sql AS 'SELECT 0';
    REVOKE ALL ON FUNCTION public.portal_metrics_paid_accounts(jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.portal_metrics_paid_accounts(jsonb) TO aggregate_reader`);
}, 30000);
beforeEach(async () => {
  await client.exec('BEGIN');
});
afterEach(async () => {
  await client.exec('ROLLBACK');
});
afterAll(async () => {
  await client.close();
});

it('keeps the aggregate reader unable to execute any other product function', async () => {
  const unexpected = await client.query<{ name: string }>(`SELECT p.proname AS name
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND has_function_privilege('aggregate_reader',p.oid,'EXECUTE')
      AND p.oid <> 'public.portal_metrics_paid_accounts(jsonb)'::regprocedure`);
  expect(unexpected.rows).toEqual([]);
  await expect(
    client.exec(`SET LOCAL ROLE aggregate_reader;
    SELECT public.docket_copy_active_actor('tenant','actor')`),
  ).rejects.toMatchObject({ code: '42501' });
});

it('retains the exact runtime predicates and integrity helper dependencies', async () => {
  const runtime = await client.query<{ allowed: boolean }>(`SELECT
    public.docket_copy_active_actor('tenant','actor') OR
    public.docket_copy_acceptor_scope('tenant','actor') OR
    public.docket_copy_author('tenant','actor') OR
    public.docket_copy_template_visible('tenant','template','actor') AS allowed`);
  expect(runtime.rows).toEqual([{ allowed: false }]);
  await client.exec(`GRANT docket_template_copy_integrity TO CURRENT_USER GRANTED BY CURRENT_USER;
    SET LOCAL ROLE docket_template_copy_integrity`);
  const helper = await client.query<{ valid: boolean }>(`SELECT public.docket_copy_source_valid(
    '{"kind":"catalog","release":1,"workTypeId":"00000000000000000000000000","catalogVersionId":"00000000000000000000000000"}'::jsonb,
    'unused') AS valid`);
  expect(helper.rows).toEqual([{ valid: true }]);
  await client.exec(`SELECT public.docket_copy_identity_lock(ARRAY[]::text[])`);
});

it('preserves canonical copy installation through its definer-owned triggers', async () => {
  const database = drizzle(client, { schema: fullSchema });
  const workspace = await seedCopyStorageWorkspace(database);
  const copy = await insertCopyStorageFixture(database, workspace);
  const result = await client.query<{ state: string }>(
    'SELECT state FROM public.work_template_copy_bundle WHERE id=$1',
    [copy.bundleId],
  );
  expect(result.rows).toEqual([{ state: 'installed' }]);
});

it('lets the integrity role evaluate the row policies of every table it reads', async () => {
  const blocked = await client.query<{ policy: string; routine: string }>(`
    SELECT pol.polname AS policy, d.refobjid::regprocedure::text AS routine
    FROM pg_policy pol
    JOIN pg_class c ON c.oid=pol.polrelid
    JOIN pg_depend d ON d.classid='pg_policy'::regclass AND d.objid=pol.oid
      AND d.refclassid='pg_proc'::regclass
    WHERE c.relnamespace='public'::regnamespace
      AND pol.polcmd IN ('r','*')
      AND (pol.polroles @> ARRAY[0::oid]
        OR pol.polroles @> ARRAY['docket_template_copy_integrity'::regrole::oid])
      AND has_any_column_privilege('docket_template_copy_integrity',c.oid,'SELECT')
      AND NOT has_function_privilege('docket_template_copy_integrity',d.refobjid,'EXECUTE')`);
  expect(blocked.rows).toEqual([]);
  await client.exec(`GRANT docket_template_copy_integrity TO CURRENT_USER GRANTED BY CURRENT_USER;
    SET LOCAL ROLE docket_template_copy_integrity;
    SELECT id,organization_id,actor_id FROM public.change_set`);
});

it('makes new functions private for the migration and integrity creators', async () => {
  await client.exec(
    `CREATE FUNCTION public.docket_future_private() RETURNS integer LANGUAGE sql AS 'SELECT 42'`,
  );
  const runtime = await client.query<{ allowed: boolean }>(`SELECT has_function_privilege(
    'aggregate_reader','public.docket_future_private()','EXECUTE') AS allowed`);
  expect(runtime.rows).toEqual([{ allowed: false }]);
  await client.exec(`GRANT USAGE,CREATE ON SCHEMA public TO docket_template_copy_integrity;
    GRANT docket_template_copy_integrity TO CURRENT_USER GRANTED BY CURRENT_USER;
    SET LOCAL ROLE docket_template_copy_integrity;
    CREATE FUNCTION public.docket_future_integrity_private() RETURNS integer LANGUAGE sql AS 'SELECT 42'`);
  const integrity = await client.query<{ allowed: boolean }>(`SELECT has_function_privilege(
    'aggregate_reader','public.docket_future_integrity_private()','EXECUTE') AS allowed`);
  expect(integrity.rows).toEqual([{ allowed: false }]);
});

it('replays without changing unrelated routine ACLs, explicit grants or reporting access', async () => {
  await client.exec(`CREATE ROLE named_application NOLOGIN;
    CREATE FUNCTION public.unrelated_provider_function() RETURNS integer LANGUAGE sql AS 'SELECT 7';
    GRANT EXECUTE ON FUNCTION public.unrelated_provider_function() TO PUBLIC,named_application;
    GRANT docket_template_copy_integrity TO CURRENT_USER GRANTED BY CURRENT_USER;
    GRANT EXECUTE ON FUNCTION public.docket_copy_active_actor(text,text) TO named_application;
    REVOKE docket_template_copy_integrity FROM CURRENT_USER GRANTED BY CURRENT_USER`);
  const before = await client.query(`SELECT proacl::text AS acl FROM pg_proc
    WHERE oid='public.unrelated_provider_function()'::regprocedure`);
  await client.exec(readFileSync(migrationPath, 'utf8'));
  const after = await client.query(`SELECT proacl::text AS acl FROM pg_proc
    WHERE oid='public.unrelated_provider_function()'::regprocedure`);
  expect(after.rows).toEqual(before.rows);
  const grants = await client.query<{ named: boolean; report: boolean }>(`SELECT
    has_function_privilege('named_application','public.docket_copy_active_actor(text,text)','EXECUTE') AS named,
    has_function_privilege('aggregate_reader','public.portal_metrics_paid_accounts(jsonb)','EXECUTE') AS report`);
  expect(grants.rows).toEqual([{ named: true, report: true }]);
});

it('removes temporary integrity ownership access while preserving the bootstrap administrator grant', async () => {
  const grants = await client.query<{
    admin_option: boolean;
    inherit_option: boolean;
    set_option: boolean;
  }>(
    `SELECT m.admin_option,m.inherit_option,m.set_option FROM pg_auth_members m
      JOIN pg_roles r ON r.oid=m.roleid WHERE r.rolname='docket_template_copy_integrity'
      AND m.member=(SELECT oid FROM pg_roles WHERE rolname='function_migration_owner')`,
  );
  expect(grants.rows).toEqual([{ admin_option: true, inherit_option: false, set_option: false }]);
});
