import { ed25519 } from "@noble/curves/ed25519";
import { hmac } from "@noble/hashes/hmac";
import { sha512 } from "@noble/hashes/sha2";
import { bech32m } from "@scure/base";
import { derivePublicKey, signMessage, verifySignature } from "@zk-kit/eddsa-poseidon";
import { poseidon1, poseidon3 } from "poseidon-lite";

export type DemoZerozkAddress = `0zk1${string}`;

export type DemoWorkerRequest =
  | { operation: "derive"; signature: ArrayBuffer }
  | { operation: "sign"; signature: ArrayBuffer; address: DemoZerozkAddress };

export type DemoWorkerReply =
  | { status: "derived"; address: DemoZerozkAddress }
  | { status: "signed" }
  | { status: "failed" };

const utf8 = new TextEncoder();
const SEED_PROFILE = utf8.encode("Flap 0zk local demo seed v1");
const CONTROL_CHALLENGE = utf8.encode("Flap 0zk local demo control challenge v1");
const CURVE_SEED = utf8.encode("babyjubjub seed");
const NETWORK_MASK = utf8.encode("railgun");
const FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const HARDENED = 0x80000000;
const SPENDING_PATH = [44, 1984, 0, 0, 0];
const VIEWING_PATH = [420, 1984, 0, 0, 0];
const DEMO_NETWORK_ID = 56n;

function fromBigEndian(bytes: Uint8Array): bigint {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  return value;
}

// Railgun hardened node paths are public. The demo input seed uses its own profile.
// Source: https://github.com/Railgun-Community/engine/blob/main/src/key-derivation/wallet-node.ts
function deriveKey(master: Uint8Array, path: readonly number[]): Uint8Array {
  const input = new Uint8Array(37);
  const indexBytes = new DataView(input.buffer);
  let node: Uint8Array = master.slice();

  try {
    for (const index of path) {
      input.set(node.subarray(0, 32), 1);
      indexBytes.setUint32(33, HARDENED + index);
      const child = hmac(sha512, node.subarray(32), input);
      node.fill(0);
      node = child;
    }

    return node.slice(0, 32);
  } finally {
    input.fill(0);
    node.fill(0);
  }
}

// Address v1 contains the master public key, masked EVM network ID and viewing public key.
// Source: https://github.com/Railgun-Community/engine/blob/main/src/key-derivation/bech32.ts
function encodeAddress(masterPublicKey: bigint, viewingPublicKey: Uint8Array): DemoZerozkAddress {
  const payload = new Uint8Array(73);
  const fields = new DataView(payload.buffer);
  payload[0] = 1;

  for (let index = 32; index > 0; index--) {
    payload[index] = Number(masterPublicKey & 0xffn);
    masterPublicKey >>= 8n;
  }

  fields.setBigUint64(33, DEMO_NETWORK_ID);
  for (let index = 0; index < NETWORK_MASK.length; index++) {
    payload[33 + index] ^= NETWORK_MASK[index];
  }
  payload.set(viewingPublicKey, 41);

  return bech32m.encode("0zk", bech32m.toWords(payload), 127) as DemoZerozkAddress;
}

/** Runs in the local demo wallet's dedicated worker. The only output is public status/address. */
export function runDemoWalletOperation(request: DemoWorkerRequest): DemoWorkerReply {
  const input = new Uint8Array(request.signature);
  let seed: Uint8Array | undefined;
  let master: Uint8Array | undefined;
  let spendingKey: Uint8Array | undefined;
  let viewingKey: Uint8Array | undefined;

  try {
    if (input.length !== 65 || (input[64] !== 27 && input[64] !== 28)) {
      return { status: "failed" };
    }

    seed = hmac(sha512, SEED_PROFILE, input);
    input.fill(0);
    master = hmac(sha512, CURVE_SEED, seed);
    seed.fill(0);
    spendingKey = deriveKey(master, SPENDING_PATH);
    viewingKey = deriveKey(master, VIEWING_PATH);
    master.fill(0);

    const spendingPublicKey = derivePublicKey(spendingKey);
    const viewingPublicKey = ed25519.getPublicKey(viewingKey);
    const nullifier = poseidon1([fromBigEndian(viewingKey) % FIELD]);
    const masterPublicKey = poseidon3([...spendingPublicKey, nullifier]);
    const address = encodeAddress(masterPublicKey, viewingPublicKey);

    if (request.operation === "derive") return { status: "derived", address };
    if (address !== request.address) return { status: "failed" };

    const nonce = crypto.getRandomValues(new Uint8Array(32));
    const challenge = fromBigEndian(hmac(sha512, CONTROL_CHALLENGE, nonce)) % FIELD;
    const signature = signMessage(spendingKey, challenge);
    return verifySignature(challenge, signature, spendingPublicKey)
      ? { status: "signed" }
      : { status: "failed" };
  } finally {
    input.fill(0);
    seed?.fill(0);
    master?.fill(0);
    spendingKey?.fill(0);
    viewingKey?.fill(0);
  }
}
