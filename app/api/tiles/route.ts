import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { GRID_SIZE, TILE_COUNT } from "@/lib/grid";
import type { Tile } from "@/lib/types";
import { getRedisClientOptional } from "@/redis/client";

export const runtime = "nodejs";

const seedTiles = async () => {
  const supabase = supabaseServer();
  const chunkSize = 500;
  const tiles: Array<Pick<Tile, "id" | "owner_id" | "owner_name" | "owner_color">> = [];

  for (let i = 0; i < TILE_COUNT; i += 1) {
    tiles.push({
      id: i,
      owner_id: null,
      owner_name: null,
      owner_color: null,
    });
  }

  for (let i = 0; i < tiles.length; i += chunkSize) {
    const chunk = tiles.slice(i, i + chunkSize);
    const { error } = await supabase
      .from("tiles")
      .upsert(chunk, { onConflict: "id", ignoreDuplicates: true });
    if (error) {
      throw new Error(error.message);
    }
  }
};

const RESET_WINDOW_MS = 24 * 60 * 60 * 1000;
const REDIS_TILES_KEY = "tiles:cache:v1";
const REDIS_TILES_TTL_SECONDS = 2;

const resetIfStale = async () => {
  const supabase = supabaseServer();
  const { data: latest, error: latestError } = await supabase
    .from("tiles")
    .select("updated_at")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (latestError) {
    throw new Error(latestError.message);
  }

  if (!latest?.updated_at) {
    return;
  }

  const lastUpdate = new Date(latest.updated_at).getTime();
  if (Number.isNaN(lastUpdate)) {
    return;
  }

  if (Date.now() - lastUpdate < RESET_WINDOW_MS) {
    return;
  }

  const { error: resetError } = await supabase
    .from("tiles")
    .update({
      owner_id: null,
      owner_name: null,
      owner_color: null,
      updated_at: new Date().toISOString(),
    })
    .neq("owner_id", null);

  if (resetError) {
    throw new Error(resetError.message);
  }
};

export async function GET() {
  const supabase = supabaseServer();
  const redis = await getRedisClientOptional();

  if (redis) {
    const cached = await redis.get(REDIS_TILES_KEY);
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        return NextResponse.json(parsed);
      } catch {
        await redis.del(REDIS_TILES_KEY);
      }
    }
  }

  const { count, error: countError } = await supabase
    .from("tiles")
    .select("id", { count: "exact", head: true });

  if (countError) {
    return NextResponse.json({ error: countError.message }, { status: 500 });
  }

  if (!count || count < TILE_COUNT) {
    try {
      await seedTiles();
    } catch (error) {
      return NextResponse.json(
        { error: (error as Error).message },
        { status: 500 }
      );
    }
  }

  try {
    await resetIfStale();
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message },
      { status: 500 }
    );
  }

  const { data, error } = await supabase
    .from("tiles")
    .select("id, owner_id, owner_name, owner_color, updated_at")
    .order("id", { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const payload = {
    gridSize: GRID_SIZE,
    tiles: data,
  };

  if (redis) {
    await redis.setEx(
      REDIS_TILES_KEY,
      REDIS_TILES_TTL_SECONDS,
      JSON.stringify(payload)
    );
  }

  return NextResponse.json(payload);
}
