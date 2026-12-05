/// <reference lib="dom" />

import { Keypair, StrKey, Transaction, TransactionBuilder, xdr } from "@stellar/stellar-sdk";

const LEDGER_VENDOR_ID = 0x2c97;
const HID_PACKET_SIZE = 64;
const HID_CHANNEL_HI = 0x01;
const HID_CHANNEL_LO = 0x01;
const HID_TAG_APDU = 0x05;

const CLA_STELLAR = 0xe0;
const INS_GET_PUBLIC_KEY = 0x02;
const INS_SIGN_TX = 0x04;
const INS_GET_APP_CONFIGURATION = 0x06;
const INS_SIGN_TX_HASH = 0x08;

const P1_FIRST_APDU = 0x00;
const P1_MORE_APDU = 0x80;
const P2_LAST_APDU = 0x00;
const P2_MORE_APDU = 0x80;

const APDU_CHUNK_MAX = 255;

export const DEFAULT_STELLAR_BIP32_PATH = "44'/148'/0'";

export interface LedgerAppConfig {
  version: string;
  major: number;
  minor: number;
  patch: number;
  hashSigningEnabled: boolean;
}

export interface LedgerConnectionInfo {
  address: string;
  bip32Path: string;
  productName: string;
  appConfig: LedgerAppConfig;
}

interface MinimalHidDevice {
  opened: boolean;
  productName: string;
  vendorId: number;
  open(): Promise<void>;
  close(): Promise<void>;
  sendReport(reportId: number, data: BufferSource): Promise<void>;
  addEventListener(type: "inputreport", listener: (ev: { data: DataView }) => void): void;
  removeEventListener(type: "inputreport", listener: (ev: { data: DataView }) => void): void;
}

interface MinimalHidNavigator {
  hid?: {
    requestDevice(options: { filters: Array<{ vendorId: number }> }): Promise<MinimalHidDevice[]>;
    getDevices(): Promise<MinimalHidDevice[]>;
    addEventListener?(
      type: "connect" | "disconnect",
      listener: (ev: { device?: MinimalHidDevice }) => void,
    ): void;
    removeEventListener?(
      type: "connect" | "disconnect",
      listener: (ev: { device?: MinimalHidDevice }) => void,
    ): void;
  };
}

export type LedgerHardwareStatus = "unsupported" | "disconnected" | "app_closed" | "ready";

export interface LedgerProbeResult {
  status: LedgerHardwareStatus;
  productName?: string;
  signer?: LedgerWebHidSigner;
  detail?: string;
}

export function isWebHidSupported(): boolean {
  if (typeof navigator === "undefined") return false;
  return Boolean((navigator as unknown as MinimalHidNavigator).hid);
}

/**
 * Subscribe to browser WebHID USB connect/disconnect events for Ledger devices.
 * Returns an unsubscribe function.
 */
export function subscribeLedgerHidEvents(onChange: () => void): () => void {
  if (typeof navigator === "undefined") return () => {};
  const hid = (navigator as unknown as MinimalHidNavigator).hid;
  if (!hid?.addEventListener || !hid.removeEventListener) return () => {};

  const handler = (ev: { device?: MinimalHidDevice }) => {
    if (!ev.device || ev.device.vendorId === LEDGER_VENDOR_ID) {
      onChange();
    }
  };
  hid.addEventListener("connect", handler);
  hid.addEventListener("disconnect", handler);
  return () => {
    hid.removeEventListener?.("connect", handler);
    hid.removeEventListener?.("disconnect", handler);
  };
}

/**
 * Encode a BIP-32 path like "44'/148'/0'" into Ledger Stellar APDU format:
 * [numComponents, ...bigEndianUint32(component)]
 */
export function encodeBip32Path(path: string): Uint8Array {
  const parts = path.replace(/^m\//, "").split("/").filter(Boolean);
  if (parts.length === 0 || parts.length > 10) {
    throw new Error(`Invalid BIP-32 path: "${path}"`);
  }
  const buf = new Uint8Array(1 + parts.length * 4);
  buf[0] = parts.length;
  const view = new DataView(buf.buffer);
  parts.forEach((part, idx) => {
    const hardened = part.endsWith("'") || part.endsWith("h");
    const num = Number.parseInt(hardened ? part.slice(0, -1) : part, 10);
    if (!Number.isInteger(num) || num < 0) {
      throw new Error(`Invalid BIP-32 path segment: "${part}"`);
    }
    const val = hardened ? (num | 0x80000000) >>> 0 : num >>> 0;
    view.setUint32(1 + idx * 4, val, false);
  });
  return buf;
}

/**
 * Wrap a raw ISO-7816-4 APDU into 64-byte Ledger HID transport packets.
 */
export function frameApduToHidPackets(apdu: Uint8Array): Uint8Array[] {
  const packets: Uint8Array[] = [];
  let offset = 0;
  let seq = 0;

  while (offset < apdu.length || seq === 0) {
    const packet = new Uint8Array(HID_PACKET_SIZE);
    packet[0] = HID_CHANNEL_HI;
    packet[1] = HID_CHANNEL_LO;
    packet[2] = HID_TAG_APDU;
    packet[3] = (seq >> 8) & 0xff;
    packet[4] = seq & 0xff;

    let writePos = 5;
    if (seq === 0) {
      packet[5] = (apdu.length >> 8) & 0xff;
      packet[6] = apdu.length & 0xff;
      writePos = 7;
    }

    const chunkLen = Math.min(HID_PACKET_SIZE - writePos, apdu.length - offset);
    if (chunkLen > 0) {
      packet.set(apdu.subarray(offset, offset + chunkLen), writePos);
      offset += chunkLen;
    }

    packets.push(packet);
    seq++;
  }

  return packets;
}

/**
 * Split a Stellar transaction signatureBase into APDU chunks for INS_SIGN_TX (0x04).
 */
export function buildSignTxApduChunks(bip32Path: string, signatureBase: Uint8Array): Uint8Array[] {
  const pathBytes = encodeBip32Path(bip32Path);
  const fullData = new Uint8Array(pathBytes.length + signatureBase.length);
  fullData.set(pathBytes, 0);
  fullData.set(signatureBase, pathBytes.length);

  const chunks: Uint8Array[] = [];
  let offset = 0;
  while (offset < fullData.length) {
    const remaining = fullData.length - offset;
    const len = Math.min(APDU_CHUNK_MAX, remaining);
    const isFirst = offset === 0;
    const isLast = offset + len >= fullData.length;

    const apdu = new Uint8Array(5 + len);
    apdu[0] = CLA_STELLAR;
    apdu[1] = INS_SIGN_TX;
    apdu[2] = isFirst ? P1_FIRST_APDU : P1_MORE_APDU;
    apdu[3] = isLast ? P2_LAST_APDU : P2_MORE_APDU;
    apdu[4] = len;
    apdu.set(fullData.subarray(offset, offset + len), 5);
    chunks.push(apdu);
    offset += len;
  }

  return chunks;
}

function mapLedgerStatusWord(sw: number): Error {
  const hex = `0x${sw.toString(16).padStart(4, "0")}`;
  if (sw === 0x6985) {
    return new Error("Transaction rejected on Ledger device.");
  }
  if (sw === 0x6c66) {
    return new Error("Enable Hash/Blind signing in the Stellar app settings on your Ledger.");
  }
  if (sw === 0x6e00 || sw === 0x6d00 || sw === 0x6511) {
    return new Error("Please unlock your Ledger and open the Stellar app first.");
  }
  if (sw === 0x6b0c || sw === 0x5515) {
    return new Error("Ledger device is locked. Enter your PIN and open the Stellar app.");
  }
  return new Error(`Ledger Stellar app error (${hex}). Make sure the Stellar app is open.`);
}

/**
 * Browser WebHID signer for Ledger Nano S (v5.5 clear-signing) and Nano X / S Plus / Flex (v6.6+).
 * Speaks directly to Ledger's Stellar App via HID channel framing + ISO-7816-4 APDUs.
 */
export class LedgerWebHidSigner {
  readonly kind = "ledger" as const;
  private readonly device: MinimalHidDevice;
  readonly address: string;
  readonly bip32Path: string;
  readonly productName: string;
  readonly appConfig: LedgerAppConfig;

  private constructor(device: MinimalHidDevice, info: LedgerConnectionInfo) {
    this.device = device;
    this.address = info.address;
    this.bip32Path = info.bip32Path;
    this.productName = info.productName;
    this.appConfig = info.appConfig;
  }

  static async connect(
    bip32Path: string = DEFAULT_STELLAR_BIP32_PATH,
  ): Promise<LedgerWebHidSigner> {
    const hid = (navigator as unknown as MinimalHidNavigator).hid;
    if (!hid) {
      throw new Error(
        "WebHID is not supported in this browser. Please use Chrome, Brave, or Edge.",
      );
    }
    const devices = await hid.requestDevice({
      filters: [{ vendorId: LEDGER_VENDOR_ID }],
    });
    const device = devices[0];
    if (!device) {
      throw new Error("No Ledger device selected.");
    }
    if (!device.opened) {
      await device.open();
    }

    const appConfig = await LedgerWebHidSigner.readAppConfig(device);
    const address = await LedgerWebHidSigner.readPublicKey(device, bip32Path, false);

    return new LedgerWebHidSigner(device, {
      address,
      bip32Path,
      productName: device.productName || "Ledger",
      appConfig,
    });
  }

  /**
   * Silently probe any previously-paired Ledger USB device without triggering
   * a browser permission popup. Detects whether the device is unplugged,
   * locked / on the dashboard, or ready with the Stellar app open.
   */
  static async probePaired(
    bip32Path: string = DEFAULT_STELLAR_BIP32_PATH,
  ): Promise<LedgerProbeResult> {
    if (typeof navigator === "undefined") {
      return { status: "unsupported" };
    }
    const hid = (navigator as unknown as MinimalHidNavigator).hid;
    if (!hid) {
      return { status: "unsupported" };
    }
    let devices: MinimalHidDevice[];
    try {
      devices = (await hid.getDevices()).filter((d) => d.vendorId === LEDGER_VENDOR_ID);
    } catch {
      return { status: "disconnected" };
    }
    const device = devices[0];
    if (!device) {
      return { status: "disconnected" };
    }

    const productName = device.productName || "Ledger";
    try {
      if (!device.opened) {
        await device.open();
      }
      const appConfig = await LedgerWebHidSigner.readAppConfig(device, 2_500);
      const address = await LedgerWebHidSigner.readPublicKey(device, bip32Path, false, 2_500);
      const signer = new LedgerWebHidSigner(device, {
        address,
        bip32Path,
        productName,
        appConfig,
      });
      return { status: "ready", productName, signer };
    } catch (err) {
      return {
        status: "app_closed",
        productName,
        detail: err instanceof Error ? err.message : "Open the Stellar app on your Ledger.",
      };
    }
  }

  private static async exchange(
    device: MinimalHidDevice,
    apdu: Uint8Array,
    timeoutMs: number = 120_000,
  ): Promise<Uint8Array> {
    const packets = frameApduToHidPackets(apdu);

    return new Promise<Uint8Array>((resolve, reject) => {
      let expectedLength = -1;
      let expectedSeq = 0;
      const chunks: Uint8Array[] = [];
      let receivedBytes = 0;

      const timeout = setTimeout(() => {
        device.removeEventListener("inputreport", onReport);
        reject(new Error("Timed out waiting for Ledger device response."));
      }, timeoutMs);

      const onReport = (ev: { data: DataView }) => {
        const bytes = new Uint8Array(ev.data.buffer, ev.data.byteOffset, ev.data.byteLength);
        if (
          bytes.length < 7 ||
          bytes[0] !== HID_CHANNEL_HI ||
          bytes[1] !== HID_CHANNEL_LO ||
          bytes[2] !== HID_TAG_APDU
        ) {
          return;
        }

        const seq = ((bytes[3] ?? 0) << 8) | (bytes[4] ?? 0);
        if (seq !== expectedSeq) return;
        expectedSeq++;

        let payloadStart = 5;
        if (seq === 0) {
          expectedLength = ((bytes[5] ?? 0) << 8) | (bytes[6] ?? 0);
          payloadStart = 7;
        }

        const slice = bytes.subarray(payloadStart);
        chunks.push(slice);
        receivedBytes += slice.length;

        if (expectedLength >= 0 && receivedBytes >= expectedLength) {
          clearTimeout(timeout);
          device.removeEventListener("inputreport", onReport);

          const full = new Uint8Array(expectedLength);
          let pos = 0;
          for (const c of chunks) {
            const take = Math.min(c.length, expectedLength - pos);
            full.set(c.subarray(0, take), pos);
            pos += take;
          }

          if (full.length < 2) {
            reject(new Error("Truncated APDU response from Ledger."));
            return;
          }
          const sw = ((full[full.length - 2] ?? 0) << 8) | (full[full.length - 1] ?? 0);
          if (sw !== 0x9000) {
            reject(mapLedgerStatusWord(sw));
            return;
          }
          resolve(full.subarray(0, full.length - 2));
        }
      };

      device.addEventListener("inputreport", onReport);
      (async () => {
        for (const pkt of packets) {
          await device.sendReport(0, pkt as BufferSource);
        }
      })().catch((err) => {
        clearTimeout(timeout);
        device.removeEventListener("inputreport", onReport);
        reject(err instanceof Error ? err : new Error("Failed to send HID report to Ledger"));
      });
    });
  }

  private static async readAppConfig(
    device: MinimalHidDevice,
    timeoutMs: number = 120_000,
  ): Promise<LedgerAppConfig> {
    const apdu = new Uint8Array([CLA_STELLAR, INS_GET_APP_CONFIGURATION, 0x00, 0x00, 0x00]);
    const res = await LedgerWebHidSigner.exchange(device, apdu, timeoutMs);
    if (res.length < 4) {
      throw new Error("Unexpected response from Ledger Stellar app configuration.");
    }
    const hashSigningEnabled = res[0] === 0x01;
    const major = res[1] ?? 0;
    const minor = res[2] ?? 0;
    const patch = res[3] ?? 0;
    return {
      version: `${major}.${minor}.${patch}`,
      major,
      minor,
      patch,
      hashSigningEnabled,
    };
  }

  private static async readPublicKey(
    device: MinimalHidDevice,
    bip32Path: string,
    confirmOnDevice: boolean,
    timeoutMs: number = 120_000,
  ): Promise<string> {
    const pathBytes = encodeBip32Path(bip32Path);
    const apdu = new Uint8Array(5 + pathBytes.length);
    apdu[0] = CLA_STELLAR;
    apdu[1] = INS_GET_PUBLIC_KEY;
    apdu[2] = confirmOnDevice ? 0x01 : 0x00;
    apdu[3] = 0x00;
    apdu[4] = pathBytes.length;
    apdu.set(pathBytes, 5);

    const res = await LedgerWebHidSigner.exchange(device, apdu, timeoutMs);
    if (res.length < 32) {
      throw new Error("Invalid public key response from Ledger.");
    }
    return StrKey.encodeEd25519PublicKey(res.subarray(0, 32));
  }

  async getAddress(): Promise<string> {
    return this.address;
  }

  /**
   * Clear-sign a classic Stellar Transaction XDR directly on the Ledger Nano S / X screen.
   * Works natively on Stellar app v5.5+ without needing Blind/Hash signing!
   */
  async signTransactionXdr(txXdr: string, networkPassphrase: string): Promise<string> {
    const parsed = TransactionBuilder.fromXDR(txXdr, networkPassphrase);
    if (!(parsed instanceof Transaction)) {
      throw new Error("Expected a standard Stellar Transaction XDR for Ledger signing.");
    }

    const sigBase = parsed.signatureBase();
    const chunks = buildSignTxApduChunks(this.bip32Path, new Uint8Array(sigBase));

    let signature: Uint8Array = new Uint8Array();
    for (const apdu of chunks) {
      signature = await LedgerWebHidSigner.exchange(this.device, apdu);
    }

    if (signature.length !== 64) {
      throw new Error(`Expected 64-byte Ed25519 signature from Ledger, got ${signature.length}.`);
    }

    const hint = Keypair.fromPublicKey(this.address).signatureHint();
    parsed.signatures.push(
      new xdr.DecoratedSignature({
        hint,
        signature: new Uint8Array(signature),
      }),
    );

    return parsed.toXDR();
  }

  /**
   * Sign a 32-byte raw hash (for Soroban transactions / auth entries on Ledger Stellar app v6.6+
   * with Hash/Blind signing enabled).
   */
  async signHash(hash32: Uint8Array): Promise<Uint8Array> {
    if (hash32.length !== 32) {
      throw new Error(`Expected 32-byte hash, got ${hash32.length}`);
    }
    const pathBytes = encodeBip32Path(this.bip32Path);
    const dataLen = pathBytes.length + 32;
    const apdu = new Uint8Array(5 + dataLen);
    apdu[0] = CLA_STELLAR;
    apdu[1] = INS_SIGN_TX_HASH;
    apdu[2] = 0x00;
    apdu[3] = 0x00;
    apdu[4] = dataLen;
    apdu.set(pathBytes, 5);
    apdu.set(hash32, 5 + pathBytes.length);

    const sig = await LedgerWebHidSigner.exchange(this.device, apdu);
    if (sig.length !== 64) {
      throw new Error(`Expected 64-byte signature from Ledger signHash, got ${sig.length}`);
    }
    return sig;
  }

  async close(): Promise<void> {
    if (this.device.opened) {
      await this.device.close();
    }
  }
}
