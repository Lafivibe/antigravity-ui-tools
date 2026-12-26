#!/usr/bin/env node
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const HOOK_MARKER = "/*GEMINI_BOOT_HOOK_V1*/";
export const HOOK_LINE =
  '/*GEMINI_BOOT_HOOK_V1*/try{require(require("path").join(require("os").homedir(),".gemini","antigravity-launcher","gemini-motion","native","runtime-hook.cjs"))}catch{}';

const FUSE_SENTINEL = Buffer.from("dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX", "ascii");
const DEFAULT_BLOCK_SIZE = 4 * 1024 * 1024;

export class AlreadyPatchedError extends Error {
  constructor(message = "ASAR entrypoint already contains Gemini boot hook.") {
    super(message);
    this.name = "AlreadyPatchedError";
  }
}

export function sha256Hex(bufferOrView) {
  return crypto.createHash("sha256").update(bufferOrView).digest("hex");
}

export function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(filePath, "r");
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

export function inspectElectronFuses(exePath) {
  const data = fs.readFileSync(exePath);
  const idx = data.indexOf(FUSE_SENTINEL);
  if (idx === -1) {
    return {
      found: false,
      version: null,
      count: 0,
      wire: "",
      runAsNode: null,
      enableEmbeddedAsarIntegrityValidation: false,
      onlyLoadAppFromAsar: null,
    };
  }
  const version = data[idx + FUSE_SENTINEL.length];
  const count = data[idx + FUSE_SENTINEL.length + 1];
  const wireStart = idx + FUSE_SENTINEL.length + 2;
  const wire = data.subarray(wireStart, wireStart + count).toString("ascii");
  return {
    found: true,
    version,
    count,
    wire,
    runAsNode: wire[0] === "1",
    enableEmbeddedAsarIntegrityValidation: wire[4] === "1",
    onlyLoadAppFromAsar: wire[5] === "1",
  };
}

function walkTree(node, prefix = "", out = []) {
  const files = node?.files;
  if (!files || typeof files !== "object") {
    return out;
  }
  for (const [name, entry] of Object.entries(files)) {
    const rel = prefix ? `${prefix}/${name}` : name;
    if (entry && typeof entry === "object" && entry.files) {
      walkTree(entry, rel, out);
    } else {
      out.push({ path: rel, entry });
    }
  }
  return out;
}

function lookupEntry(header, relPath) {
  const parts = relPath.split("/").filter(Boolean);
  let cur = header?.files;
  for (let i = 0; i < parts.length; i++) {
    if (!cur || typeof cur !== "object") {
      return null;
    }
    const node = cur[parts[i]];
    if (!node) {
      return null;
    }
    if (i === parts.length - 1) {
      return node;
    }
    cur = node.files;
  }
  return null;
}

export function parseAsar(filePath) {
  const data = fs.readFileSync(filePath);
  if (data.length < 16) {
    throw new Error(`Invalid ASAR file (too small): ${filePath}`);
  }
  const firstSize = data.readUInt32LE(0);
  const headerSize = data.readUInt32LE(4);
  const payloadSize = data.readUInt32LE(8);
  const jsonLength = data.readUInt32LE(12);
  const payloadBase = 8 + headerSize;
  if (
    firstSize !== 4 ||
    headerSize < 8 ||
    payloadSize < 4 + jsonLength ||
    16 + jsonLength > data.length ||
    payloadBase > data.length
  ) {
    throw new Error(`Corrupt ASAR pickle header in ${filePath}`);
  }
  const header = JSON.parse(data.subarray(16, 16 + jsonLength).toString("utf8"));
  const entries = walkTree(header);
  return {
    data,
    header,
    payloadBase,
    entries,
    sha256: sha256Hex(data),
  };
}

function readPackedBytes(parsed, entry, entryPath) {
  if (entry.unpacked) {
    return null;
  }
  if (typeof entry.link === "string") {
    return null;
  }
  const offset = Number(entry.offset);
  const size = Number(entry.size);
  if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(size) || size < 0) {
    throw new Error(`Invalid ASAR entry bounds for ${entryPath}`);
  }
  const start = parsed.payloadBase + offset;
  const end = start + size;
  if (end > parsed.data.length) {
    throw new Error(`ASAR entry out of file bounds: ${entryPath}`);
  }
  return parsed.data.subarray(start, end);
}

function computeIntegrity(buf, blockSize = DEFAULT_BLOCK_SIZE) {
  const hash = sha256Hex(buf);
  const blocks = [];
  if (buf.length === 0) {
    blocks.push(sha256Hex(Buffer.alloc(0)));
  } else {
    for (let offset = 0; offset < buf.length; offset += blockSize) {
      blocks.push(sha256Hex(buf.subarray(offset, Math.min(offset + blockSize, buf.length))));
    }
  }
  return {
    algorithm: "SHA256",
    hash,
    blockSize,
    blocks,
  };
}

function verifyEntryIntegrity(buf, entry, entryPath) {
  const integrity = entry.integrity;
  if (!integrity) {
    return sha256Hex(buf);
  }
  if (integrity.algorithm && integrity.algorithm !== "SHA256") {
    throw new Error(`Unsupported ASAR integrity algorithm ${integrity.algorithm} on ${entryPath}`);
  }
  const actualHash = sha256Hex(buf);
  if (integrity.hash && integrity.hash !== actualHash) {
    throw new Error(`ASAR entry SHA256 mismatch on ${entryPath}`);
  }
  if (Array.isArray(integrity.blocks)) {
    const blockSize = Number(integrity.blockSize) || DEFAULT_BLOCK_SIZE;
    const expected = computeIntegrity(buf, blockSize).blocks;
    if (
      expected.length !== integrity.blocks.length ||
      expected.some((blockHash, idx) => blockHash !== integrity.blocks[idx])
    ) {
      throw new Error(`ASAR block integrity mismatch on ${entryPath}`);
    }
  }
  return actualHash;
}

function resolveMainEntryPath(header) {
  const pkgEntry = lookupEntry(header, "package.json");
  if (!pkgEntry || pkgEntry.unpacked) {
    throw new Error("ASAR missing packed package.json");
  }
  return { pkgEntry };
}

function normalizeEntryCandidate(mainField, header) {
  let normalized = String(mainField || "dist/main.js")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "");
  if (lookupEntry(header, normalized)) {
    return normalized;
  }
  if (!normalized.endsWith(".js") && !normalized.endsWith(".cjs")) {
    for (const ext of [".js", ".cjs", "/index.js"]) {
      const candidate = normalized + ext;
      if (lookupEntry(header, candidate)) {
        return candidate;
      }
    }
  }
  throw new Error(`Unable to locate main entry "${normalized}" inside ASAR`);
}

export function inspectAsar(filePath) {
  const parsed = parseAsar(filePath);
  const { pkgEntry } = resolveMainEntryPath(parsed.header);
  const pkgRaw = readPackedBytes(parsed, pkgEntry, "package.json");
  const pkg = JSON.parse(pkgRaw.toString("utf8"));
  const mainEntry = normalizeEntryCandidate(pkg.main, parsed.header);
  const entryNode = lookupEntry(parsed.header, mainEntry);
  if (!entryNode || entryNode.unpacked || typeof entryNode.link === "string") {
    throw new Error(`Entrypoint ${mainEntry} is not a regular packed file.`);
  }
  const entryText = readPackedBytes(parsed, entryNode, mainEntry).toString("utf8");
  return {
    sha256: parsed.sha256,
    version: String(pkg.version || "unknown"),
    mainEntry,
    patched: entryText.includes(HOOK_MARKER),
    entryCount: parsed.entries.length,
  };
}

export function buildInventory(filePath) {
  const parsed = parseAsar(filePath);
  const inventory = new Map();
  for (const { path: entryPath, entry } of parsed.entries) {
    const unpacked = Boolean(entry.unpacked);
    const executable = Boolean(entry.executable);
    const link = typeof entry.link === "string" ? entry.link : null;
    let hash = null;
    if (!unpacked && link === null) {
      const raw = readPackedBytes(parsed, entry, entryPath);
      hash = verifyEntryIntegrity(raw, entry, entryPath);
    }
    inventory.set(entryPath, {
      unpacked,
      executable,
      link,
      size: Number(entry.size ?? 0),
      hash,
    });
  }
  return {
    sha256: parsed.sha256,
    inventory,
  };
}

export function verifyPatchedAsar(patchedPath, originalInventory, allowedModified = []) {
  const allowed = new Set(allowedModified);
  const next = buildInventory(patchedPath);
  const origKeys = new Set(originalInventory.keys());
  const nextKeys = new Set(next.inventory.keys());

  for (const k of origKeys) {
    if (!nextKeys.has(k)) {
      throw new Error(`Patched ASAR missing entry: ${k}`);
    }
  }
  for (const k of nextKeys) {
    if (!origKeys.has(k)) {
      throw new Error(`Patched ASAR has unexpected extra entry: ${k}`);
    }
  }

  const modified = [];
  for (const [entryPath, origMeta] of originalInventory.entries()) {
    const nextMeta = next.inventory.get(entryPath);
    if (
      origMeta.unpacked !== nextMeta.unpacked ||
      origMeta.executable !== nextMeta.executable ||
      origMeta.link !== nextMeta.link
    ) {
      throw new Error(`ASAR entry metadata changed on ${entryPath}`);
    }
    if (origMeta.hash !== nextMeta.hash) {
      if (!allowed.has(entryPath)) {
        throw new Error(`Unexpected content change on ${entryPath}`);
      }
      modified.push(entryPath);
    }
  }

  if (modified.length !== allowed.size || [...allowed].some((item) => !modified.includes(item))) {
    throw new Error(`Expected modified entries [${[...allowed].join(", ")}], got [${modified.join(", ")}]`);
  }

  return {
    sha256: next.sha256,
    entryCount: next.inventory.size,
    modified,
  };
}

function injectHookIntoSource(sourceText) {
  if (sourceText.includes(HOOK_MARKER)) {
    throw new AlreadyPatchedError();
  }
  const eol = sourceText.includes("\r\n") ? "\r\n" : "\n";
  const strictMatch = sourceText.match(/^((?:\uFEFF)?(?:#![^\r\n]*\r?\n)?(?:"use strict"|'use strict');?\r?\n)/);
  if (strictMatch) {
    const prefix = strictMatch[1];
    return prefix + HOOK_LINE + eol + sourceText.slice(prefix.length);
  }
  if (sourceText.startsWith("\uFEFF")) {
    return "\uFEFF" + HOOK_LINE + eol + sourceText.slice(1);
  }
  return HOOK_LINE + eol + sourceText;
}

function checkJsSyntax(codeText) {
  const tempFile = path.join(os.tmpdir(), `gemini-boot-check-${process.pid}-${Date.now()}.cjs`);
  fs.writeFileSync(tempFile, codeText, "utf8");
  try {
    execFileSync(process.execPath, ["--check", tempFile], {
      windowsHide: true,
      stdio: "pipe",
    });
  } finally {
    try {
      fs.unlinkSync(tempFile);
    } catch {}
  }
}

export function buildPatchedAsar(stockAsarPath, outputAsarPath) {
  const parsed = parseAsar(stockAsarPath);
  const { inventory: originalInventory } = buildInventory(stockAsarPath);
  const { pkgEntry } = resolveMainEntryPath(parsed.header);
  const pkg = JSON.parse(readPackedBytes(parsed, pkgEntry, "package.json").toString("utf8"));
  const version = String(pkg.version || "unknown");
  const mainEntry = normalizeEntryCandidate(pkg.main, parsed.header);

  const newHeader = structuredClone(parsed.header);
  const mainNode = lookupEntry(newHeader, mainEntry);
  if (!mainNode || mainNode.unpacked || typeof mainNode.link === "string") {
    throw new Error(`Cannot patch non-packed entrypoint ${mainEntry}`);
  }

  const origMainBuf = readPackedBytes(parsed, mainNode, mainEntry);
  const patchedMainText = injectHookIntoSource(origMainBuf.toString("utf8"));
  checkJsSyntax(patchedMainText);
  const patchedMainBuf = Buffer.from(patchedMainText, "utf8");

  const packedEntries = [];
  for (const { path: entryPath, entry } of walkTree(newHeader)) {
    if (entry.unpacked || typeof entry.link === "string") {
      continue;
    }
    packedEntries.push({
      path: entryPath,
      entry,
      origOffset: Number(entry.offset),
      origSize: Number(entry.size),
    });
  }
  packedEntries.sort((a, b) => a.origOffset - b.origOffset);

  const chunks = [];
  let cursor = 0;
  for (const item of packedEntries) {
    let payload;
    if (item.path === mainEntry) {
      payload = patchedMainBuf;
      item.entry.size = payload.length;
      if (item.entry.integrity) {
        const blockSize = Number(item.entry.integrity.blockSize) || DEFAULT_BLOCK_SIZE;
        item.entry.integrity = computeIntegrity(payload, blockSize);
      }
    } else {
      const start = parsed.payloadBase + item.origOffset;
      payload = parsed.data.subarray(start, start + item.origSize);
    }
    item.entry.offset = String(cursor);
    chunks.push(payload);
    cursor += payload.length;
  }

  const jsonBuf = Buffer.from(JSON.stringify(newHeader), "utf8");
  const pad = (4 - (jsonBuf.length % 4)) % 4;
  const headerBuf = Buffer.alloc(16 + jsonBuf.length + pad);
  headerBuf.writeUInt32LE(4, 0);
  headerBuf.writeUInt32LE(8 + jsonBuf.length + pad, 4);
  headerBuf.writeUInt32LE(4 + jsonBuf.length + pad, 8);
  headerBuf.writeUInt32LE(jsonBuf.length, 12);
  jsonBuf.copy(headerBuf, 16);

  const outDir = path.dirname(path.resolve(outputAsarPath));
  fs.mkdirSync(outDir, { recursive: true });
  const tempOut = path.join(outDir, `${path.basename(outputAsarPath)}.${process.pid}.tmp`);

  const fd = fs.openSync(tempOut, "w");
  try {
    fs.writeSync(fd, headerBuf);
    for (const chunk of chunks) {
      if (chunk.length > 0) {
        fs.writeSync(fd, chunk);
      }
    }
  } finally {
    fs.closeSync(fd);
  }

  try {
    const verification = verifyPatchedAsar(tempOut, originalInventory, [mainEntry]);
    fs.renameSync(tempOut, outputAsarPath);
    return {
      version,
      mainEntry,
      stockSha256: parsed.sha256,
      patchedSha256: verification.sha256,
      entryCount: verification.entryCount,
      modified: verification.modified,
    };
  } catch (err) {
    try {
      fs.unlinkSync(tempOut);
    } catch {}
    throw err;
  }
}

function runCli() {
  const [, , cmd, arg1, arg2] = process.argv;
  if (cmd === "inspect" && arg1) {
    console.log(JSON.stringify(inspectAsar(arg1), null, 2));
    return;
  }
  if (cmd === "check-exe" && arg1) {
    console.log(JSON.stringify(inspectElectronFuses(arg1), null, 2));
    return;
  }
  if (cmd === "patch" && arg1 && arg2) {
    console.log(JSON.stringify(buildPatchedAsar(arg1, arg2), null, 2));
    return;
  }
  console.error("Usage: asar-patcher.mjs <inspect|check-exe|patch> <path> [outPath]");
  process.exitCode = 1;
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")).toLowerCase();

if (isCli) {
  runCli();
}
