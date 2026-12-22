import { fullSchema, type Database } from '@docket/db';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';

/** A PGlite-backed database fixture for organization lifecycle tests. */
export interface BillingLifecycleDbFixture {
  /** Drizzle database client wired to the in-memory PGlite database. */
  readonly db: Database;
  /** Raw PGlite client so the owning suite can close worker resources. */
  readonly client: PGlite;
}

/**
 * Create the minimal schema exercised by billing lifecycle tests.
 *
 * @remarks
 * These tests exercise the organization, entitlement, billing-account, and complimentary-access
 * boundary. Bootstrapping those tables directly keeps root test runs parallel without paying for
 * every package migration.
 */
export async function createBillingLifecycleDb(): Promise<BillingLifecycleDbFixture> {
  const client = new PGlite('memory://');
  await client.exec(`
    create type org_lifecycle_state as enum (
      'trialing',
      'active',
      'past_due',
      'export_window',
      'pending_deletion',
      'deleted'
    );
    create type estimation_scale as enum ('none', 'exponential', 'fibonacci', 'linear', 't_shirt');
    create type product_entitlement_source as enum ('stripe', 'complimentary');
    create type product_entitlement_status as enum ('trialing', 'active', 'past_due', 'canceled');

    create table "organization" (
      id text primary key,
      name text not null,
      slug text not null,
      purpose text,
      avatar text,
      is_personal boolean not null default false,
      demo_source boolean not null default false,
      vocabulary jsonb not null default '{}'::jsonb,
      agent_guidance text,
      working_weekdays integer[] not null default '{1,2,3,4,5}',
      work_template_authoring text not null default 'contributors',
      approval_routing jsonb,
      agent_pickup text not null default 'labeled',
      initiative_max_depth integer not null default 2,
      auto_complete_parent_tasks boolean not null default true,
      estimation_scale estimation_scale not null default 'fibonacci',
      fiscal_year_start_month integer not null default 0,
      lifecycle_state org_lifecycle_state not null default 'trialing',
      export_ready_at timestamp,
      -- Drizzle names every column of the table in its INSERT, so this fixture has to carry
      -- columns these tests never read; omitting one fails the insert rather than the assertion.
      export_blob_key text,
      delete_after_at timestamp,
      created_at timestamp not null default now(),
      updated_at timestamp not null default now(),
      archived_at timestamp
    );

    create table "organization_product_entitlement" (
      organization_id text not null references organization(id) on delete cascade,
      product_key text not null,
      status product_entitlement_status not null,
      source product_entitlement_source not null,
      stripe_subscription_id text,
      trial_ends_at timestamp,
      current_period_end timestamp,
      cancel_at_period_end boolean not null default false,
      grace_ends_at timestamp,
      provider_observed_at timestamp,
      canceled_at timestamp,
      created_at timestamp not null default now(),
      updated_at timestamp not null default now(),
      primary key (organization_id, product_key)
    );

    create table "organization_billing_account" (
      organization_id text primary key references organization(id) on delete cascade,
      stripe_customer_id text not null unique,
      trial_consumed_at timestamp,
      created_at timestamp not null default now(),
      updated_at timestamp not null default now()
    );

    create table "billing_exemption" (
      id text primary key,
      organization_id text not null references organization(id) on delete cascade,
      reason text not null,
      granted_by text,
      created_at timestamp not null default now(),
      revoked_by text,
      revoked_at timestamp
    );

    create unique index "billing_exemption_org_active_uq"
      on "billing_exemption" (organization_id)
      where revoked_at is null;
  `);

  return { db: drizzle(client, { schema: fullSchema }), client };
}
