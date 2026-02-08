"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabaseClient } from "@/lib/supabase/client";
import type { Tile } from "@/lib/types";
import { GRID_SIZE } from "@/lib/grid";
import { createUserId, formatUserEmail, normalizeUsername } from "@/lib/identity";

const COLOR_PALETTE = [
  "#44F2A1",
  "#5FD4FF",
  "#FF9F1C",
  "#FF4D6D",
  "#7C7CFF",
  "#FEE440",
  "#00D1B2",
  "#F38BA0",
];

type UserProfile = {
  id: string;
  name: string;
  color: string;
};

const DEFAULT_COLOR = COLOR_PALETTE[0];

export default function Home() {
  const [tiles, setTiles] = useState<Tile[]>([]);
  const [gridSize, setGridSize] = useState(GRID_SIZE);
  const [loading, setLoading] = useState(true);
  const [outage, setOutage] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [user, setUser] = useState<UserProfile | null>(null);
  const [authMode, setAuthMode] = useState<"sign-in" | "sign-up">("sign-up");
  const [authName, setAuthName] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [pendingTiles, setPendingTiles] = useState<Set<number>>(new Set());
  const [peekedTileId, setPeekedTileId] = useState<number | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<string>("unknown");
  const [isHidden, setIsHidden] = useState(false);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollingInFlightRef = useRef(false);
  const failureCountRef = useRef(0);
  const lastActivityRef = useRef(Date.now());

  const hydrateUser = useCallback(async () => {
    const {
      data: { session },
    } = await supabaseClient.auth.getSession();

    if (!session?.user) {
      setUser(null);
      return;
    }

    const metadata = session.user.user_metadata ?? {};
    const name = metadata.username || session.user.email?.split("@")[0] || "Player";
    const color = metadata.color || DEFAULT_COLOR;

    setUser({ id: session.user.id, name, color });
  }, []);

  useEffect(() => {
    hydrateUser();
    const {
      data: { subscription },
    } = supabaseClient.auth.onAuthStateChange(() => {
      hydrateUser();
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [hydrateUser]);

  useEffect(() => {
    const fetchTiles = async () => {
      try {
        const response = await fetch("/api/tiles");
        if (!response.ok) {
          throw new Error("Failed to load tiles");
        }
        const data = await response.json();
        setTiles(data.tiles ?? []);
        setGridSize(data.gridSize ?? GRID_SIZE);
        failureCountRef.current = 0;
        setOutage(false);
      } catch {
        failureCountRef.current += 1;
        if (failureCountRef.current >= 2) {
          setOutage(true);
        }
      } finally {
        setLoading(false);
      }
    };

    fetchTiles();
  }, []);

  const applyTileUpdate = useCallback((updated: Tile) => {
    setTiles((prev) => {
      const next = [...prev];
      if (updated && typeof updated.id === "number") {
        next[updated.id] = updated;
      }
      return next;
    });
    lastActivityRef.current = Date.now();
  }, []);

  const fetchTiles = useCallback(async () => {
    if (pollingInFlightRef.current) return;
    pollingInFlightRef.current = true;
    setSyncing(true);
    try {
      const response = await fetch("/api/tiles", { cache: "no-store" });
      if (!response.ok) {
        throw new Error("sync failed");
      }
      const data = await response.json();
      if (data.tiles) {
        setTiles(data.tiles);
      }
      failureCountRef.current = 0;
      setOutage(false);
    } catch {
      failureCountRef.current += 1;
      if (failureCountRef.current >= 3) {
        setOutage(true);
      }
    } finally {
      pollingInFlightRef.current = false;
      setSyncing(false);
    }
  }, []);

  const getPollInterval = useCallback(() => {
    const now = Date.now();
    const recentlyActive = now - lastActivityRef.current < 10000;

    if (isHidden) {
      return 8000;
    }

    if (realtimeStatus === "SUBSCRIBED") {
      return recentlyActive ? 2000 : 5000;
    }

    return 1000;
  }, [isHidden, realtimeStatus]);

  const startPolling = useCallback(() => {
    const interval = getPollInterval();
    if (pollingRef.current) {
      clearInterval(pollingRef.current);
    }
    pollingRef.current = setInterval(fetchTiles, interval);
  }, [fetchTiles, getPollInterval]);

  const stopPolling = useCallback(() => {
    if (pollingRef.current) {
      clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
  }, []);

  useEffect(() => {
    const channel = supabaseClient
      .channel("tiles-updates")
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "tiles" },
        (payload) => {
          const updated = payload.new as Tile;
          applyTileUpdate(updated);
        }
      )
      .subscribe((status) => {
        setRealtimeStatus(status);
        startPolling();
      });

    return () => {
      supabaseClient.removeChannel(channel);
      stopPolling();
    };
  }, [applyTileUpdate, startPolling, stopPolling]);

  useEffect(() => {
    startPolling();
  }, [startPolling]);

  useEffect(() => {
    const onFocus = () => {
      fetchTiles();
    };
    const onVisibility = () => {
      setIsHidden(document.visibilityState === "hidden");
      startPolling();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [fetchTiles, startPolling]);

  const claimedCount = useMemo(
    () => tiles.filter((tile) => tile.owner_id).length,
    [tiles]
  );

  const claimTile = async (tileId: number) => {
    if (!user) {
      return;
    }
    if (pendingTiles.has(tileId)) return;
    setPendingTiles((prev) => new Set(prev).add(tileId));
    lastActivityRef.current = Date.now();
    try {
      const response = await fetch("/api/tiles/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tileId,
          userId: user.id,
          userName: user.name,
          userColor: user.color,
        }),
      });

      if (response.status === 409) {
        fetchTiles();
        return;
      }

      if (!response.ok) {
        throw new Error("Claim failed. Try again.");
      }

      const data = await response.json();
      if (data.tile) {
        applyTileUpdate(data.tile);
      }
    } catch (err) {
    } finally {
      setPendingTiles((prev) => {
        const next = new Set(prev);
        next.delete(tileId);
        return next;
      });
    }
  };

  const handleTileClick = (tile: Tile) => {
    if (tile.owner_id) {
      setPeekedTileId((prev) => (prev === tile.id ? null : tile.id));
      return;
    }
    setPeekedTileId(null);
    claimTile(tile.id);
  };

  const updateUserMetadata = async (partial: Partial<UserProfile>) => {
    if (!user) return;
    const nextUser = { ...user, ...partial };
    setUser(nextUser);
    await supabaseClient.auth.updateUser({
      data: { username: nextUser.name, color: nextUser.color },
    });
  };

  const handleAuth = async () => {
    setAuthLoading(true);
    setAuthMessage(null);

    const username = normalizeUsername(authName);
    if (!username || authPassword.length < 6) {
      setAuthMessage(
        "Use letters/numbers only for username and a 6+ character password."
      );
      setAuthLoading(false);
      return;
    }

    const email = formatUserEmail(username);
    if (!email) {
      setAuthMessage("Username is invalid. Use letters and numbers only.");
      setAuthLoading(false);
      return;
    }

    try {
      if (authMode === "sign-up") {
        const { error } = await supabaseClient.auth.signUp({
          email,
          password: authPassword,
          options: {
            data: {
          username,
          color: DEFAULT_COLOR,
          client_id: createUserId(),
        },
      },
        });
        if (error) throw error;
        setAuthMessage("Account created. You can sign in now.");
        setAuthMode("sign-in");
      } else {
        const { error } = await supabaseClient.auth.signInWithPassword({
          email,
          password: authPassword,
        });
        if (error) throw error;
        setAuthMessage(null);
      }
    } catch (err) {
      setAuthMessage((err as Error).message);
    } finally {
      setAuthLoading(false);
    }
  };

  return (
    <div className="min-h-screen px-6 py-10 lg:px-12">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-10">
        <header className="flex flex-col gap-6">
          <div className="flex flex-col gap-3">
            <span className="text-xs uppercase tracking-[0.4em] text-slate-400">
              Blockparty
            </span>
            <h1 className="text-4xl font-semibold text-white md:text-5xl">
              Claim the grid. Keep the vibe.
            </h1>
            <p className="max-w-2xl text-lg text-slate-300">
              Every block can only be claimed once. Click fast, own your space, and
              watch the board update in real time.
            </p>
          </div>
          <div className="grid gap-4 rounded-3xl border border-white/10 bg-white/5 p-5 backdrop-blur">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div
                  className="h-12 w-12 rounded-2xl border border-white/10"
                  style={{ backgroundColor: user?.color ?? "#1f2431" }}
                />
                <div>
                  <p className="text-xs uppercase tracking-[0.2em] text-slate-400">
                    Your handle
                  </p>
                  {user ? (
                    <input
                      className="mt-1 w-48 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-cyan-400"
                      value={user.name}
                      onChange={(event) =>
                        updateUserMetadata({ name: event.target.value })
                      }
                      placeholder="Choose a name"
                    />
                  ) : (
                    <p className="mt-2 text-sm text-slate-400">
                      Sign in to claim blocks.
                    </p>
                  )}
                </div>
              </div>
              <div className="flex flex-col gap-2 text-sm text-slate-300">
                <span>
                  Grid size: {gridSize} x {gridSize}
                </span>
                <span>
                  Claimed: {claimedCount} / {tiles.length || gridSize * gridSize}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs uppercase tracking-[0.2em] text-slate-400">
                Pick a color
              </span>
              {COLOR_PALETTE.map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => updateUserMetadata({ color })}
                  className={`h-8 w-8 rounded-full border transition ${
                    user?.color === color
                      ? "border-white shadow-[0_0_0_3px_rgba(255,255,255,0.2)]"
                      : "border-white/20"
                  }`}
                  style={{ backgroundColor: color }}
                  disabled={!user}
                />
              ))}
            </div>
            {user && (
              <div className="flex justify-end">
                <button
                  className="text-xs uppercase tracking-[0.2em] text-slate-400 transition hover:text-white"
                  type="button"
                  onClick={() => supabaseClient.auth.signOut()}
                >
                  Sign out
                </button>
              </div>
            )}
          </div>
        </header>

        {!user && (
          <section className="grid gap-4 rounded-3xl border border-white/10 bg-white/5 p-6 backdrop-blur">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-[0.3em] text-slate-400">
                  Account
                </p>
                <h2 className="text-2xl font-semibold text-white">
                  {authMode === "sign-up" ? "Create your player" : "Welcome back"}
                </h2>
              </div>
              <button
                className="text-sm text-cyan-200 underline-offset-4 hover:underline"
                onClick={() =>
                  setAuthMode((prev) =>
                    prev === "sign-up" ? "sign-in" : "sign-up"
                  )
                }
              >
                {authMode === "sign-up"
                  ? "I already have an account"
                  : "Create new account"}
              </button>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <input
                className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-cyan-400"
                placeholder="Username"
                value={authName}
                onChange={(event) => setAuthName(event.target.value)}
              />
              <input
                className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-cyan-400"
                placeholder="Password"
                type="password"
                value={authPassword}
                onChange={(event) => setAuthPassword(event.target.value)}
              />
              <button
                className="rounded-xl bg-cyan-400/90 px-4 py-2 text-sm font-semibold text-slate-900 transition hover:bg-cyan-300"
                type="button"
                onClick={handleAuth}
                disabled={authLoading}
              >
                {authLoading
                  ? "Working..."
                  : authMode === "sign-up"
                  ? "Create account"
                  : "Sign in"}
              </button>
            </div>
            {authMessage && (
              <p className="text-sm text-amber-200">{authMessage}</p>
            )}
            <p className="text-xs text-slate-400">
              Use letters, numbers, dots, or dashes. We create a Supabase account
              behind the scenes. Your username is tied to this project only.
            </p>
          </section>
        )}

        <section className="grid gap-4">
          {outage && (
            <div className="rounded-2xl border border-rose-400/40 bg-rose-400/10 px-4 py-3 text-sm text-rose-200">
              We’re having trouble syncing right now. Retrying in the background.
            </div>
          )}
          <div className="rounded-[32px] border border-white/10 bg-white/5 p-4 backdrop-blur">
            {loading ? (
              <div className="flex h-[420px] items-center justify-center text-slate-400">
                Warming up the grid...
              </div>
            ) : (
              <div
                className="grid gap-[2px] rounded-2xl bg-[#0c0f16] p-2"
                style={{ gridTemplateColumns: `repeat(${gridSize}, minmax(0, 1fr))` }}
                onClick={() => setPeekedTileId(null)}
              >
                {tiles.map((tile) => (
                  <button
                    key={tile.id}
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      handleTileClick(tile);
                    }}
                    disabled={!!tile.owner_id || pendingTiles.has(tile.id)}
                    title={tile.owner_name ? `Owned by ${tile.owner_name}` : "Unclaimed"}
                    className="group relative aspect-square rounded-[4px] border border-white/5 transition hover:scale-105 disabled:cursor-not-allowed"
                    style={{
                      backgroundColor: tile.owner_color ?? "#11151f",
                      boxShadow: tile.owner_id
                        ? "0 0 14px rgba(255,255,255,0.08)"
                        : "inset 0 0 0 1px rgba(255,255,255,0.05)",
                    }}
                  >
                    <span className="sr-only">Tile {tile.id}</span>
                    {!tile.owner_id && (
                      <span
                        className="block h-full w-full rounded-[4px] opacity-0 transition group-hover:opacity-100"
                        style={{
                          background:
                            "linear-gradient(135deg, rgba(255,255,255,0.18), rgba(255,255,255,0))",
                        }}
                      />
                    )}
                    {tile.owner_name && (
                      <span
                        className={`pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 rounded-full border border-white/10 bg-black/80 px-2 py-1 text-[10px] uppercase tracking-[0.18em] text-white transition ${
                          peekedTileId === tile.id
                            ? "opacity-100"
                            : "opacity-0 group-hover:opacity-100"
                        }`}
                      >
                        {tile.owner_name}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex items-center gap-3 text-xs uppercase tracking-[0.3em] text-slate-400">
            <span
              className={`h-2 w-2 rounded-full ${
                syncing || realtimeStatus !== "SUBSCRIBED"
                  ? "bg-amber-300"
                  : "bg-emerald-300"
              }`}
            />
            <span>
              {syncing || realtimeStatus !== "SUBSCRIBED"
                ? "Syncing"
                : "Live"}
            </span>
            <span className="text-slate-500">Supabase Realtime</span>
          </div>
        </section>
      </div>
    </div>
  );
}
