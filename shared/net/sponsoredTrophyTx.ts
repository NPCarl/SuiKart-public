import { bcs } from '@mysten/sui/bcs';
import { BADGE_PACKAGE } from './trophies.ts';

const SUI_CLOCK_ID = '0x0000000000000000000000000000000000000000000000000000000000000006';

export type TrophyClaimFields = {
  registry: string;
  raceId: string;
  trackId: string;
  position: number;
  stateHash: string;
  recipient: string;
  expiresAtMs: number;
  /** Either 128-char hex (server ledger) or base64 (wire message) of the 64-byte Ed25519 signature. */
  signature: string;
};

export type ValidatedSponsoredTx = {
  sender: string;
  gasOwner: string;
  gasBudgetMist: number;
};

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/i, '').toLowerCase();
  if (!/^[0-9a-f]+$/.test(clean) || clean.length % 2 !== 0) throw new Error('invalid hex bytes');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function decodeClaimSignature(sig: string): Uint8Array {
  if (/^[0-9a-f]{128}$/i.test(sig)) return hexToBytes(sig);
  const bytes = fromBase64(sig);
  if (bytes.length !== 64) throw new Error('invalid trophy claim signature length');
  return bytes;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function readPureBytes(input: unknown): Uint8Array {
  const pure = (input as { $kind?: string; Pure?: { bytes?: string } } | undefined)?.Pure;
  if (!pure || typeof pure.bytes !== 'string') throw new Error('expected pure transaction input');
  return fromBase64(pure.bytes);
}

function readSharedObjectId(input: unknown): string {
  const obj = (input as { Object?: { SharedObject?: { objectId?: string } } } | undefined)?.Object?.SharedObject;
  if (!obj || typeof obj.objectId !== 'string') throw new Error('expected shared object input');
  return obj.objectId.toLowerCase();
}

function isSuiAddress(s: unknown): s is string {
  return typeof s === 'string' && /^0x[0-9a-f]{64}$/i.test(s);
}

/**
 * Validates that base64-encoded Sui `TransactionData` bytes represent an exact, gas-sponsored
 * `badge::mint` call for `claim` with a distinct sponsor gas owner and no extra commands.
 */
export function validateSponsoredTrophyTx(
  txBytesBase64: string,
  claim: TrophyClaimFields,
  opts: { packageId?: string; maxGasBudgetMist?: number } = {},
): ValidatedSponsoredTx {
  if (!txBytesBase64 || typeof txBytesBase64 !== 'string') throw new Error('missing sponsored transaction bytes');
  const packageId = (opts.packageId ?? BADGE_PACKAGE).toLowerCase();
  const recipient = claim.recipient.toLowerCase();
  if (!isSuiAddress(recipient)) throw new Error('invalid claim recipient');

  let parsed: ReturnType<typeof bcs.TransactionData.parse>;
  try {
    parsed = bcs.TransactionData.parse(fromBase64(txBytesBase64));
  } catch {
    throw new Error('malformed sponsored transaction bytes');
  }
  if (parsed.$kind !== 'V1' || !parsed.V1) throw new Error('unsupported transaction data version');
  const v1 = parsed.V1;

  const sender = v1.sender?.toLowerCase();
  if (!isSuiAddress(sender) || sender !== recipient) {
    throw new Error('sponsored transaction sender does not match recipient');
  }

  const gasData = v1.gasData;
  const gasOwner = gasData?.owner?.toLowerCase();
  if (!isSuiAddress(gasOwner)) throw new Error('sponsored transaction missing gas owner');
  if (gasOwner === sender) {
    throw new Error('transaction is not gas-sponsored (gas owner matches player wallet)');
  }
  if (!Array.isArray(gasData.payment) || gasData.payment.length === 0) {
    throw new Error('sponsored transaction missing sponsor gas coins');
  }
  const gasBudgetMist = Number(gasData.budget);
  if (!Number.isSafeInteger(gasBudgetMist) || gasBudgetMist <= 0) {
    throw new Error('sponsored transaction has invalid gas budget');
  }
  if (opts.maxGasBudgetMist !== undefined && gasBudgetMist > opts.maxGasBudgetMist) {
    throw new Error('sponsored transaction gas budget exceeds server limit');
  }

  if (v1.kind.$kind !== 'ProgrammableTransaction' || !v1.kind.ProgrammableTransaction) {
    throw new Error('sponsored transaction must be a programmable transaction');
  }
  const pt = v1.kind.ProgrammableTransaction;
  if (!Array.isArray(pt.commands) || pt.commands.length !== 1) {
    throw new Error('sponsored transaction must contain exactly one command');
  }
  const cmd = pt.commands[0];
  if (cmd.$kind !== 'MoveCall' || !cmd.MoveCall) {
    throw new Error('sponsored transaction command must be a MoveCall');
  }
  const mc = cmd.MoveCall;
  if (
    mc.package.toLowerCase() !== packageId ||
    mc.module !== 'badge' ||
    mc.function !== 'mint' ||
    (mc.typeArguments && mc.typeArguments.length > 0)
  ) {
    throw new Error('sponsored transaction does not call badge::mint on the expected package');
  }
  if (!Array.isArray(mc.arguments) || mc.arguments.length !== 8) {
    throw new Error('sponsored transaction has unexpected badge::mint argument count');
  }

  const inputs = Array.isArray(pt.inputs) ? pt.inputs : [];
  if (inputs.length !== 8 || new Set(mc.arguments.map((a) => a.Input)).size !== 8)
    throw new Error('Unexpected trophy inputs');
  const argInput = (argIdx: number): unknown => {
    const arg = mc.arguments[argIdx] as { $kind?: string; Input?: number } | undefined;
    if (!arg || arg.$kind !== 'Input' || typeof arg.Input !== 'number' || arg.Input < 0 || arg.Input >= inputs.length) {
      throw new Error(`sponsored transaction argument ${argIdx} is not a valid input`);
    }
    return inputs[arg.Input];
  };

  if (readSharedObjectId(argInput(0)) !== claim.registry.toLowerCase()) {
    throw new Error('sponsored transaction registry does not match claim');
  }
  const raceIdBytes = new Uint8Array(bcs.vector(bcs.u8()).parse(readPureBytes(argInput(1))));
  if (!bytesEqual(raceIdBytes, new TextEncoder().encode(claim.raceId))) {
    throw new Error('sponsored transaction race_id does not match claim');
  }
  const stateHashBytes = new Uint8Array(bcs.vector(bcs.u8()).parse(readPureBytes(argInput(2))));
  if (!bytesEqual(stateHashBytes, hexToBytes(claim.stateHash))) {
    throw new Error('sponsored transaction state_hash does not match claim');
  }
  const trackIdBytes = new Uint8Array(bcs.vector(bcs.u8()).parse(readPureBytes(argInput(3))));
  if (!bytesEqual(trackIdBytes, new TextEncoder().encode(claim.trackId))) {
    throw new Error('sponsored transaction track_id does not match claim');
  }
  const position = bcs.u8().parse(readPureBytes(argInput(4)));
  if (position !== claim.position) {
    throw new Error('sponsored transaction position does not match claim');
  }
  const sigBytes = new Uint8Array(bcs.vector(bcs.u8()).parse(readPureBytes(argInput(5))));
  if (!bytesEqual(sigBytes, decodeClaimSignature(claim.signature))) {
    throw new Error('sponsored transaction signature does not match claim');
  }
  const expiresAtMs = Number(bcs.u64().parse(readPureBytes(argInput(6))));
  if (expiresAtMs !== claim.expiresAtMs) {
    throw new Error('sponsored transaction expires_at_ms does not match claim');
  }
  if (readSharedObjectId(argInput(7)) !== SUI_CLOCK_ID) {
    throw new Error('sponsored transaction clock object is invalid');
  }

  return { sender, gasOwner, gasBudgetMist };
}
