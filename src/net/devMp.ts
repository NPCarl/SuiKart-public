// Development builds only: `?mp=ws://host:8787&lobby=0x...` joins a race on a local Node race server started with
// SUIKART_CHAIN=mock SUIKART_MOCK_AUTOSEAT=1 (server/README.md), with a throwaway in-browser wallet. Players go online
// through the Multiplayer menu (onlineMenu.ts) instead; production builds never read these parameters.
import { NetClient } from './netClient.ts';
import { netRaceView, type NetRace } from './raceView.ts';

export function devMpParams(): { url: string; lobby: string; items?: boolean } | null {
  if (!import.meta.env.DEV) return null;
  const q = new URLSearchParams(location.search);
  const url = q.get('mp');
  if (!url || !/^wss?:\/\//.test(url)) return null;
  // `&items=0` / `&items=1`: the lobby opener's choice (only the first player in an empty lobby is listened to).
  const items = q.get('items');
  return {
    url,
    lobby: q.get('lobby') ?? '0x' + '1'.repeat(64),
    ...(items === null ? {} : { items: items !== '0' && items !== 'off' }),
  };
}

export async function startDevMp(p: { url: string; lobby: string; items?: boolean }, kart: string): Promise<NetRace> {
  const { Ed25519Keypair } = await import('@mysten/sui/keypairs/ed25519');
  let secret: string | null = null;
  try {
    secret = sessionStorage.getItem('suikart-dev-key');
  } catch {}
  const kp = secret ? Ed25519Keypair.fromSecretKey(secret) : new Ed25519Keypair();
  try {
    sessionStorage.setItem('suikart-dev-key', kp.getSecretKey());
  } catch {}
  const client = new NetClient({
    url: p.url,
    lobby: p.lobby,
    kart,
    ...(p.items === undefined ? {} : { items: p.items }),
    signer: {
      address: kp.toSuiAddress(),
      signPersonalMessage: async (m) => (await kp.signPersonalMessage(new TextEncoder().encode(m))).signature,
    },
    log: (m) => console.info('[mp]', m),
  });
  client.connect();
  return { client, view: netRaceView(client) };
}
