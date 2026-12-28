(() => {
  const input = document.getElementById("test-vector");
  const generate = document.getElementById("generate-proof");
  const status = document.getElementById("prover-status");
  const copy = JSON.parse(document.getElementById("prover-copy").textContent);
  const { kind, requestId } = JSON.parse(document.getElementById("prover-request").textContent);

  const scalarField = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;
  const baseField = 0x1a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffaaabn;
  const hashLimit = 1n << 248n;
  const depth = 16;
  const maxVectorSize = 32 * 1024;

  // snarkjs verification has no single-thread option. Its curve engine falls
  // back to single-threaded execution when Worker is unavailable in this frame.
  Object.defineProperty(globalThis, "Worker", { value: undefined });

  function unsignedDecimal(value, limit, minimum = 0n) {
    if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,114})$/.test(value)) {
      throw new Error("Invalid decimal");
    }
    const number = BigInt(value);
    if (number < minimum || number >= limit) throw new Error("Invalid field value");
    return value;
  }

  function readStep(step, mode) {
    const witness = step?.circuitInput;
    const signals = step?.expectedOutput?.publicSignals;
    if (
      witness?.mode !== mode ||
      !Array.isArray(signals) ||
      signals.length !== 5 ||
      !Array.isArray(witness.siblings) ||
      witness.siblings.length !== depth ||
      !Array.isArray(witness.pathIndices) ||
      witness.pathIndices.length !== depth ||
      !witness.pathIndices.every((index) => index === 0 || (mode === 1 && index === 1))
    ) {
      throw new Error("Invalid vector shape");
    }

    const siblings = witness.siblings.map((value) => unsignedDecimal(value, scalarField));
    if (mode === 0 && siblings.some((value) => value !== "0")) {
      throw new Error("Invalid join path");
    }

    const messageHash = unsignedDecimal(witness.messageHash, hashLimit);
    const scopeHash = unsignedDecimal(witness.scopeHash, hashLimit);
    const [expectedRoot, expectedNullifier, expectedMessage, expectedScope, expectedMode] = signals;
    if (expectedMessage !== messageHash || expectedScope !== scopeHash || expectedMode !== String(mode)) {
      throw new Error("Invalid expected signals");
    }

    return {
      witness: {
        secret: unsignedDecimal(witness.secret, scalarField, 1n),
        siblings,
        pathIndices: witness.pathIndices.slice(),
        messageHash,
        scopeHash,
        mode,
      },
      expected: [
        unsignedDecimal(expectedRoot, scalarField, 1n),
        unsignedDecimal(expectedNullifier, scalarField, 1n),
        messageHash,
        scopeHash,
        String(mode),
      ],
    };
  }

  function clearWitness(witness) {
    witness.secret = "";
    witness.siblings.length = 0;
    witness.pathIndices.length = 0;
  }

  async function readVector(file) {
    if (!file || file.size === 0 || file.size > maxVectorSize) {
      throw new Error("Invalid vector file size");
    }
    const vector = JSON.parse(await file.text());
    return kind === "shield"
      ? readStep(vector?.step1_shield_deposit, 0)
      : readStep(vector?.step2_exit_redeem, 1);
  }

  function decodeBase64(data) {
    return Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
  }

  function encodeProof(proof) {
    const [ax, ay] = proof.pi_a;
    const [[bx0, bx1], [by0, by1]] = proof.pi_b;
    const [cx, cy] = proof.pi_c;
    // The BSC verifier expects EIP-2537 G1, G2 (c0 then c1), G1 encoding.
    const coordinates = [ax, ay, bx0, bx1, by0, by1, cx, cy];
    return "0x" + coordinates.map((value) =>
      BigInt(unsignedDecimal(value, baseField)).toString(16).padStart(128, "0")
    ).join("");
  }

  async function proveStep(groth16, step, wasm, zkey, vkey) {
    const { proof, publicSignals } = await groth16.fullProve(
      step.witness, wasm, zkey, undefined, undefined, { singleThread: true }
    );
    clearWitness(step.witness);
    if (
      !Array.isArray(publicSignals) ||
      publicSignals.length !== step.expected.length ||
      !publicSignals.every((value, index) => value === step.expected[index]) ||
      !await groth16.verify(vkey, publicSignals, proof)
    ) {
      throw new Error("Invalid proof");
    }
    const [root, nullifier] = publicSignals;
    return { root, nullifier, proofBytes: encodeProof(proof), publicSignals };
  }

  async function generateProof() {
    let file = input.files[0];
    input.value = "";
    input.disabled = true;
    generate.disabled = true;
    status.textContent = copy.running;

    let step;
    try {
      try {
        step = await readVector(file);
      } catch {
        status.textContent = copy.invalid;
        return;
      } finally {
        file = null;
      }

      const assets = JSON.parse(document.getElementById("prover-assets").textContent);
      const wasm = decodeBase64(assets.wasm);
      const zkey = decodeBase64(assets.zkey);
      const groth16 = globalThis.snarkjs.groth16;
      const result = await proveStep(groth16, step, wasm, zkey, assets.vkey);
      status.textContent = copy.done;
      window.parent.postMessage(
        { type: "flap:local-vault-proof-result", requestId, result },
        location.origin,
      );
    } catch {
      status.textContent = copy.failed;
    } finally {
      if (step) clearWitness(step.witness);
      input.disabled = false;
    }
  }

  generate.disabled = true;
  input.addEventListener("change", () => {
    generate.disabled = input.files.length !== 1;
    status.textContent = input.files.length === 1 ? copy.selected : copy.ready;
  });
  generate.addEventListener("click", generateProof);
})();
