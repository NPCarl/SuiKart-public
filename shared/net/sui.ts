// Read-only lookups on Sui mainnet through the public GraphQL RPC (JSON-RPC is switched off on the
// Foundation's nodes). Every answer is treated as untrusted text: callers escape it and accept only
// https pictures. Lookups are cached for the visit and fail quietly (null / empty list).
// The queries were checked against the schema in MystenLabs/sui crates/sui-indexer-alt-graphql/schema.graphql.
import { safeImageUrl } from './pictures.ts';
import { typeMatches, type Collection } from './nftCollections.ts';

export const SUI_GRAPHQL = 'https://graphql.mainnet.sui.io/graphql';
const KIOSK_CAP = '0x2::kiosk::KioskOwnerCap';
const PERSONAL_KIOSK_CAP =
  '0x0cb4bcc0560340eb1a1b929cabe56b33fc6449820ec8c1980d69bb98b649b802::personal_kiosk::PersonalKioskCap';
/** OriginByte kiosks (older marketplaces): the owner holds a token naming the kiosk. */
const OB_KIOSK_TOKEN = '0x95a441d389b07437d00dd07e0b6f05f513d7659b13fd7c5d3923c7d9d847199b::ob_kiosk::OwnerToken';
/**
 * Collectors can have hundreds of kiosks (marketplaces make one per purchase). Up to MAX_KIOSKS are read, KIOSK_GROUP
 * to a query (the RPC allows 300 nodes a query) and GROUPS_AT_ONCE queries at a time. Before 2026-11-24 only the first
 * 50 caps of each kind and 60 kiosks were read, so a busy holder's NFT could go unseen and the release turned them away.
 */
const MAX_KIOSKS = 400,
  KIOSK_GROUP = 10,
  GROUPS_AT_ONCE = 4,
  CAP_PAGES = 8,
  KIOSK_PAGES = 12;
const cache = new Map<string, Promise<unknown>>();

async function gql<T>(query: string, variables: Record<string, unknown>, timeoutMs = 8000): Promise<T | null> {
  const ctl = new AbortController(),
    t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(SUI_GRAPHQL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
      signal: ctl.signal,
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { data?: T };
    return j.data ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}
function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  if (!cache.has(key)) {
    const p = fn();
    cache.set(key, p);
    void p.then((v) => {
      if (v === null) cache.delete(key);
    });
  }
  return cache.get(key) as Promise<T>;
}

export const Q_DEFAULT_NAME = `query($a:SuiAddress!){address(address:$a){defaultNameRecord{domain}}}`;
export const Q_OWNED_OF_TYPE = `query($a:SuiAddress!,$t:String!,$after:String){address(address:$a){objects(first:50,after:$after,filter:{type:$t}){pageInfo{hasNextPage endCursor}nodes{address contents{type{repr}display{output}}}}}}`;
/** One page of a wallet's kiosk keys of one kind (plain cap, personal cap, OriginByte token). */
export const Q_KIOSK_CAPS = `query($a:SuiAddress!,$t:String!,$after:String){address(address:$a){objects(first:50,after:$after,filter:{type:$t}){pageInfo{hasNextPage endCursor}nodes{contents{json}}}}}`;
const KIOSK_FIELDS = `dynamicFields(first:50,after:$after){pageInfo{hasNextPage endCursor}nodes{name{type{repr}json}value{...on MoveObject{address contents{type{repr}display{output}}}}}}`;
export const Q_KIOSK_ITEMS = `query($k:SuiAddress!,$after:String){object(address:$k){${KIOSK_FIELDS}}}`;
/** The first page of several kiosks in one query: k0, k1... */
export const kioskGroupQuery = (n: number) =>
  `query(${Array.from({ length: n }, (_, i) => `$k${i}:SuiAddress!`).join(',')}){${Array.from({ length: n }, (_, i) => `k${i}:object(address:$k${i}){${KIOSK_FIELDS.replace(',after:$after', '')}}`).join(' ')}}`;

/** The wallet's default SuiNS name ("name.sui"), or null. */
export function defaultSuinsName(address: string): Promise<string | null> {
  return cached('name:' + address, async () => {
    const d = await gql<{ address: { defaultNameRecord: { domain: string } | null } | null }>(Q_DEFAULT_NAME, {
      a: address,
    });
    const n = d?.address?.defaultNameRecord?.domain;
    return typeof n === 'string' && /^[a-z0-9.-]{1,80}$/i.test(n) ? n.toLowerCase() : null;
  });
}

export type Nft = { objectId: string; type: string; name: string; image: string; collection: string };
type Page = { hasNextPage: boolean; endCursor: string | null };
type ObjNode = {
  address: string;
  contents: { type: { repr: string } | null; display: { output: Record<string, unknown> | null } | null } | null;
};

function toNft(n: ObjNode | null | undefined, collections: readonly Collection[], needPicture = true): Nft | null {
  if (!n || typeof n.address !== 'string' || !/^0x[0-9a-f]{64}$/i.test(n.address)) return null;
  const type = n.contents?.type?.repr ?? '';
  const col = collections.find((c) => typeMatches(type, c.type));
  if (!col) return null;
  const out = n.contents?.display?.output ?? {};
  const raw =
    typeof out.image_url === 'string' ? out.image_url : typeof out.thumbnail_url === 'string' ? out.thumbnail_url : '';
  const image = safeImageUrl(raw);
  if (!image && needPicture) return null;
  const name = typeof out.name === 'string' ? out.name.slice(0, 60) : col.name;
  return {
    objectId: n.address.toLowerCase(),
    type: type.slice(0, 300),
    name,
    image: image ?? '',
    collection: col.name,
  };
}
export { typeMatches };
type KioskField = { name: { type: { repr: string } | null; json: unknown } | null; value: ObjNode | null };
/** The NFT id of a kiosk sale listing record (0x2::kiosk::Listing), or null for any other record. */
export function listingId(f: KioskField): string | null {
  const t = f.name?.type?.repr ?? '';
  if (!/^0x0*2::kiosk::Listing$/.test(t)) return null;
  const j = f.name?.json as { id?: unknown } | null;
  return typeof j?.id === 'string' && /^0x[0-9a-f]{64}$/i.test(j.id) ? j.id.toLowerCase() : null;
}
function findKioskId(json: unknown, depth = 0): string | null {
  if (!json || typeof json !== 'object' || depth > 4) return null;
  const o = json as Record<string, unknown>;
  for (const k of ['for', 'kiosk'])
    if (typeof o[k] === 'string' && /^0x[0-9a-f]{64}$/i.test(o[k] as string)) return (o[k] as string).toLowerCase();
  for (const v of Object.values(o)) {
    const f = findKioskId(v, depth + 1);
    if (f) return f;
  }
  return null;
}

/**
 * NFTs from the approved collections that this wallet holds, directly or in its kiosks.
 * null when a lookup failed (so a caller never drops an avatar because the network hiccuped).
 * `anyPicture`: also count an NFT whose picture this game cannot show (the server's gate asks who holds one, not what
 * it looks like); its `image` is then ''.
 */
export function ownedNfts(
  address: string,
  collections: readonly Collection[],
  opts: { anyPicture?: boolean } = {},
): Promise<Nft[] | null> {
  if (!collections.length) return Promise.resolve([]);
  const needPicture = !opts.anyPicture;
  return cached(
    'nfts:' + address + ':' + (needPicture ? '' : 'any:') + collections.map((c) => c.type).join(','),
    async () => {
      const found = new Map<string, Nft>();
      let failed = false;
      type Objs = { pageInfo: Page; nodes: ObjNode[] } | null | undefined;
      const direct = async (c: Collection) => {
        let after: string | null = null;
        for (let page = 0; page < 4; page++) {
          const d: { address: { objects: Objs } | null } | null = await gql(Q_OWNED_OF_TYPE, {
            a: address,
            t: c.type,
            after,
          });
          if (!d) {
            failed = true;
            break;
          }
          const o: Objs = d.address?.objects;
          if (!o) break;
          for (const n of o.nodes) {
            const nft = toNft(n, collections, needPicture);
            if (nft) found.set(nft.objectId, nft);
          }
          if (!o.pageInfo.hasNextPage) break;
          after = o.pageInfo.endCursor;
        }
      };
      // Every kiosk key the wallet holds, all pages of each kind.
      const kiosks = new Set<string>();
      type Caps = { pageInfo: Page; nodes: { contents: { json: unknown } | null }[] } | null | undefined;
      const keys = async (type: string) => {
        let after: string | null = null;
        for (let page = 0; page < CAP_PAGES; page++) {
          const d: { address: { objects: Caps } | null } | null = await gql(Q_KIOSK_CAPS, {
            a: address,
            t: type,
            after,
          });
          if (!d) {
            failed = true;
            break;
          }
          const o: Caps = d.address?.objects;
          if (!o) break;
          for (const n of o.nodes) {
            const k = findKioskId(n.contents?.json);
            if (k) kiosks.add(k);
          }
          if (!o.pageInfo.hasNextPage) break;
          after = o.pageInfo.endCursor;
        }
      };
      await Promise.all([...collections.map(direct), keys(KIOSK_CAP), keys(PERSONAL_KIOSK_CAP), keys(OB_KIOSK_TOKEN)]);
      // An NFT listed for sale (a kiosk Listing record, exclusive or not) is skipped. A Lock record is not a
      // sale: royalty-enforced collections lock every NFT in its kiosk, so locked NFTs stay allowed.
      type Fields = { pageInfo: Page; nodes: KioskField[] } | null | undefined;
      const readGroup = async (group: string[]) => {
        const d = await gql<Record<string, { dynamicFields: Fields } | null>>(
          kioskGroupQuery(group.length),
          Object.fromEntries(group.map((k, i) => ['k' + i, k])),
        );
        if (!d) {
          failed = true;
          return;
        }
        await Promise.all(
          group.map(async (k, i) => {
            const here = new Map<string, Nft>(),
              listed = new Set<string>();
            let f: Fields = d['k' + i]?.dynamicFields;
            for (let page = 1; f; page++) {
              for (const n of f.nodes) {
                const id = listingId(n);
                if (id) {
                  listed.add(id);
                  continue;
                }
                const nft = toNft(n.value, collections, needPicture);
                if (nft) here.set(nft.objectId, nft);
              }
              if (!f.pageInfo.hasNextPage || page >= KIOSK_PAGES) break;
              const more: { object: { dynamicFields: Fields } | null } | null = await gql(Q_KIOSK_ITEMS, {
                k,
                after: f.pageInfo.endCursor,
              });
              if (!more) {
                failed = true;
                break;
              }
              f = more.object?.dynamicFields;
            }
            for (const [id, nft] of here) if (!listed.has(id)) found.set(id, nft);
          }),
        );
      };
      const list = [...kiosks].slice(0, MAX_KIOSKS),
        groups: string[][] = [];
      for (let i = 0; i < list.length; i += KIOSK_GROUP) groups.push(list.slice(i, i + KIOSK_GROUP));
      for (let i = 0; i < groups.length; i += GROUPS_AT_ONCE)
        await Promise.all(groups.slice(i, i + GROUPS_AT_ONCE).map(readGroup));
      return failed ? null : [...found.values()];
    },
  );
}
/** Forget cached lookups for a wallet (after the player asks to refresh). */
export function forgetWallet(address: string) {
  for (const k of [...cache.keys()]) if (k.includes(address)) cache.delete(k);
}
