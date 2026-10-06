// Runs once per test run, before any test file. Creates the race barrier's trigger here, not per
// file: DDL on inventory.reservation while another file's racers are parked at the barrier queues
// behind them, and blocks every later insert behind itself.
import './env.ts';
import { connect } from '@spike/platform';

const BARRIER_DDL = `
  create table if not exists public.test_race_barrier (workspace_id uuid primary key, lock_key bigint not null);
  create or replace function public.test_race_barrier_wait() returns trigger
    language plpgsql security definer as $$
  declare
    k bigint;
  begin
    select lock_key into k from public.test_race_barrier where workspace_id = new.workspace_id;
    if found then
      perform pg_advisory_xact_lock_shared(k);
    end if;
    return new;
  end $$;
  drop trigger if exists test_race_barrier on inventory.reservation;
  create trigger test_race_barrier before insert on inventory.reservation
    for each row execute function public.test_race_barrier_wait();
`;

export async function setup() {
  const admin = connect(process.env.ADMIN_DATABASE_URL as string);
  try {
    await admin.unsafe(BARRIER_DDL);
  } finally {
    await admin.end();
  }
}

export async function teardown() {
  const admin = connect(process.env.ADMIN_DATABASE_URL as string);
  try {
    await admin.unsafe(`
      drop trigger if exists test_race_barrier on inventory.reservation;
      drop function if exists public.test_race_barrier_wait();
      drop table if exists public.test_race_barrier;
    `);
  } finally {
    await admin.end();
  }
}
