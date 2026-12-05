-- 1. Create the contract_audits table
create table if not exists public.contract_audits (
  id uuid default gen_random_uuid() primary key,
  address text,
  network text,
  code_content text,
  result jsonb,
  risk_score int,
  created_at timestamp with time zone default now()
);

-- 2. Create the contracts table (Used by the Indexer)
create table if not exists public.contracts (
  id text primary key, -- network-address
  network text not null,
  address text not null,
  deployer text,
  block_number bigint,
  tx_hash text,
  timestamp timestamp with time zone default now(),
  tag text, -- SAFE, MEDIUM, HIGH, CRITICAL
  risk_score int default 0,
  type text,
  name text,
  symbol text,
  findings jsonb default '[]',
  features jsonb default '[]',
  is_scam boolean default false,
  is_vulnerable boolean default false,
  has_liquidity boolean default false,
  is_mintable boolean default false,
  is_burnable boolean default false
);

-- 3. Enable Row Level Security (RLS)
alter table public.contract_audits enable row level security;
alter table public.contracts enable row level security;

-- 4. Create policies
drop policy if exists "Allow public read" on public.contract_audits;
create policy "Allow public read" on public.contract_audits for select using (true);

drop policy if exists "Allow public insert" on public.contract_audits;
create policy "Allow public insert" on public.contract_audits for insert with check (true);

drop policy if exists "Allow public read" on public.contracts;
create policy "Allow public read" on public.contracts for select using (true);

drop policy if exists "Allow public upsert" on public.contracts;
create policy "Allow public upsert" on public.contracts for all using (true) with check (true);
