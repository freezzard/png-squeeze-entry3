// png-squeeze entry 3: pre-deflate lossless PNG squeezer (pass 5).
// Fresh code written for this quest from the Neon pre-deflate recipe:
// exact colour-type downgrade, palette reordering (first-seen, luminance,
// frequency, co-occurrence), per-row filter choice. Pass 5 fixes one
// bug pass 4 carried: the chunk writer wrote the chunk type twice
// (once inside the 8-byte head, once again before the payload), so the
// kit decoder rejected every answer on its IHDR CRC. The head already
// holds length plus type, so only the payload follows it now. Every
// ranking step uses REAL zlib sizes. Single-process, no clock cutoffs.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { inflateSync, deflateSync, constants as zlibConstants } from "node:zlib";
import { join } from "node:path";

const kImageWidth = 1280;
const kImageHeight = 720;
const kPixelCount = kImageWidth * kImageHeight;

const kCrcTable = new Uint32Array(256);
for (let kCrcIndex = 0; kCrcIndex < 256; kCrcIndex += 1) {
  let kCrcValue = kCrcIndex;
  for (let kCrcBit = 0; kCrcBit < 8; kCrcBit += 1) {
    const kCrcOdd = (kCrcValue & 1) !== 0;
    kCrcValue = kCrcOdd ? (0xedb88320 ^ (kCrcValue >>> 1)) : (kCrcValue >>> 1);
  }
  kCrcTable[kCrcIndex] = kCrcValue >>> 0;
}

function qzCrc32(qzBytes: Buffer): number {
  let qzCrc = 0xffffffff;
  for (let qzPos = 0; qzPos < qzBytes.length; qzPos += 1) {
    qzCrc = kCrcTable[(qzCrc ^ qzBytes[qzPos]) & 0xff] ^ (qzCrc >>> 8);
  }
  return (qzCrc ^ 0xffffffff) >>> 0;
}

function qzChunk(qzType: string, qzPayload: Buffer): Buffer {
  const qzHead = Buffer.alloc(8);
  qzHead.writeUInt32BE(qzPayload.length, 0);
  qzHead.write(qzType, 4, "ascii");
  const qzTail = Buffer.alloc(4);
  qzTail.writeUInt32BE(qzCrc32(Buffer.concat([Buffer.from(qzType, "ascii"), qzPayload])), 0);
  return Buffer.concat([qzHead, qzPayload, qzTail]);
}

function qzPaeth(qzLeft: number, qzUp: number, qzUpLeft: number): number {
  const qzGuess = qzLeft + qzUp - qzUpLeft;
  const qzDistLeft = Math.abs(qzGuess - qzLeft);
  const qzDistUp = Math.abs(qzGuess - qzUp);
  const qzDistUpLeft = Math.abs(qzGuess - qzUpLeft);
  const qzPickLeft = qzDistLeft <= qzDistUp && qzDistLeft <= qzDistUpLeft;
  if (qzPickLeft) return qzLeft;
  const qzPickUp = qzDistUp <= qzDistUpLeft;
  if (qzPickUp) return qzUp;
  return qzUpLeft;
}

function qzFilterRow(qzRaw: Buffer, qzPrev: Buffer | null, qzFilter: number, qzBpp: number): Buffer {
  const qzOut = Buffer.alloc(qzRaw.length);
  for (let qzPos = 0; qzPos < qzRaw.length; qzPos += 1) {
    const qzLeft = qzPos >= qzBpp ? qzRaw[qzPos - qzBpp] : 0;
    const qzUp = qzPrev !== null ? qzPrev[qzPos] : 0;
    const qzUpLeft = qzPrev !== null && qzPos >= qzBpp ? qzPrev[qzPos - qzBpp] : 0;
    let qzPredictor = 0;
    if (qzFilter === 1) qzPredictor = qzLeft;
    if (qzFilter === 2) qzPredictor = qzUp;
    if (qzFilter === 3) qzPredictor = (qzLeft + qzUp) >> 1;
    if (qzFilter === 4) qzPredictor = qzPaeth(qzLeft, qzUp, qzUpLeft);
    qzOut[qzPos] = (qzRaw[qzPos] - qzPredictor) & 0xff;
  }
  return qzOut;
}

function qzUnfilterRow(qzFiltered: Buffer, qzPrev: Buffer | null, qzFilter: number, qzBpp: number): Buffer {
  const qzOut = Buffer.alloc(qzFiltered.length);
  for (let qzPos = 0; qzPos < qzFiltered.length; qzPos += 1) {
    const qzLeft = qzPos >= qzBpp ? qzOut[qzPos - qzBpp] : 0;
    const qzUp = qzPrev !== null ? qzPrev[qzPos] : 0;
    const qzUpLeft = qzPrev !== null && qzPos >= qzBpp ? qzPrev[qzPos - qzBpp] : 0;
    let qzPredictor = 0;
    if (qzFilter === 1) qzPredictor = qzLeft;
    if (qzFilter === 2) qzPredictor = qzUp;
    if (qzFilter === 3) qzPredictor = (qzLeft + qzUp) >> 1;
    if (qzFilter === 4) qzPredictor = qzPaeth(qzLeft, qzUp, qzUpLeft);
    qzOut[qzPos] = (qzFiltered[qzPos] + qzPredictor) & 0xff;
  }
  return qzOut;
}

function qzDecodePng(qzFile: Buffer): Buffer {
  let qzOffset = 8;
  let qzWidth = 0;
  let qzHeight = 0;
  let qzColour = 6;
  let qzBitDepth = 8;
  const qzIdatParts: Buffer[] = [];
  while (qzOffset + 8 <= qzFile.length) {
    const qzLength = qzFile.readUInt32BE(qzOffset);
    const qzType = qzFile.toString("ascii", qzOffset + 4, qzOffset + 8);
    const qzPayload = qzFile.subarray(qzOffset + 8, qzOffset + 8 + qzLength);
    if (qzType === "IHDR") {
      qzWidth = qzPayload.readUInt32BE(0);
      qzHeight = qzPayload.readUInt32BE(4);
      qzBitDepth = qzPayload[8];
      qzColour = qzPayload[9];
    }
    if (qzType === "IDAT") qzIdatParts.push(Buffer.from(qzPayload));
    qzOffset += 12 + qzLength;
    if (qzType === "IEND") break;
  }
  const qzRaw = inflateSync(Buffer.concat(qzIdatParts));
  const qzBpp = qzColour === 6 ? 4 : qzColour === 2 ? 3 : qzColour === 4 ? 2 : 1;
  const qzStride = qzWidth * qzBpp;
  const qzPixels = Buffer.alloc(kPixelCount * 4);
  let qzPrev: Buffer | null = null;
  let qzCursor = 0;
  for (let qzRow = 0; qzRow < qzHeight; qzRow += 1) {
    const qzFilter = qzRaw[qzCursor];
    const qzFiltered = qzRaw.subarray(qzCursor + 1, qzCursor + 1 + qzStride);
    const qzDecoded = qzUnfilterRow(Buffer.from(qzFiltered), qzPrev, qzFilter, qzBpp);
    qzPrev = qzDecoded;
    qzCursor += 1 + qzStride;
    for (let qzX = 0; qzX < qzWidth; qzX += 1) {
      const qzSrc = qzX * qzBpp;
      const qzDst = (qzRow * qzWidth + qzX) * 4;
      if (qzColour === 6) {
        qzPixels[qzDst] = qzDecoded[qzSrc];
        qzPixels[qzDst + 1] = qzDecoded[qzSrc + 1];
        qzPixels[qzDst + 2] = qzDecoded[qzSrc + 2];
        qzPixels[qzDst + 3] = qzDecoded[qzSrc + 3];
      }
      if (qzColour === 2) {
        qzPixels[qzDst] = qzDecoded[qzSrc];
        qzPixels[qzDst + 1] = qzDecoded[qzSrc + 1];
        qzPixels[qzDst + 2] = qzDecoded[qzSrc + 2];
        qzPixels[qzDst + 3] = 255;
      }
      if (qzColour === 0) {
        qzPixels[qzDst] = qzDecoded[qzSrc];
        qzPixels[qzDst + 1] = qzDecoded[qzSrc];
        qzPixels[qzDst + 2] = qzDecoded[qzSrc];
        qzPixels[qzDst + 3] = 255;
      }
      if (qzColour === 4) {
        qzPixels[qzDst] = qzDecoded[qzSrc];
        qzPixels[qzDst + 1] = qzDecoded[qzSrc];
        qzPixels[qzDst + 2] = qzDecoded[qzSrc];
        qzPixels[qzDst + 3] = qzDecoded[qzSrc + 1];
      }
    }
  }
  return qzPixels;
}

function qzEntropyBits(qzBytes: Buffer): number {
  const qzCounts = new Uint32Array(256);
  for (let qzPos = 0; qzPos < qzBytes.length; qzPos += 1) qzCounts[qzBytes[qzPos]] += 1;
  let qzBits = 0;
  for (let qzVal = 0; qzVal < 256; qzVal += 1) {
    const qzCount = qzCounts[qzVal];
    if (qzCount > 0) qzBits += qzCount * Math.log2(qzBytes.length / qzCount);
  }
  return qzBits;
}

type QzRepresentation = {
  colourType: number;
  bpp: number;
  data: Buffer;
  palette: Buffer | null;
  trns: Buffer | null;
  label: string;
};

function qzLuminance(qzR: number, qzG: number, qzB: number): number {
  return (qzR * 299 + qzG * 587 + qzB * 114) / 1000;
}

function qzBuildRepresentations(qzPixels: Buffer): QzRepresentation[] {
  const qzReps: QzRepresentation[] = [];
  let qzAllOpaque = true;
  let qzAllGrey = true;
  for (let qzPos = 0; qzPos < kPixelCount; qzPos += 1) {
    const qzR = qzPixels[qzPos * 4];
    const qzG = qzPixels[qzPos * 4 + 1];
    const qzB = qzPixels[qzPos * 4 + 2];
    const qzA = qzPixels[qzPos * 4 + 3];
    if (qzA !== 255) qzAllOpaque = false;
    if (qzR !== qzG || qzG !== qzB) qzAllGrey = false;
  }
  qzReps.push({ colourType: 6, bpp: 4, data: Buffer.from(qzPixels), palette: null, trns: null, label: "rgba" });
  if (qzAllOpaque) {
    const qzRgb = Buffer.alloc(kPixelCount * 3);
    for (let qzPos = 0; qzPos < kPixelCount; qzPos += 1) {
      qzRgb[qzPos * 3] = qzPixels[qzPos * 4];
      qzRgb[qzPos * 3 + 1] = qzPixels[qzPos * 4 + 1];
      qzRgb[qzPos * 3 + 2] = qzPixels[qzPos * 4 + 2];
    }
    qzReps.push({ colourType: 2, bpp: 3, data: qzRgb, palette: null, trns: null, label: "rgb" });
  }
  if (qzAllGrey) {
    const qzHasAlpha = !qzAllOpaque;
    const qzGrey = Buffer.alloc(kPixelCount * (qzHasAlpha ? 2 : 1));
    for (let qzPos = 0; qzPos < kPixelCount; qzPos += 1) {
      qzGrey[qzPos * (qzHasAlpha ? 2 : 1)] = qzPixels[qzPos * 4];
      if (qzHasAlpha) qzGrey[qzPos * 2 + 1] = qzPixels[qzPos * 4 + 3];
    }
    qzReps.push({ colourType: qzHasAlpha ? 4 : 0, bpp: qzHasAlpha ? 2 : 1, data: qzGrey, palette: null, trns: null, label: qzHasAlpha ? "greya" : "grey" });
  }
  const qzIndexOf = new Map<number, number>();
  const qzKeys: number[] = [];
  for (let qzPos = 0; qzPos < kPixelCount; qzPos += 1) {
    const qzKey = qzPixels.readUInt32BE(qzPos * 4);
    if (!qzIndexOf.has(qzKey)) {
      qzIndexOf.set(qzKey, qzKeys.length);
      qzKeys.push(qzKey);
    }
    if (qzKeys.length > 256) break;
  }
  if (qzKeys.length <= 256) {
    const qzFreq = new Uint32Array(qzKeys.length);
    for (let qzPos = 0; qzPos < kPixelCount; qzPos += 1) {
      qzFreq[qzIndexOf.get(qzPixels.readUInt32BE(qzPos * 4)) as number] += 1;
    }
    const qzPairCounts = new Uint32Array(qzKeys.length * qzKeys.length);
    for (let qzRow = 0; qzRow < kImageHeight; qzRow += 1) {
      for (let qzX = 1; qzX < kImageWidth; qzX += 1) {
        const qzLeftKey = qzIndexOf.get(qzPixels.readUInt32BE((qzRow * kImageWidth + qzX - 1) * 4)) as number;
        const qzHereKey = qzIndexOf.get(qzPixels.readUInt32BE((qzRow * kImageWidth + qzX) * 4)) as number;
        qzPairCounts[qzLeftKey * qzKeys.length + qzHereKey] += 1;
      }
    }
    const qzOrders: number[][] = [];
    const qzFirstSeen = qzKeys.map((_qzKey, qzIdx) => qzIdx);
    qzOrders.push(qzFirstSeen);
    const qzByLuminance = qzKeys.map((_qzKey, qzIdx) => qzIdx).sort((qzA, qzB) => {
      const qzLa = qzLuminance((qzKeys[qzA] >>> 24) & 0xff, (qzKeys[qzA] >>> 16) & 0xff, (qzKeys[qzA] >>> 8) & 0xff);
      const qzLb = qzLuminance((qzKeys[qzB] >>> 24) & 0xff, (qzKeys[qzB] >>> 16) & 0xff, (qzKeys[qzB] >>> 8) & 0xff);
      const qzDiff = qzLa - qzLb;
      if (qzDiff !== 0) return qzDiff;
      return qzA - qzB;
    });
    qzOrders.push(qzByLuminance);
    const qzByFrequency = qzKeys.map((_qzKey, qzIdx) => qzIdx).sort((qzA, qzB) => {
      const qzDiff = qzFreq[qzB] - qzFreq[qzA];
      if (qzDiff !== 0) return qzDiff;
      return qzA - qzB;
    });
    qzOrders.push(qzByFrequency);
    const qzCoocOrder: number[] = [];
    const qzPlaced = new Uint8Array(qzKeys.length);
    let qzSeedBest = 0;
    for (let qzIdx = 1; qzIdx < qzKeys.length; qzIdx += 1) {
      if (qzFreq[qzIdx] > qzFreq[qzSeedBest]) qzSeedBest = qzIdx;
    }
    qzCoocOrder.push(qzSeedBest);
    qzPlaced[qzSeedBest] = 1;
    while (qzCoocOrder.length < qzKeys.length) {
      const qzLast = qzCoocOrder[qzCoocOrder.length - 1];
      let qzNextBest = -1;
      let qzNextScore = -1;
      for (let qzIdx = 0; qzIdx < qzKeys.length; qzIdx += 1) {
        if (qzPlaced[qzIdx] === 1) continue;
        const qzScore = qzPairCounts[qzLast * qzKeys.length + qzIdx] + qzPairCounts[qzIdx * qzKeys.length + qzLast];
        if (qzScore > qzNextScore) {
          qzNextScore = qzScore;
          qzNextBest = qzIdx;
        }
      }
      if (qzNextBest < 0) break;
      qzCoocOrder.push(qzNextBest);
      qzPlaced[qzNextBest] = 1;
    }
    qzOrders.push(qzCoocOrder);
    for (let qzOrderIdx = 0; qzOrderIdx < qzOrders.length; qzOrderIdx += 1) {
      const qzOrder = qzOrders[qzOrderIdx];
      const qzRemap = new Uint8Array(qzKeys.length);
      for (let qzNewIdx = 0; qzNewIdx < qzOrder.length; qzNewIdx += 1) qzRemap[qzOrder[qzNewIdx]] = qzNewIdx;
      const qzIndexed = Buffer.alloc(kPixelCount);
      for (let qzPos = 0; qzPos < kPixelCount; qzPos += 1) {
        qzIndexed[qzPos] = qzRemap[qzIndexOf.get(qzPixels.readUInt32BE(qzPos * 4)) as number];
      }
      const qzPalette = Buffer.alloc(qzKeys.length * 3);
      const qzTrns = Buffer.alloc(qzKeys.length);
      let qzNeedsTrns = false;
      for (let qzNewIdx = 0; qzNewIdx < qzOrder.length; qzNewIdx += 1) {
        const qzKey = qzKeys[qzOrder[qzNewIdx]];
        qzPalette[qzNewIdx * 3] = (qzKey >>> 24) & 0xff;
        qzPalette[qzNewIdx * 3 + 1] = (qzKey >>> 16) & 0xff;
        qzPalette[qzNewIdx * 3 + 2] = (qzKey >>> 8) & 0xff;
        qzTrns[qzNewIdx] = qzKey & 0xff;
        if ((qzKey & 0xff) !== 255) qzNeedsTrns = true;
      }
      qzReps.push({ colourType: 3, bpp: 1, data: qzIndexed, palette: qzPalette, trns: qzNeedsTrns ? qzTrns : null, label: "palette" + qzOrderIdx });
    }
  }
  return qzReps;
}

function qzAssembleStream(qzRep: QzRepresentation, qzFilterPerRow: Uint8Array): Buffer {
  const qzStride = kImageWidth * qzRep.bpp;
  const qzStream = Buffer.alloc(kImageHeight * (1 + qzStride));
  let qzPrev: Buffer | null = null;
  for (let qzRow = 0; qzRow < kImageHeight; qzRow += 1) {
    const qzRawRow = qzRep.data.subarray(qzRow * qzStride, (qzRow + 1) * qzStride);
    const qzFiltered = qzFilterRow(Buffer.from(qzRawRow), qzPrev, qzFilterPerRow[qzRow], qzRep.bpp);
    qzStream[qzRow * (1 + qzStride)] = qzFilterPerRow[qzRow];
    qzFiltered.copy(qzStream, qzRow * (1 + qzStride) + 1);
    qzPrev = Buffer.from(qzRawRow);
  }
  return qzStream;
}

type QzFilteredSet = {
  rowsByFilter: Buffer[][];
  entropyByFilter: number[][];
};

function qzFilterAll(qzRep: QzRepresentation): QzFilteredSet {
  const qzStride = kImageWidth * qzRep.bpp;
  const qzRowsByFilter: Buffer[][] = [];
  const qzEntropyByFilter: number[][] = [];
  for (let qzFilter = 0; qzFilter < 5; qzFilter += 1) {
    const qzRows: Buffer[] = [];
    const qzEntropies: number[] = [];
    let qzPrev: Buffer | null = null;
    for (let qzRow = 0; qzRow < kImageHeight; qzRow += 1) {
      const qzRawRow = qzRep.data.subarray(qzRow * qzStride, (qzRow + 1) * qzStride);
      const qzFiltered = qzFilterRow(Buffer.from(qzRawRow), qzPrev, qzFilter, qzRep.bpp);
      qzRows.push(qzFiltered);
      qzEntropies.push(qzEntropyBits(qzFiltered));
      qzPrev = Buffer.from(qzRawRow);
    }
    qzRowsByFilter.push(qzRows);
    qzEntropyByFilter.push(qzEntropies);
  }
  return { rowsByFilter: qzRowsByFilter, entropyByFilter: qzEntropyByFilter };
}

function qzBestPerRow(qzCostsByFilter: number[][]): Uint8Array {
  const qzChoice = new Uint8Array(kImageHeight);
  for (let qzRow = 0; qzRow < kImageHeight; qzRow += 1) {
    let qzBest = 0;
    for (let qzFilter = 1; qzFilter < 5; qzFilter += 1) {
      if (qzCostsByFilter[qzFilter][qzRow] < qzCostsByFilter[qzBest][qzRow]) qzBest = qzFilter;
    }
    qzChoice[qzRow] = qzBest;
  }
  return qzChoice;
}

function qzStreamFromRows(qzRep: QzRepresentation, qzSet: QzFilteredSet, qzFilterPerRow: Uint8Array): Buffer {
  const qzStride = kImageWidth * qzRep.bpp;
  const qzStream = Buffer.alloc(kImageHeight * (1 + qzStride));
  for (let qzRow = 0; qzRow < kImageHeight; qzRow += 1) {
    const qzFilter = qzFilterPerRow[qzRow];
    qzStream[qzRow * (1 + qzStride)] = qzFilter;
    qzSet.rowsByFilter[qzFilter][qzRow].copy(qzStream, qzRow * (1 + qzStride) + 1);
  }
  return qzStream;
}

function qzSqueezeInstance(qzPixels: Buffer): Buffer {
  const qzReps = qzBuildRepresentations(qzPixels);
  type QzProbedRep = { rep: QzRepresentation; probeBytes: number };
  const qzProbed: QzProbedRep[] = [];
  for (const qzRep of qzReps) {
    const qzSubStream = qzAssembleStream(qzRep, new Uint8Array(kImageHeight).fill(1));
    const qzNoneStream = qzAssembleStream(qzRep, new Uint8Array(kImageHeight).fill(0));
    const qzSubBytes = deflateSync(qzSubStream, { level: 1, memLevel: 9 }).length;
    const qzNoneBytes = deflateSync(qzNoneStream, { level: 1, memLevel: 9 }).length;
    qzProbed.push({ rep: qzRep, probeBytes: qzSubBytes < qzNoneBytes ? qzSubBytes : qzNoneBytes });
  }
  qzProbed.sort((qzA, qzB) => qzA.probeBytes - qzB.probeBytes);
  const qzKept = qzProbed.slice(0, 3);
  type QzRankedStream = { rep: QzRepresentation; stream: Buffer; sixBytes: number; label: string };
  const qzRankedStreams: QzRankedStream[] = [];
  for (const qzKeptRep of qzKept) {
    const qzSet = qzFilterAll(qzKeptRep.rep);
    const qzStrategies: { filters: Uint8Array; label: string }[] = [];
    qzStrategies.push({ filters: qzBestPerRow(qzSet.entropyByFilter), label: qzKeptRep.rep.label + "-entropy" });
    for (let qzFilter = 0; qzFilter < 5; qzFilter += 1) {
      qzStrategies.push({ filters: new Uint8Array(kImageHeight).fill(qzFilter), label: qzKeptRep.rep.label + "-uniform" + qzFilter });
    }
    for (const qzStrategy of qzStrategies) {
      const qzStream = qzStreamFromRows(qzKeptRep.rep, qzSet, qzStrategy.filters);
      const qzSixBytes = deflateSync(qzStream, { level: 6, memLevel: 9 }).length;
      qzRankedStreams.push({ rep: qzKeptRep.rep, stream: qzStream, sixBytes: qzSixBytes, label: qzStrategy.label });
    }
  }
  qzRankedStreams.sort((qzA, qzB) => qzA.sixBytes - qzB.sixBytes);
  const qzFinalists = qzRankedStreams.slice(0, 2);
  let qzBestPng: Buffer | null = null;
  let qzBestBytes = Number.POSITIVE_INFINITY;
  let qzBestLabel = "";
  for (const qzFinalist of qzFinalists) {
    const qzDeflatePlain = deflateSync(qzFinalist.stream, { level: 9, memLevel: 9 });
    const qzDeflateFiltered = deflateSync(qzFinalist.stream, { level: 9, memLevel: 9, strategy: zlibConstants.Z_FILTERED });
    const qzDeflate = qzDeflatePlain.length <= qzDeflateFiltered.length ? qzDeflatePlain : qzDeflateFiltered;
    const qzPng = qzEncodePng(qzFinalist.rep, qzDeflate);
    if (qzPng.length < qzBestBytes) {
      qzBestBytes = qzPng.length;
      qzBestPng = qzPng;
      qzBestLabel = qzFinalist.label;
    }
  }
  console.error("squeezed " + qzBestLabel + " -> " + qzBestBytes + " bytes");
  return qzBestPng as Buffer;
}

function qzEncodePng(qzRep: QzRepresentation, qzDeflate: Buffer): Buffer {
  const qzIhdr = Buffer.alloc(13);
  qzIhdr.writeUInt32BE(kImageWidth, 0);
  qzIhdr.writeUInt32BE(kImageHeight, 4);
  qzIhdr[8] = 8;
  qzIhdr[9] = qzRep.colourType;
  qzIhdr[10] = 0;
  qzIhdr[11] = 0;
  qzIhdr[12] = 0;
  const qzSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const qzParts: Buffer[] = [qzSignature, qzChunk("IHDR", qzIhdr)];
  if (qzRep.palette !== null) qzParts.push(qzChunk("PLTE", qzRep.palette));
  if (qzRep.trns !== null) qzParts.push(qzChunk("tRNS", qzRep.trns));
  qzParts.push(qzChunk("IDAT", qzDeflate));
  qzParts.push(qzChunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(qzParts);
}

function qzPickRoot(qzArg: string | undefined, qzEnv: string | undefined, qzFallback: string): string {
  if (qzArg !== undefined) return qzArg;
  if (qzEnv !== undefined) return qzEnv;
  return qzFallback;
}

function qzRunAll(): void {
  const qzInputRoot = qzPickRoot(process.argv[2], process.env.MAKEFUN_INPUT_DIR, "/input");
  const qzOutputRoot = qzPickRoot(process.argv[3], process.env.MAKEFUN_OUTPUT_DIR, "/output");
  const qzIds = readdirSync(qzInputRoot).sort();
  for (const qzId of qzIds) {
    const qzPixels = qzDecodePng(readFileSync(join(qzInputRoot, qzId, "image.png")));
    const qzPng = qzSqueezeInstance(qzPixels);
    mkdirSync(join(qzOutputRoot, qzId), { recursive: true });
    writeFileSync(join(qzOutputRoot, qzId, "image.png"), qzPng);
  }
}

try { qzRunAll(); } catch (qzCaughtFailure) { console.error("squeezer failed: " + String(qzCaughtFailure)); process.exitCode = 1; }
