import type { RedisClient } from "@/redis/client";

export const TILES_CACHE_KEY = "tiles:cache:v1";
const TILES_CACHE_TTL_SECONDS = 2;

export const readTilesCache = async <T>(redis: RedisClient): Promise<T | null> => {
  try {
    const cached = await redis.get(TILES_CACHE_KEY);
    if (!cached) return null;
    return JSON.parse(cached) as T;
  } catch {
    try {
      await redis.del(TILES_CACHE_KEY);
    } catch {
      // ignore
    }
    return null;
  }
};

export const writeTilesCache = async (redis: RedisClient, payload: unknown) => {
  try {
    await redis.setEx(TILES_CACHE_KEY, TILES_CACHE_TTL_SECONDS, JSON.stringify(payload));
  } catch {
    // ignore
  }
};

export const updateTileInCache = async (redis: RedisClient, tile: unknown) => {
  const cached = await readTilesCache<{ tiles?: unknown[] }>(redis);
  if (!cached || !Array.isArray(cached.tiles)) return;

  const next = { ...cached } as { tiles: unknown[] };
  const id = (tile as { id?: number }).id;
  if (typeof id !== "number") return;

  next.tiles = [...next.tiles];
  next.tiles[id] = tile;
  await writeTilesCache(redis, next);
};

export const invalidateTilesCache = async (redis: RedisClient) => {
  try {
    await redis.del(TILES_CACHE_KEY);
  } catch {
    // ignore
  }
};
