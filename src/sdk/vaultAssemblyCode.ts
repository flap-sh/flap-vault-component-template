import { concatHex, keccak256, toHex } from "viem";
import type { Address, Hex, PublicClient } from "viem";

const emptyCodeHash = keccak256("0x");
const maxTargets = 16;
const probeTimeoutMs = 1_500;
const retryAfterMs = 30_000;

// Fixed, read-only initcode for a contract-creation eth_call (no "to").
// Begin at memory offset 1 to prefix the returned hashes with a zero byte.
// Otherwise a first hash starting with 0xef can fail contract creation (EIP-3541).
// Each validated address is exactly one PUSH20 operand.
function hashQuery(addresses: Address[]): Hex {
  return concatHex([
    ...addresses.map((address, index) => concatHex([
      "0x73", address, "0x3f", // PUSH20 address, EXTCODEHASH
      "0x61", toHex(1 + 32 * index, { size: 2 }), "0x52", // PUSH2 offset, MSTORE
    ])),
    "0x61", toHex(1 + 32 * addresses.length, { size: 2 }), "0x6000f3", // RETURN(0, size)
  ]);
}

type Batch = { addresses: Address[]; result: Promise<(Hex | undefined)[]> };

/** One reader per host policy. Only batch calls queued in the same turn and block. */
export function createAssemblyCodeReader(client: PublicClient) {
  const pending = new Map<bigint, Batch>();
  let retryAt = 0;

  async function readCodes(addresses: Address[], blockNumber: bigint) {
    return Promise.all(addresses.map(async address => {
      const code = await client.getCode({ address, blockNumber });
      return code && code !== "0x" ? keccak256(code) : undefined;
    }));
  }

  async function readBatch(addresses: Address[], blockNumber: bigint) {
    if (typeof client.call !== "function" || Date.now() < retryAt) return readCodes(addresses, blockNumber);
    const data = hashQuery(addresses);
    let cancelTimeout: (() => void) | undefined;
    let result: Hex | undefined;
    try {
      // Some gateways reject calls without a destination. Bound the probe,
      // then briefly use fresh getCode reads before retrying the fast path.
      const response = await Promise.race([
        client.call({ data, blockNumber, batch: false }),
        new Promise<undefined>(resolve => {
          const timer = setTimeout(() => resolve(undefined), probeTimeoutMs);
          cancelTimeout = () => clearTimeout(timer);
        }),
      ]);
      result = response?.data;
    } catch {
      // An RPC failure is never evidence that a pin matched.
    } finally {
      cancelTimeout?.();
    }
    if (result === undefined || result === "0x") {
      retryAt = Date.now() + retryAfterMs;
      return readCodes(addresses, blockNumber);
    }

    // Malformed or mismatched proofs must never trigger a second opinion.
    if (typeof result !== "string" || result.length !== 4 + addresses.length * 64 || !/^0x00[0-9a-f]+$/i.test(result)) {
      throw new Error("vault-assembly/invalid-code-hashes");
    }
    return addresses.map((_, index) => {
      const hash = ("0x" + result.slice(4 + 64 * index, 68 + 64 * index)).toLowerCase() as Hex;
      // EXTCODEHASH distinguishes nonexistent accounts and empty code.
      return /^0x0+$/.test(hash) || hash === emptyCodeHash ? undefined : hash;
    });
  }

  return async (address: Address, blockNumber: bigint) => {
    if (!/^0x[0-9a-fA-F]{40}$/.test(address) || /^0x0+$/.test(address)) {
      throw new Error("vault-assembly/invalid-code-target");
    }
    const target = address.toLowerCase() as Address;
    let batch = pending.get(blockNumber);
    if (!batch) {
      const addresses: Address[] = [];
      const result = Promise.resolve().then(() => {
        // Discard before I/O. Even another validation at the same height
        // must not reuse a previous or in-flight proof.
        pending.delete(blockNumber);
        return readBatch(addresses, blockNumber);
      });
      batch = { addresses, result };
      pending.set(blockNumber, batch);
    }
    let index = batch.addresses.indexOf(target);
    if (index === -1) {
      if (batch.addresses.length >= maxTargets) throw new Error("vault-assembly/too-many-code-targets");
      index = batch.addresses.push(target) - 1;
    }
    return (await batch.result)[index];
  };
}
