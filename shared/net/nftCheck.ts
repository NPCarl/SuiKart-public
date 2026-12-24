// Race servers check an NFT profile picture before other players see it: the player's wallet must hold
// the NFT (directly or in a kiosk, not listed for sale) and it must be from an approved collection.
// The picture address comes from the NFT's on-chain display, never from the player.
import { ownedNfts, forgetWallet, type Nft } from './sui.ts';
import { NFT_COLLECTIONS } from './nftCollections.ts';

/** A checked NFT: its picture and its Move type (which collection it is from), both read from the chain. */
export type CheckedNft = { image: string; type: string };
export type NftVerifier = (address: string, objectId: string) => Promise<CheckedNft | null>;

/** A verifier that reads each wallet at most once per `ttlMs` (a lobby rejoin or a second race reuses it). */
export function nftVerifier(
  opts: {
    lookup?: (address: string) => Promise<Nft[] | null>;
    ttlMs?: number;
    now?: () => number;
    maxWallets?: number;
  } = {},
): NftVerifier {
  const lookup =
    opts.lookup ??
    ((a: string) => {
      forgetWallet(a);
      return ownedNfts(a, NFT_COLLECTIONS);
    });
  const ttl = opts.ttlMs ?? 10 * 60_000,
    now = opts.now ?? Date.now,
    max = opts.maxWallets ?? 500;
  const seen = new Map<string, { at: number; list: Promise<Nft[] | null> }>();
  return async (address, objectId) => {
    const a = address.toLowerCase(),
      id = objectId.toLowerCase();
    let hit = seen.get(a);
    if (!hit || now() - hit.at > ttl) {
      hit = { at: now(), list: lookup(a).catch(() => null) };
      seen.delete(a);
      seen.set(a, hit);
      while (seen.size > max) seen.delete(seen.keys().next().value as string);
    }
    const list = await hit.list;
    // A failed lookup is not cached, so the next join tries again.
    if (!list) {
      if (seen.get(a) === hit) seen.delete(a);
      return null;
    }
    const nft = list.find((n) => n.objectId.toLowerCase() === id);
    return nft ? { image: nft.image, type: nft.type } : null;
  };
}
