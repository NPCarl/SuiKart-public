import { canonicalTrackId } from './legacyTrackIds.ts';
import { SUI_GRAPHQL } from './sui.ts';

export const BADGE_PACKAGE = '0xa359e8de75bdcb39374e5271c94241d12ee6680bb538d951e1545a645dde0e96';
export const BADGE_REGISTRY_ID = '0x1117ba86673adfadd30820d85ad4daa59dab80bb53763e505d245840c1f65bd0';
export const BADGE_STRUCT_TYPE = `${BADGE_PACKAGE}::badge::Badge`;

export const TROPHY_CIRCUITS = [
  { id: 'sno-fi-summit', name: 'Sno-Fi Summit' },
  { id: 'coral-city-circuit', name: 'Coral City Circuit' },
  { id: 'area-fifty-fun', name: 'Area Fifty-Fun' },
  { id: 'downpour-drift', name: 'Downpour Drift' },
] as const;

export type TrophyCircuitId = (typeof TROPHY_CIRCUITS)[number]['id'];
export type TrophyPosition = 1 | 2 | 3;
export type TrophyTier = 'gold' | 'silver' | 'bronze';

export const TROPHY_TIERS = [
  { position: 1 as TrophyPosition, tier: 'gold' as TrophyTier, label: 'Gold', ordinal: 'first' },
  { position: 2 as TrophyPosition, tier: 'silver' as TrophyTier, label: 'Silver', ordinal: 'second' },
  { position: 3 as TrophyPosition, tier: 'bronze' as TrophyTier, label: 'Bronze', ordinal: 'third' },
] as const;

export type TrophySpec = {
  slotKey: string;
  trackId: TrophyCircuitId;
  trackName: string;
  position: TrophyPosition;
  tier: TrophyTier;
  label: string;
  title: string;
  description: string;
};

export const TROPHY_CATALOG: readonly TrophySpec[] = TROPHY_CIRCUITS.flatMap((circuit) =>
  TROPHY_TIERS.map((t) => ({
    slotKey: `${circuit.id}:${t.position}`,
    trackId: circuit.id,
    trackName: circuit.name,
    position: t.position,
    tier: t.tier,
    label: t.label,
    title: `SuiKart — ${circuit.name} ${t.label}`,
    description: `Awarded for finishing ${t.ordinal} in a verified multiplayer race on ${circuit.name}.`,
  })),
);

const CATALOG_BY_KEY = new Map<string, TrophySpec>(TROPHY_CATALOG.map((t) => [t.slotKey, t]));
const CIRCUIT_IDS = new Set<string>(TROPHY_CIRCUITS.map((c) => c.id));

export function isTrophyCircuit(trackId: string): trackId is TrophyCircuitId {
  return CIRCUIT_IDS.has(canonicalTrackId(trackId));
}

export function trophySlotKey(trackId: string, position: number): string | null {
  if (position !== 1 && position !== 2 && position !== 3) return null;
  const canonical = canonicalTrackId(trackId);
  if (!CIRCUIT_IDS.has(canonical)) return null;
  return `${canonical}:${position}`;
}

export function trophyInfo(trackId: string, position: number): TrophySpec | null {
  const key = trophySlotKey(trackId, position);
  return key ? (CATALOG_BY_KEY.get(key) ?? null) : null;
}

export function suiscanObjectUrl(objectId: string): string {
  return `https://suiscan.xyz/mainnet/object/${encodeURIComponent(objectId)}`;
}

export function suiscanTxUrl(digest: string): string {
  return `https://suiscan.xyz/mainnet/tx/${encodeURIComponent(digest)}`;
}

export type OwnedTrophy = {
  slotKey: string;
  trackId: TrophyCircuitId;
  position: TrophyPosition;
  objectId: string;
  raceId: string;
  mintedAtMs: number;
};

export function decodeMoveUtf8(value: unknown): string | null {
  if (Array.isArray(value)) {
    const bytes = new Uint8Array(value.length);
    for (let i = 0; i < value.length; i++) {
      const n = Number(value[i]);
      if (!Number.isInteger(n) || n < 0 || n > 255) return null;
      bytes[i] = n;
    }
    return new TextDecoder().decode(bytes);
  }
  if (typeof value === 'string') {
    if (value.length > 0 && value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
      try {
        const bin = atob(value);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
        if (/^[\x20-\x7e]+$/.test(decoded)) return decoded;
      } catch {
        // Fall through to raw string.
      }
    }
    return value;
  }
  return null;
}

export function parseBadgeObjectNode(node: {
  address?: unknown;
  contents?: { json?: unknown } | null;
}): OwnedTrophy | null {
  if (!node || typeof node.address !== 'string' || !/^0x[0-9a-f]{64}$/i.test(node.address)) return null;
  const json = node.contents?.json;
  if (!json || typeof json !== 'object') return null;
  const fields = json as Record<string, unknown>;
  const rawTrack = decodeMoveUtf8(fields.track_id);
  const rawRace = decodeMoveUtf8(fields.race_id) ?? '';
  const pos = Number(fields.position);
  if (!rawTrack || (pos !== 1 && pos !== 2 && pos !== 3)) return null;
  const spec = trophyInfo(rawTrack, pos);
  if (!spec) return null;
  const mintedAtMs = Number(fields.minted_at_ms);
  return {
    slotKey: spec.slotKey,
    trackId: spec.trackId,
    position: spec.position,
    objectId: node.address.toLowerCase(),
    raceId: rawRace,
    mintedAtMs: Number.isFinite(mintedAtMs) && mintedAtMs > 0 ? mintedAtMs : 0,
  };
}

export const Q_OWNED_BADGES = `query($a:SuiAddress!,$t:String!,$after:String){address(address:$a){objects(first:50,after:$after,filter:{type:$t}){pageInfo{hasNextPage endCursor}nodes{address contents{json}}}}}`;

/**
 * Fetches verified on-chain SuiKart trophies owned by `address` from Sui GraphQL.
 * Throws when the network or RPC fails so callers can fail closed (sponsorship) or show an unavailable state (UI).
 */
export async function fetchOwnedTrophies(
  address: string,
  opts: {
    graphqlUrl?: string;
    fetchFn?: typeof fetch;
    timeoutMs?: number;
    packageId?: string;
  } = {},
): Promise<OwnedTrophy[]> {
  const addr = address.toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(addr)) throw new Error('invalid Sui address');
  const url = opts.graphqlUrl ?? SUI_GRAPHQL;
  const fetchFn = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const structType = `${(opts.packageId ?? BADGE_PACKAGE).toLowerCase()}::badge::Badge`;

  const bySlot = new Map<string, OwnedTrophy>();
  let after: string | null = null;
  for (let page = 0; page < 10; page++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: Q_OWNED_BADGES, variables: { a: addr, t: structType, after } }),
        signal: ctl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new Error(`Sui GraphQL returned HTTP ${res.status}`);
    const payload = (await res.json()) as {
      errors?: { message?: string }[];
      data?: {
        address?: {
          objects?: {
            pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
            nodes?: { address?: unknown; contents?: { json?: unknown } | null }[];
          } | null;
        } | null;
      };
    };
    if (payload.errors?.length) {
      throw new Error(payload.errors[0]?.message ?? 'Sui GraphQL error');
    }
    const objects = payload.data?.address?.objects;
    if (!Array.isArray(objects?.nodes) || typeof objects.pageInfo?.hasNextPage !== 'boolean')
      throw new Error('Incomplete trophy data');
    for (const node of objects.nodes ?? []) {
      const trophy = parseBadgeObjectNode(node);
      if (!trophy) throw new Error('Invalid trophy data');
      const prev = bySlot.get(trophy.slotKey);
      if (!prev || (trophy.mintedAtMs > 0 && (prev.mintedAtMs === 0 || trophy.mintedAtMs < prev.mintedAtMs))) {
        bySlot.set(trophy.slotKey, trophy);
      }
    }
    if (!objects.pageInfo.hasNextPage) break;
    if (!objects.pageInfo.endCursor || page === 9 || after === objects.pageInfo.endCursor)
      throw new Error('Incomplete trophy list');
    after = objects.pageInfo.endCursor;
  }
  return [...bySlot.values()];
}
