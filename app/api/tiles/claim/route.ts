import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { getRedisClientOptional } from "@/redis/client";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const { tileId, userId, userName, userColor } = body as {
    tileId?: number;
    userId?: string;
    userName?: string;
    userColor?: string;
  };

  if (
    typeof tileId !== "number" ||
    !userId ||
    typeof userId !== "string" ||
    !userName ||
    typeof userName !== "string" ||
    !userColor ||
    typeof userColor !== "string"
  ) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  try {
    const supabase = supabaseServer();
    const redis = await getRedisClientOptional();
    const { data, error } = await supabase
      .from("tiles")
      .update({
        owner_id: userId,
        owner_name: userName,
        owner_color: userColor,
        updated_at: new Date().toISOString(),
      })
      .eq("id", tileId)
      .is("owner_id", null)
      .select("id, owner_id, owner_name, owner_color, updated_at")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (!data) {
      return NextResponse.json(
        { error: "Tile already claimed" },
        { status: 409 }
      );
    }

    if (redis) {
      try {
        const cached = await redis.get("tiles:cache:v1");
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed?.tiles && Array.isArray(parsed.tiles)) {
            parsed.tiles[data.id] = data;
            await redis.setEx("tiles:cache:v1", 2, JSON.stringify(parsed));
          }
        }
      } catch {
        await redis.del("tiles:cache:v1");
      }
    }

    return NextResponse.json({ tile: data });
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message },
      { status: 500 }
    );
  }
}
