function asBytes(value) {
  return value instanceof Uint8Array ? value : new Uint8Array(value);
}

async function unpackSwf(bytes) {
  if (bytes[0] === 70) return { header: bytes.slice(0, 8), body: bytes.slice(8), compressed: false };
  if (bytes[0] !== 67) throw new Error('This SWF compression format is not supported.');
  if (!('DecompressionStream' in window)) throw new Error('This browser cannot decompress this SWF format.');
  const stream = new Blob([bytes.subarray(8)]).stream().pipeThrough(new DecompressionStream('deflate'));
  return { header: bytes.slice(0, 8), body: new Uint8Array(await new Response(stream).arrayBuffer()), compressed: true };
}

const TAG_GROUPS = {
  graphics: new Set([2, 4, 5, 6, 9, 20, 21, 22, 26, 28, 32, 35, 36, 39, 46, 70, 84, 90]),
  video: new Set([61]),
  audio: new Set([14, 15, 17, 18, 19, 45, 89]),
  login: new Set([7, 12, 34, 43, 59, 72, 76, 82]),
  text: new Set([11, 33, 37])
};

function tagGroup(code) {
  for (const [group, codes] of Object.entries(TAG_GROUPS)) if (codes.has(code)) return group;
  return 'other';
}

function imageSignatureLength(data, start, end) {
  const at = (i) => start + i < end ? data[start + i] : -1;
  // JPEG, PNG, GIF, WebP, BMP, TIFF, AVIF/HEIF, and SVG image signatures.
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 3;
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return 8;
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38) return 6;
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return 12;
  if (at(0) === 0x42 && at(1) === 0x4d) return 14;
  if ((at(0) === 0x49 && at(1) === 0x49 && at(2) === 0x2a && at(3) === 0) || (at(0) === 0x4d && at(1) === 0x4d && at(2) === 0 && at(3) === 0x2a)) return 8;
  if (at(4) === 0x66 && at(5) === 0x74 && at(6) === 0x79 && at(7) === 0x70 && (at(8) === 0x61 || at(8) === 0x68)) return 12;
  const head = String.fromCharCode(...Array.from({length: Math.min(96, end - start)}, (_, i) => data[start + i])).trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return Math.min(head.indexOf('<svg') + 4, end - start);
  return 0;
}

function bitmapPayloadRange(range, data) {
  const start = range.payloadStart;
  const end = range.end;
  // SWF bitmap definitions can contain JPEG or lossless data; source GIFs
  // are commonly converted to one of these formats when imported into Flash.
  if (range.code === 6 || range.code === 21) {
    return start + 2 < end ? { start: start + 2, end } : null;
  }
  if (range.code === 35 || range.code === 90) {
    const headerSize = range.code === 35 ? 6 : 8;
    if (start + headerSize > end) return null;
    const offset = (data[start + 2] | (data[start + 3] << 8) | (data[start + 4] << 16) | (data[start + 5] * 0x1000000)) >>> 0;
    const imageEnd = Math.min(end, start + 6 + offset);
    return imageEnd > start + headerSize ? { start: start + headerSize, end: imageEnd } : null;
  }
  if (range.code === 20 || range.code === 36) {
    if (start + 7 > end) return null;
    const format = data[start + 2];
    let dataStart = start + 7;
    if (format === 3) {
      if (dataStart >= end) return null;
      dataStart += (data[dataStart] + 1) * 4 + 1;
    }
    return dataStart < end ? { start: dataStart, end } : null;
  }
  // DefineBinaryData can hold an original image file of any common format.
  if (range.code === 87) {
    const binaryStart = start + 6;
    const signature = imageSignatureLength(data, binaryStart, end);
    const imageStart = binaryStart + signature;
    return signature && imageStart < end ? { start: imageStart, end } : null;
  }
  return null;
}

function readSafeRuns(body) {
  if (body.length < 7) throw new Error('This SWF is too small to corrupt safely.');
  const rectBits = 5 + 4 * (body[0] >> 3);
  let position = Math.ceil(rectBits / 8) + 4;
  const runs = [];
  while (position + 2 <= body.length) {
    const tag = body[position] | (body[position + 1] << 8);
    const code = tag >> 6;
    let length = tag & 63;
    position += 2;
    if (length === 63) {
      if (position + 4 > body.length) break;
      length = body[position] | (body[position + 1] << 8) | (body[position + 2] << 16) | (body[position + 3] * 0x1000000);
      position += 4;
    }
    const end = position + length;
    if (end > body.length || end < position) throw new Error('The SWF tag data is malformed.');
    // Keep SWF tag headers and leading identifiers/flags intact; alter tag payload only.
    const start = Math.min(end, position + Math.min(4, length));
    if (end > start) runs.push({ start, end, group: tagGroup(code), code, payloadStart: position });
    position = end;
    if (code === 0) break;
  }
  if (!runs.length) throw new Error('No safely corruptible game data was found in this SWF.');
  return runs;
}


function readBits(data, state, count) {
  let value = 0;
  for (let i = 0; i < count; i++) {
    const byte = data[state.bit >> 3];
    if (byte === undefined) throw new Error('Text record ended unexpectedly.');
    value = (value << 1) | ((byte >> (7 - (state.bit & 7))) & 1);
    state.bit++;
  }
  return value;
}
function writeBits(data, bit, count, value) {
  for (let i = count - 1; i >= 0; i--) {
    const at = bit++;
    const mask = 1 << (7 - (at & 7));
    data[at >> 3] = (data[at >> 3] & ~mask) | (((value >> i) & 1) ? mask : 0);
  }
}
function alignBits(state) { state.bit = (state.bit + 7) & ~7; }
function skipRect(data, state) {
  const n = readBits(data, state, 5);
  state.bit += n * 4;
  alignBits(state);
  if ((state.bit >> 3) > data.length) throw new Error('Invalid text bounds.');
}
function skipMatrix(data, state) {
  if (readBits(data, state, 1)) { const n = readBits(data, state, 5); state.bit += n * 2; }
  if (readBits(data, state, 1)) { const n = readBits(data, state, 5); state.bit += n * 2; }
  const n = readBits(data, state, 5); state.bit += n * 2;
  alignBits(state);
  if ((state.bit >> 3) > data.length) throw new Error('Invalid text matrix.');
}
function randomizeColor(data, at, channels) {
  if (at < 0 || at + channels > data.length) throw new Error('Invalid text color.');
  const color = [Math.random() * 256 | 0, Math.random() * 256 | 0, Math.random() * 256 | 0];
  data.set(color, at);
}
function randomizeTextTag(data, range, level) {
  const start = range.payloadStart;
  const end = range.end;
  const chance = Math.min(.95, .65 + level / 250);
  const random = max => Math.floor(Math.random() * max);
  const mutateText = (from, to) => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!?@#$%&*';
    for (let i = from; i < to; i++) {
      if (Math.random() < chance && data[i] !== 0 && data[i] >= 32) data[i] = alphabet.charCodeAt(random(alphabet.length));
    }
  };
  try {
    if (range.code === 37) {
      // DefineEditText: keep its field name and record structure, but remix its visible text/style.
      const state = { bit: (start + 2) * 8 };
      skipRect(data, state);
      let at = state.bit >> 3;
      if (at + 2 > end) return false;
      const flags = (data[at] << 8) | data[at + 1]; at += 2;
      const hasFont = !!(flags & 0x0100), hasFontClass = !!(flags & 0x0080);
      const hasColor = !!(flags & 0x0400);
      const hasMaxLength = !!(flags & 0x0200), hasLayout = !!(flags & 0x0020);
      if (hasFont) {
        at += 2;
        if (at + 2 > end) return false;
        if (Math.random() < chance) { const size = 20 + random(1800); data[at] = size & 255; data[at + 1] = size >> 8; }
        at += 2;
      }
      if (hasFontClass) { while (at < end && data[at++] !== 0) {} }
      if (hasColor) { randomizeColor(data, at, 4); at += 4; }
      if (hasMaxLength) at += 2;
      if (hasLayout) at += 9;
      if (at >= end) return false;
      while (at < end && data[at++] !== 0) {} // variable name
      const textStart = at;
      while (at < end && data[at] !== 0) at++;
      if (at > textStart) mutateText(textStart, at);
      return true;
    }
    // DefineText / DefineText2: parse text records to recolor, resize, and remix glyphs safely.
    const state = { bit: (start + 2) * 8 };
    skipRect(data, state); skipMatrix(data, state);
    let at = state.bit >> 3;
    if (at + 2 > end) return false;
    const glyphBits = data[at++], advanceBits = data[at++];
    const alpha = range.code === 33;
    let changed = false;
    while (at < end) {
      const flags = data[at++];
      if (flags === 0) break;
      const hasFont = !!(flags & 0x08), hasColor = !!(flags & 0x04);
      const hasYOffset = !!(flags & 0x02), hasXOffset = !!(flags & 0x01);
      if (hasFont) at += 2;
      if (hasColor) { randomizeColor(data, at, alpha ? 4 : 3); at += alpha ? 4 : 3; changed = true; }
      if (hasXOffset) at += 2;
      if (hasYOffset) at += 2;
      if (hasFont) {
        if (at + 2 > end) break;
        if (Math.random() < chance) { const size = 20 + random(1800); data[at] = size & 255; data[at + 1] = size >> 8; changed = true; }
        at += 2;
      }
      if (at >= end) break;
      const glyphCount = data[at++];
      const glyphStart = at * 8;
      const entryBits = glyphBits + advanceBits;
      if (!entryBits || glyphStart + glyphCount * entryBits > end * 8) break;
      for (let i = 0; i < glyphCount; i++) {
        const bit = glyphStart + i * entryBits;
        if (glyphBits && Math.random() < chance) { writeBits(data, bit, glyphBits, random(1 << Math.min(glyphBits, 16))); changed = true; }
      }
      state.bit = glyphStart + glyphCount * entryBits;
      alignBits(state); at = state.bit >> 3;
    }
    return changed;
  } catch { return false; }
}


function findMp3Frames(data, start, end) {
  const bitrateV1L1 = [0,32,64,96,128,160,192,224,256,288,320,352,384,416,448];
  const bitrateV1L2 = [0,32,48,56,64,80,96,112,128,160,192,224,256,320,384];
  const bitrateV1L3 = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320];
  const bitrateV2L1 = [0,32,48,56,64,80,96,112,128,144,160,176,192,224,256];
  const bitrateV2L23 = [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
  const frames = [];
  for (let p = start; p + 4 <= end; p++) {
    const h = (data[p] * 0x1000000 + (data[p + 1] << 16) + (data[p + 2] << 8) + data[p + 3]) >>> 0;
    if ((h >>> 21) !== 0x7ff) continue;
    const version = (h >>> 19) & 3, layer = (h >>> 17) & 3;
    const bitrateIndex = (h >>> 12) & 15, sampleIndex = (h >>> 10) & 3;
    if (version === 1 || layer === 0 || bitrateIndex === 0 || bitrateIndex === 15 || sampleIndex === 3) continue;
    const table = version === 3 ? (layer === 3 ? bitrateV1L1 : layer === 2 ? bitrateV1L2 : bitrateV1L3) : (layer === 3 ? bitrateV2L1 : bitrateV2L23);
    const bitrate = table[bitrateIndex] * 1000;
    const baseRate = [44100, 48000, 32000][sampleIndex];
    const rate = version === 3 ? baseRate : version === 2 ? baseRate / 2 : baseRate / 4;
    const padding = (h >>> 9) & 1;
    const size = layer === 3 ? Math.floor(12 * bitrate / rate + padding) * 4 : Math.floor((version === 3 || layer !== 1 ? 144 : 72) * bitrate / rate) + padding;
    if (size >= 4 && p + size <= end) {
      frames.push({ start: p, size, version, layer, sampleIndex, channelMode: (h >>> 6) & 3 });
      p += size - 1;
    }
  }
  return frames;
}

function corruptAudio(range, data, level, mode, donorRanges = []) {
  const start = range.payloadStart, end = range.end;
  const random = max => Math.floor(Math.random() * max);
  if (range.code === 15) {
    let at = start + 2;
    if (at >= end) return false;
    const flags = data[at++];
    if (!(flags & 0x04)) return false;
    if (flags & 0x01) at += 4;
    if (flags & 0x02) at += 4;
    if (at + 2 > end) return false;
    const loops = 1 + random(Math.max(2, Math.min(12, Math.ceil(level / 8))));
    data[at] = loops & 255; data[at + 1] = loops >> 8;
    return true;
  }
  const audioStart = start + (range.code === 14 ? 7 : range.code === 19 ? 4 : 0);
  if (audioStart >= end) return false;
  const frames = findMp3Frames(data, audioStart, end);

  // Swap short music phrases from another compatible embedded track. Keep each
  // destination MPEG header intact and copy only matching codec frame payloads.
  if (frames.length >= 3 && donorRanges.length && ['stutter', 'shuffle', 'echo'].includes(mode)) {
    const donorFrames = [];
    for (const donor of donorRanges) {
      if (donor === range || ![14, 19].includes(donor.code)) continue;
      const donorStart = donor.payloadStart + (donor.code === 14 ? 7 : 4);
      for (const frame of findMp3Frames(data, donorStart, donor.end)) donorFrames.push(frame);
    }
    const compatible = frames.map(target => ({
      target,
      sources: donorFrames.filter(source => source.size === target.size && source.version === target.version && source.layer === target.layer && source.sampleIndex === target.sampleIndex && source.channelMode === target.channelMode)
    })).filter(pair => pair.sources.length);
    if (compatible.length) {
      const count = Math.min(compatible.length, Math.max(1, Math.ceil(frames.length * level / 100 * .12)));
      const picks = compatible.sort(() => Math.random() - .5).slice(0, count);
      for (const { target, sources } of picks) {
        const source = sources[random(sources.length)];
        data.set(data.subarray(source.start + 4, source.start + source.size), target.start + 4);
      }
      return true;
    }
  }

  // For matching PCM/ADPCM definitions, splice bytes from another sound at the
  // same encoding settings. If there's no second track, retain the old glitch.
  if (range.code === 14 && start + 3 <= end && ['stutter', 'shuffle', 'echo'].includes(mode)) {
    const format = data[start + 2];
    const donors = donorRanges.filter(donor => donor !== range && donor.code === 14 && donor.payloadStart + 7 < donor.end && data[donor.payloadStart + 2] === format);
    if (donors.length) {
      const donor = donors[random(donors.length)];
      const donorStart = donor.payloadStart + 7, donorSize = donor.end - donorStart;
      const size = Math.min(end - audioStart, donorSize, Math.max(16, Math.floor((end - audioStart) * level / 100)));
      if (size > 0) {
        const targetAt = audioStart + random(Math.max(1, end - audioStart - size + 1));
        const sourceAt = donorStart + random(Math.max(1, donorSize - size + 1));
        data.set(data.slice(sourceAt, sourceAt + size), targetAt);
        return true;
      }
    }
  }

  if (frames.length >= 3) {
    if (mode === 'burst' || mode === 'spray' || mode === 'smear' || mode === 'drift') {
      const frame = frames[random(frames.length)];
      const payloadStart = frame.start + 4, payloadSize = frame.size - 4;
      const length = Math.max(1, Math.min(payloadSize, Math.ceil(payloadSize * (.12 + level / 100 * .45))));
      const at = payloadStart + random(Math.max(1, payloadSize - length + 1));
      if (mode === 'smear' && frames.length > 1) {
        const sourceFrame = frames[(frames.indexOf(frame) + 1 + random(frames.length - 1)) % frames.length];
        data.set(data.slice(sourceFrame.start + 4, sourceFrame.start + 4 + Math.min(length, sourceFrame.size - 4)), at);
      } else if (mode === 'drift') {
        const seed = random(63) - 31;
        for (let i = 0; i < length; i++) data[at + i] = (data[at + i] + Math.round(seed * i / length)) & 255;
      } else {
        for (let i = 0; i < length; i++) if (mode !== 'spray' || Math.random() < .7) data[at + i] = random(256);
      }
      return true;
    }
    if (mode === 'stutter' || mode === 'shuffle') {
      const bySize = new Map();
      for (const frame of frames) {
        if (!bySize.has(frame.size)) bySize.set(frame.size, []);
        bySize.get(frame.size).push(frame);
      }
      const groups = [...bySize.values()].filter(group => group.length > 1);
      if (groups.length) {
        const group = groups[random(groups.length)];
        const firstIndex = random(group.length);
        let secondIndex = random(group.length - 1);
        if (secondIndex >= firstIndex) secondIndex++;
        const first = group[firstIndex], second = group[secondIndex];
        const firstPayload = data.slice(first.start + 4, first.start + first.size);
        const secondPayload = data.slice(second.start + 4, second.start + second.size);
        data.set(firstPayload, second.start + 4);
        if (mode === 'shuffle') data.set(secondPayload, first.start + 4);
        return true;
      }
    }
    if (mode === 'ripple' || mode === 'bleed') {
      const frame = frames[random(frames.length)];
      const start = frame.start + 4, size = frame.size - 4;
      if (size > 1) {
        const original = data.slice(start, start + size);
        for (let i = 1; i < size; i++) {
          if (mode === 'ripple') data[start + i] = (original[i] + Math.round(original[0] * (1 - i / size))) & 255;
          else data[start + i] = (original[i] + original[i - 1]) >> 1;
        }
        return true;
      }
    }
    if (mode === 'echo' || mode === 'reverse') {
      const phraseLength = Math.min(mode === 'echo' ? 2 + random(3) : 2 + random(2), Math.floor(frames.length / 2));
      const phraseAt = random(frames.length - phraseLength + 1);
      const phrase = frames.slice(phraseAt, phraseAt + phraseLength).map(frame => data.slice(frame.start, frame.start + frame.size));
      let changed = false;
      const targetAt = Math.min(frames.length - phraseLength, phraseAt + phraseLength);
      for (let i = 0; i < phraseLength; i++) {
        const target = frames[targetAt + i], source = phrase[mode === 'reverse' ? phraseLength - 1 - i : i];
        if (target.size === source.length) { data.set(source, target.start); changed = true; }
      }
      if (changed) return true;
    }
    const frameCount = Math.min(frames.length, 1 + Math.ceil(level / 28));
    const chosen = frames.slice().sort(() => Math.random() - .5).slice(0, frameCount);
    for (const frame of chosen) {
      const payloadSize = frame.size - 4;
      if (payloadSize < 1) continue;
      const edits = Math.max(1, Math.min(payloadSize, Math.ceil(payloadSize * level / 100 * .035)));
      for (let i = 0; i < edits; i++) {
        const at = frame.start + 4 + random(payloadSize);
        if (mode === 'nudge') data[at] = (data[at] + (random(2) ? 1 : 255)) & 255;
        else if (mode === 'invert') data[at] ^= 255;
        else if (mode === 'xor') data[at] ^= random(256);
        else if (mode === 'shift') { const shift = 1 + random(7), value = data[at]; data[at] = ((value << shift) | (value >> (8 - shift))) & 255; }
        else if (mode === 'echo') data[at] = data[Math.max(frame.start + 4, at - 1)];
        else if (mode === 'bitflip') data[at] ^= 1 << random(8);
        else data[at] = random(256);
      }
    }
    return true;
  }
  const available = end - audioStart;
  if (available < 4) return false;
  const chunk = Math.max(2, Math.min(available, Math.ceil(available * (.2 + level / 150))));
  const at = audioStart + random(Math.max(1, available - chunk));
  if (mode === 'burst' || mode === 'spray') {
    for (let i = 0; i < chunk; i++) if (mode === 'burst' || Math.random() < .65) data[at + i] = random(256);
    return true;
  }
  if (mode === 'smear') {
    const sourceAt = audioStart + random(Math.max(1, available - chunk + 1));
    data.set(data.slice(sourceAt, sourceAt + chunk), at);
    return true;
  }
  if (mode === 'drift') {
    const seed = random(63) - 31;
    for (let i = 0; i < chunk; i++) data[at + i] = (data[at + i] + Math.round(seed * i / chunk)) & 255;
    return true;
  }
  if (mode === 'echo' || mode === 'reverse') {
    if (mode === 'echo') {
      const source = data.slice(Math.max(audioStart, at - chunk), at);
      if (!source.length) return false;
      for (let i = 0; i < chunk && at + i < end; i++) data[at + i] = source[i % source.length];
    } else {
      for (let left = at, right = Math.min(end - 1, at + chunk - 1); left < right; left++, right--) [data[left], data[right]] = [data[right], data[left]];
    }
    return true;
  }
  const edits = Math.max(1, Math.ceil(chunk * Math.min(1, .35 + level / 130)));
  for (let i = 0; i < edits; i++) {
    const p = at + random(chunk);
    if (p >= end) continue;
    if (mode === 'nudge') data[p] = (data[p] + (random(2) ? 1 : 255)) & 255;
    else if (mode === 'invert') data[p] ^= 255;
    else if (mode === 'xor') data[p] ^= random(256);
    else if (mode === 'shift') { const shift = 1 + random(7), value = data[p]; data[p] = ((value << shift) | (value >> (8 - shift))) & 255; }
    else if (mode === 'bitflip') data[p] ^= 1 << random(8);
    else data[p] = random(256);
  }
  return true;
}
async function packSwf(header, body, compressed) {
  if (!compressed) {
    const result = new Uint8Array(8 + body.length);
    result.set(header);
    result.set(body, 8);
    return result.buffer;
  }
  if (!('CompressionStream' in window)) throw new Error('This browser cannot re-compress this SWF format.');
  const stream = new Blob([body]).stream().pipeThrough(new CompressionStream('deflate'));
  const packed = new Uint8Array(await new Response(stream).arrayBuffer());
  const result = new Uint8Array(8 + packed.length);
  result.set(header);
  result.set(packed, 8);
  return result.buffer;
}

export class FlashCorruptor {
  constructor() {
    this.originalBuffer = null;
    this.corruptedBuffer = null;
    this.header = null;
    this.body = null;
    this.compressed = false;
    this.runs = [];
  }

  async loadFile(file) {
    const buffer = await file.arrayBuffer();
    const bytes = asBytes(buffer);
    if (bytes.length < 8 || ![67, 70].includes(bytes[0]) || bytes[1] !== 87 || bytes[2] !== 83) {
      throw new Error('Choose a valid FWS or CWS Flash game.');
    }
    const unpacked = await unpackSwf(bytes);
    const runs = readSafeRuns(unpacked.body);
    this.originalBuffer = buffer.slice(0);
    this.corruptedBuffer = null;
    this.header = unpacked.header;
    this.body = unpacked.body;
    this.compressed = unpacked.compressed;
    this.runs = runs;
    return this.originalBuffer;
  }

  corrupt(amount, type = 'random', selectedGroups = ['graphics', 'audio', 'login', 'text', 'video']) {
    if (!this.originalBuffer) throw new Error('No Flash game is loaded.');
    const data = this.body.slice();
    const chosenGroups = new Set(selectedGroups);
    const allGroupsSelected = ['graphics', 'audio', 'login', 'text', 'video'].every(group => chosenGroups.has(group));
    const ranges = this.runs.filter(range => chosenGroups.has(range.group) || (chosenGroups.has('graphics') && range.code === 87) || (allGroupsSelected && range.group === 'other'));
    if (!ranges.length && !chosenGroups.has('timing')) throw new Error('No data found for the selected corruption target.');
    const random = max => Math.floor(Math.random() * max);
    const ceiling = Math.max(1, Math.min(100, Number(amount) || 1));
    const isChaos = type === 'chaos';
    const level = isChaos ? random(ceiling) + 1 : ceiling;
    this.lastImpact = level;
    const modePool = ['random', 'shift', 'reverse', 'bitflip', 'invert', 'xor', 'nudge', 'burst', 'spray', 'echo', 'stutter', 'shuffle', 'smear', 'drift', 'ripple', 'bleed'];
    const modes = isChaos ? Array.from({ length: 2 + random(3) }, () => modePool[random(modePool.length)]) : [modePool.includes(type) ? type : 'random'];
    this.lastModes = modes.slice();
    this.lastFrameRate = null;

    // An optional timing pass alters only the SWF's fixed-point frame rate.
    if (chosenGroups.has('timing')) {
      const rateAt = Math.ceil((5 + 4 * (data[0] >> 3)) / 8);
      if (rateAt + 1 < data.length) {
        const fixedRate = data[rateAt] | (data[rateAt + 1] << 8);
        const from = Math.max(1, fixedRate / 256);
        const faster = Math.random() < .5;
        const strength = level / 100;
        const factor = faster ? 1 + strength * (.2 + Math.random() * 1.8) : Math.max(.12, 1 - strength * (.2 + Math.random() * .8));
        const to = Math.max(1, Math.min(120, Math.round(from * factor)));
        const fixedTo = Math.max(1, Math.min(120 * 256, Math.round(to * 256)));
        data[rateAt] = fixedTo & 255;
        data[rateAt + 1] = fixedTo >> 8;
        this.lastFrameRate = { from: Math.round(from * 10) / 10, to: fixedTo / 256 };
      }
    }

    // Imported GIF artwork is represented by bitmap tags in an SWF. Target
    // those encoded image bytes directly so the graphics pass reaches it too.
    if (chosenGroups.has('graphics')) {
      const bitmaps = ranges
        .filter(range => (range.group === 'graphics' && [6, 20, 21, 35, 36, 90].includes(range.code)) || range.code === 87)
        .map(range => ({ range, payload: bitmapPayloadRange(range, data) }))
        .filter(item => item.payload && item.payload.end > item.payload.start)
        .sort(() => Math.random() - .5);
      const selected = bitmaps;
      for (const { payload } of selected) {
        const size = payload.end - payload.start;
        const count = Math.min(size, Math.max(1, Math.floor(size * level / 100 * .002)));
        const mode = modes[random(modes.length)];
        if (mode === 'burst' || mode === 'spray') {
          const length = Math.min(size, mode === 'burst' ? Math.max(2, Math.ceil(size * (.01 + level / 100 * .06))) : Math.max(2, Math.ceil(size * (.02 + level / 100 * .1))));
          const at = payload.start + random(Math.max(1, size - length + 1));
          for (let i = 0; i < length; i++) if (mode === 'burst' || Math.random() < .65) data[at + i] = random(256);
          continue;
        }
        if (mode === 'smear' || mode === 'drift') {
          const length = Math.min(size, Math.max(2, Math.ceil(level * .7)));
          const at = payload.start + random(Math.max(1, size - length + 1));
          if (mode === 'smear') {
            const source = payload.start + random(Math.max(1, size - length + 1));
            data.set(data.slice(source, source + length), at);
          } else {
            const seed = random(31) - 15;
            for (let i = 0; i < length; i++) data[at + i] = (data[at + i] + Math.round(seed * i / length)) & 255;
          }
          continue;
        }
        if (mode === 'reverse') {
          const length = Math.min(size, Math.max(2, count));
          const at = payload.start + random(Math.max(1, size - length + 1));
          for (let left = 0, right = length - 1; left < right; left++, right--) {
            [data[at + left], data[at + right]] = [data[at + right], data[at + left]];
          }
          continue;
        }
        for (let i = 0; i < count; i++) {
          const at = payload.start + random(size);
          if (mode === 'bitflip') data[at] ^= 1 << random(8);
          else if (mode === 'invert') data[at] ^= 255;
          else if (mode === 'xor') data[at] ^= random(256);
          else if (mode === 'nudge') data[at] = (data[at] + (random(2) ? 1 : 255)) & 255;
          else if (mode === 'shift') { const shift = random(7) + 1, value = data[at]; data[at] = ((value << shift) | (value >> (8 - shift))) & 255; }
          else if (mode === 'echo') data[at] = data[payload.start + random(size)];
          else data[at] = random(256);
        }
      }
    }

    // Text gets its own format-aware treatment: actual wording/glyphs, type size and color.
    const textRanges = ranges.filter(range => range.group === 'text' && [11, 33, 37].includes(range.code));
    if (chosenGroups.has('audio')) {
      const audioRanges = ranges.filter(range => range.group === 'audio' && [14, 15, 19].includes(range.code));
      if (audioRanges.length) {
        // Streamed SWF audio is split into thousands of tiny SoundStreamBlock
        // tags. Touching only a couple leaves the music almost unchanged, so
        // corrupt a meaningful, impact-scaled share of each audio tag family.
        const selectImpact = candidates => {
          if (!candidates.length) return [];
          const count = Math.min(candidates.length, Math.max(1, Math.ceil(candidates.length * (.18 + level / 100 * .42))));
          return candidates.slice().sort(() => Math.random() - .5).slice(0, count);
        };
        const streamBlocks = audioRanges.filter(range => range.code === 19);
        const otherAudio = audioRanges.filter(range => range.code !== 19);
        const selectedAudio = [...selectImpact(streamBlocks), ...selectImpact(otherAudio)];
        for (const range of selectedAudio) corruptAudio(range, data, level, modes[random(modes.length)], audioRanges);
      }
    }
    if (chosenGroups.has('text')) {
      for (const range of textRanges) randomizeTextTag(data, range, level);
    }
    // Leave text records structurally intact; byte-level effects remain for other selected targets.
    const byteRanges = ranges.filter(range => range.group !== 'text' && range.group !== 'audio' && range.code !== 87);
    const activeRanges = byteRanges.length ? byteRanges : (!textRanges.length ? ranges.filter(range => range.code !== 87) : []);
    if (activeRanges.length) {
      // Make selected non-graphics targets affect enough of their actual SWF
      // payload to be visible. Graphics keeps its intentionally gentler pass.
      const rateFor = range => range.group === 'video' ? .34
        : range.group === 'login' ? .28
        : range.group === 'graphics' ? .04
        : .16;
      const weightedRanges = activeRanges.map(range => ({
        range,
        size: range.end - range.start,
        weight: (range.end - range.start) * rateFor(range)
      }));
      const total = weightedRanges.reduce((sum, item) => sum + item.weight, 0);
      const count = Math.max(1, Math.floor(total * level / 100));
      const pick = () => {
        let offset = random(total);
        for (const item of weightedRanges) {
          if (offset < item.weight) return item.range.start + random(item.size);
          offset -= item.weight;
        }
        return weightedRanges[weightedRanges.length - 1].range.end - 1;
      };
      for (const mode of modes) {
        const passCount = Math.max(1, Math.ceil(count / modes.length));
        if (mode === 'random') {
          for (let i = 0; i < passCount; i++) data[pick()] = random(256);
        } else if (mode === 'bitflip') {
          for (let i = 0; i < passCount; i++) data[pick()] ^= 1 << random(8);
        } else if (mode === 'invert') {
          for (let i = 0; i < passCount; i++) data[pick()] ^= 255;
        } else if (mode === 'xor') {
          for (let i = 0; i < passCount; i++) data[pick()] ^= random(256);
        } else if (mode === 'nudge') {
          for (let i = 0; i < passCount; i++) { const index = pick(); data[index] = (data[index] + (random(2) ? 1 : 255)) & 255; }
        } else if (mode === 'echo') {
          for (let i = 0; i < passCount; i++) {
            const range = activeRanges[random(activeRanges.length)];
            if (range.end - range.start < 2) continue;
            const destination = range.start + random(range.end - range.start);
            const offset = random(range.end - range.start - 1);
            const source = range.start + offset + (range.start + offset >= destination ? 1 : 0);
            data[destination] = data[source];
          }
        } else if (mode === 'shift') {
          for (let i = 0; i < passCount; i++) { const index = pick(), shift = random(7) + 1, value = data[index]; data[index] = ((value << shift) | (value >> (8 - shift))) & 255; }
        } else if (mode === 'burst' || mode === 'spray') {
          const candidates = activeRanges.filter(range => range.end - range.start >= 2);
          for (let i = 0; i < Math.min(12, Math.max(1, Math.ceil(level / 12))) && candidates.length; i++) {
            const range = candidates[random(candidates.length)], available = range.end - range.start;
            const size = Math.min(available, Math.max(2, Math.ceil(level * .7)));
            const at = range.start + random(Math.max(1, available - size + 1));
            for (let j = 0; j < size; j++) if (mode === 'burst' || Math.random() < .65) data[at + j] = random(256);
          }
        } else if (mode === 'smear' || mode === 'drift') {
          const candidates = activeRanges.filter(range => range.end - range.start >= 2);
          for (let i = 0; i < Math.max(1, Math.ceil(level / 25)) && candidates.length; i++) {
            const range = candidates[random(candidates.length)], available = range.end - range.start;
            const size = Math.min(available, Math.max(2, Math.ceil(level * .7)));
            const at = range.start + random(Math.max(1, available - size + 1));
            if (mode === 'smear') {
              const source = range.start + random(Math.max(1, available - size + 1));
              data.set(data.slice(source, source + size), at);
            } else {
              const seed = random(31) - 15;
              for (let j = 0; j < size; j++) data[at + j] = (data[at + j] + Math.round(seed * j / size)) & 255;
            }
          }
        } else if (mode === 'stutter') {
          const candidates = activeRanges.filter(range => range.end - range.start >= 4);
          for (let i = 0; i < Math.max(1, Math.ceil(level / 24)) && candidates.length; i++) {
            const range = candidates[random(candidates.length)], available = range.end - range.start;
            const size = Math.min(24, Math.max(2, Math.ceil(level / 5)), Math.floor(available / 2));
            const source = range.start + random(available - size + 1);
            const destination = range.start + random(available - size + 1);
            data.set(data.slice(source, source + size), destination);
          }
        } else if (mode === 'shuffle') {
          const candidates = activeRanges.filter(range => range.end - range.start >= 4);
          for (let i = 0; i < Math.max(1, Math.ceil(level / 28)) && candidates.length; i++) {
            const range = candidates[random(candidates.length)], available = range.end - range.start;
            const size = Math.min(20, Math.max(1, Math.floor(available / 3)));
            const at = range.start + random(Math.max(1, available - size * 2 + 1));
            const first = data.slice(at, at + size), second = data.slice(at + size, at + size * 2);
            data.set(second, at); data.set(first, at + size);
          }
        } else if (mode === 'ripple' || mode === 'bleed') {
          const candidates = activeRanges.filter(range => range.end - range.start >= 2);
          for (let i = 0; i < Math.max(1, Math.ceil(level / 30)) && candidates.length; i++) {
            const range = candidates[random(candidates.length)], available = range.end - range.start;
            const size = Math.min(48, Math.max(2, Math.ceil(level * .7)), available);
            const at = range.start + random(available - size + 1);
            const original = data.slice(at, at + size);
            for (let j = 1; j < size; j++) {
              if (mode === 'ripple') data[at + j] = (original[j] + Math.round(original[0] * (1 - j / size))) & 255;
              else data[at + j] = (original[j] + original[j - 1]) >> 1;
            }
          }
        } else {
          let remaining = passCount;
          const reverseRanges = activeRanges.filter(range => range.end - range.start >= 2);
          while (remaining > 0 && reverseRanges.length) {
            const range = reverseRanges[random(reverseRanges.length)], available = range.end - range.start;
            const size = Math.min(available, remaining, random(16) + 4), start = range.start + random(Math.max(1, available - size + 1));
            for (let left = 0, right = size - 1; left < right; left++, right--) [data[start + left], data[start + right]] = [data[start + right], data[start + left]];
            remaining -= size;
          }
        }
      }
    }
    this.corruptedBuffer = packSwf(this.header, data, this.compressed);
    return this.corruptedBuffer;
  }

  getOriginalBuffer() {
    if (!this.originalBuffer) throw new Error('No Flash game is loaded.');
    return this.originalBuffer.slice(0);
  }

  async getCorruptedBlob(originalFileName = 'game.swf') {
    if (!this.corruptedBuffer) throw new Error('No corrupted data available.');
    const buffer = await this.corruptedBuffer;
    return new Blob([buffer], { type: 'application/x-shockwave-flash' });
  }
}