import { describe, expect, it } from "vitest";
import {
  buildSignTxApduChunks,
  DEFAULT_STELLAR_BIP32_PATH,
  encodeBip32Path,
  frameApduToHidPackets,
} from "./ledger-signer.js";

describe("LedgerWebHidSigner APDU & HID framing", () => {
  it("encodes default Stellar BIP-32 path 44'/148'/0' in big-endian", () => {
    const encoded = encodeBip32Path(DEFAULT_STELLAR_BIP32_PATH);
    expect(encoded).toHaveLength(13); // 1 byte count + 3 * 4 bytes
    expect(encoded[0]).toBe(3);
    const view = new DataView(encoded.buffer);
    expect(view.getUint32(1, false)).toBe(0x8000002c); // 44'
    expect(view.getUint32(5, false)).toBe(0x80000094); // 148'
    expect(view.getUint32(9, false)).toBe(0x80000000); // 0'
  });

  it("frames multi-packet APDUs into 64-byte Ledger HID packets", () => {
    const apdu = new Uint8Array(120).fill(0xab);
    const packets = frameApduToHidPackets(apdu);
    expect(packets).toHaveLength(3); // 57 + 59 + 4 = 120
    expect(packets[0]).toHaveLength(64);
    expect(packets[0]?.[0]).toBe(0x01);
    expect(packets[0]?.[1]).toBe(0x01);
    expect(packets[0]?.[2]).toBe(0x05);
    expect(packets[0]?.[5]).toBe(0);
    expect(packets[0]?.[6]).toBe(120);
    expect(packets[1]?.[4]).toBe(1); // seq = 1
    expect(packets[2]?.[4]).toBe(2); // seq = 2
  });

  it("chunks large Stellar signature bases into INS_SIGN_TX APDU packets with P1/P2 flags", () => {
    const fakeSigBase = new Uint8Array(520).fill(0x11);
    const chunks = buildSignTxApduChunks(DEFAULT_STELLAR_BIP32_PATH, fakeSigBase);
    expect(chunks.length).toBeGreaterThan(2);

    // First chunk: P1 = 0x00 (first), P2 = 0x80 (more)
    expect(chunks[0]?.[0]).toBe(0xe0);
    expect(chunks[0]?.[1]).toBe(0x04);
    expect(chunks[0]?.[2]).toBe(0x00);
    expect(chunks[0]?.[3]).toBe(0x80);

    // Last chunk: P1 = 0x80 (more), P2 = 0x00 (last)
    const last = chunks[chunks.length - 1];
    expect(last?.[2]).toBe(0x80);
    expect(last?.[3]).toBe(0x00);
  });
});
