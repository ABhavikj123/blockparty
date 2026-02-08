const FALLBACK_UUID = () =>
  `bp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export const createUserId = () => {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return FALLBACK_UUID();
};

const sanitizeUsername = (username: string) =>
  username
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);

export const formatUserEmail = (username: string) => {
  const safe = sanitizeUsername(username);
  if (!safe) {
    return null;
  }
  return `${safe}@blockparty.local`;
};

export const normalizeUsername = (username: string) => sanitizeUsername(username);
