# Blockparty

Small realtime grid game. Click a tile to claim it and everyone sees it update.

## How it works
- The board is a fixed 50x50 grid stored in Supabase Postgres.
- Each tile has an owner id, name, color, and `updated_at`.
- When someone clicks a tile, the app calls a server API that tries to claim it.
- The API only updates a tile if it is still unclaimed. If two people click at once, only the first one wins.
- Redis is used as a short‑lived cache for the full grid to reduce database reads.

## Real‑time updates
- The client subscribes to Supabase Realtime on the `tiles` table.
- Every successful claim writes to Postgres, and Supabase pushes an update to all connected clients.
- If realtime drops, the app falls back to a short polling loop so the board stays fresh.

## Trade‑offs
- I used Supabase Realtime instead of a custom WebSocket server so this can run on Vercel. It keeps deployment simple but you are tied to Supabase’s realtime limits.
- The fallback polling is set to 1s. It keeps the UI responsive if realtime is flaky, but it adds extra database reads (mitigated by Redis caching).
- User accounts are basic (username + password) and stored in Supabase Auth. It’s simple but not a full profile system.
- The board auto‑resets after 24 hours of inactivity using a server check, not a scheduled job. It’s easy to run but only triggers when someone hits the API.

## Setup
1. `npm install`
2. Create a Supabase project.
3. Run this SQL in Supabase:

```sql
create table if not exists public.tiles (
  id integer primary key,
  owner_id text,
  owner_name text,
  owner_color text,
  updated_at timestamptz default now()
);

alter table public.tiles replica identity full;

alter table public.tiles enable row level security;

create policy "tiles read" on public.tiles
for select
using (true);
```

4. Add env vars in `.env`:

```
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
REDIS_URL=
```

5. `npm run dev`
