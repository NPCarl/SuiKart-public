// 2026-11-23: Pumplienz added). To add one: its Move type (package::module::Struct; every type argument is accepted)
// and a display name, then allow its picture host in public/_headers and worker/headers.ts (img-src). If that host sends
// no CORS header (test: an Image with crossOrigin='anonymous' fails to load), add it to PROXIED_PICTURE_HOSTS in
// shared/net/pictures.ts too, or the picture shows in menus but not on the driver's helmet.
// Pictures come from each NFT's on-chain display (image_url). Only https pictures are shown; ipfs:// goes
// through the ipfs.io gateway.
export type Collection = { name: string; type: string };

/** The Snorkel Explorers' Move type: their holder perks, Reg's lines for them and Reef Records all go by it. */
export const SNORKEL_TYPE =
  '0xf74b6469d18dc7669e84d6d11c898e500ce585eb585683e8716fe1212f31c3d8::snorkel_explorers::Nft';
/** "0xabc::m::T" matches "0xabc::m::T" and "0xabc::m::T<...>". Leading zeros in the package are ignored. */
export function typeMatches(repr: string, want: string): boolean {
  const norm = (s: string) => s.replace(/0x0*([0-9a-f]+)/gi, (_, h) => '0x' + h.toLowerCase());
  const r = norm(repr),
    w = norm(want);
  return r === w || r.startsWith(w + '<');
}
/** Is this NFT type a Snorkel Explorer? */
export const isSnorkelType = (type: string | undefined): boolean => !!type && typeMatches(type, SNORKEL_TYPE);

export const NFT_COLLECTIONS: readonly Collection[] = [
  // 500 NFTs. Pictures on IPFS (ipfs.io). Type read from the package on mainnet, 2026-11-22.
  {
    name: 'Snorkel Explorers',
    type: SNORKEL_TYPE,
  },
  // Lofi's 5,555 Mystic Yetis. Pictures on mysticyetinft.wal.app (Walrus). Type from TradePort, checked on mainnet.
  {
    name: 'Mystic Yetis',
    type: '0xb07b09b016d28f989b6adda8069096da0c0a0ff6490f6e0866858c023b061bee::mystic_yeti::MysticYeti',
  },
  // Pumplienz (SuiPump's alien collection, the Pumplians of Area Fifty-Fun). Pictures on assets.alienz.tech.
  // Type from Drip Market, checked on mainnet 2026-11-23 (NFTs sit in kiosks).
  {
    name: 'Pumplienz',
    type: '0xc813dd750cff7592251334cd65e5d34a368cd6fbe3207103978415fbff877057::collection::Pumplienz',
  },
];
