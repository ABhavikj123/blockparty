import { createClient } from "redis";

export type RedisClient = ReturnType<typeof createClient>;

let redis: RedisClient | null = null;

const createRedisClient = async () => {
  const url = process.env.REDIS_URL;
  if (!url) {
    throw new Error("Missing REDIS_URL");
  }

  const client = createClient({ url });
  client.on("error", (err) => {
    console.error("Redis Client Error", err);
  });
  await client.connect();
  return client;
};

export const getRedisClient = async (): Promise<RedisClient> => {
  if (!redis) {
    redis = await createRedisClient();
  }
  return redis;
};

export const getRedisClientOptional = async (): Promise<RedisClient | null> => {
  try {
    return await getRedisClient();
  } catch {
    return null;
  }
};
