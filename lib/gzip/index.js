'use strict';

const fs = require('fs');
const path = require('path');
const { PassThrough } = require('stream');
const utils = require('../utils');
const GzipFileStream = require('./file_stream');
const GzipUncompressStream = require('./uncompress_stream');

const GZIP_ID1 = 0x1f;
const GZIP_ID2 = 0x8b;
const GZIP_FEXTRA = 0x04;
const GZIP_FNAME = 0x08;
const MAX_HEADER_SIZE = 64 * 1024;

/**
 * Parse RFC 1952 FNAME metadata from the beginning of a gzip stream.
 * @param {Buffer} buffer - Buffered bytes from the start of the gzip stream
 * @param {boolean} [eof] - Whether no more bytes will arrive
 * @return {{ done: boolean, name: string | null }} Parse result
 */
function parseGzipFilename(buffer, eof = false) {
  if (buffer.length < 10) {
    return { done: eof, name: null };
  }
  if (buffer[0] !== GZIP_ID1 || buffer[1] !== GZIP_ID2) {
    return { done: true, name: null };
  }

  const flg = buffer[3];
  if ((flg & GZIP_FNAME) === 0) {
    return { done: true, name: null };
  }

  let offset = 10;
  if ((flg & GZIP_FEXTRA) !== 0) {
    if (buffer.length < offset + 2) {
      return { done: eof, name: null };
    }
    const xlen = buffer.readUInt16LE(offset);
    offset += 2 + xlen;
    if (buffer.length <= offset) {
      return { done: eof || offset >= MAX_HEADER_SIZE, name: null };
    }
  }

  const nameEnd = buffer.indexOf(0, offset);
  if (nameEnd === -1) {
    return { done: eof || buffer.length >= MAX_HEADER_SIZE, name: null };
  }

  const rawName = buffer.subarray(offset, nameEnd).toString('latin1');
  return { done: true, name: rawName || null };
}

function sanitizeGzipFilename(rawName) {
  if (!rawName) return null;
  const cleaned = path.basename(rawName.replace(/\\/g, '/'));
  if (!cleaned || cleaned === '.' || cleaned === '..') return null;
  return cleaned;
}

function readGzipHeaderFromStream(sourceStream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalLength = 0;
    let settled = false;

    function cleanup() {
      sourceStream.removeListener('data', onData);
      sourceStream.removeListener('end', onEnd);
      sourceStream.removeListener('error', onError);
    }

    function finish(name) {
      if (settled) return;
      settled = true;
      sourceStream.pause();
      cleanup();

      const replay = new PassThrough();
      for (const chunk of chunks) {
        replay.write(chunk);
      }
      if (sourceStream.readableEnded || sourceStream.destroyed) {
        replay.end();
      } else {
        sourceStream.on('error', err => replay.destroy(err));
        sourceStream.pipe(replay);
      }
      resolve({ name, stream: replay });
    }

    function onData(chunk) {
      chunks.push(chunk);
      totalLength += chunk.length;
      const combined = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, totalLength);
      const result = parseGzipFilename(combined, totalLength >= MAX_HEADER_SIZE);
      if (result.done) {
        finish(result.name);
      }
    }

    function onEnd() {
      const combined = Buffer.concat(chunks, totalLength);
      const result = parseGzipFilename(combined, true);
      finish(result.name);
    }

    function onError(err) {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    }

    sourceStream.on('data', onData);
    sourceStream.on('end', onEnd);
    sourceStream.on('error', onError);
  });
}

async function isExistingDirectory(dest) {
  try {
    const stat = await fs.promises.stat(dest);
    return stat.isDirectory();
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

const uncompressToFile = utils.makeFileProcessFn(GzipUncompressStream);

async function uncompress(source, dest, opts) {
  opts = opts || {};

  if (utils.destType(dest) === 'path' && await isExistingDirectory(dest)) {
    const sourceType = utils.sourceType(source);
    let rawName = null;
    let streamSource = source;

    if (sourceType === 'buffer') {
      rawName = parseGzipFilename(source, true).name;
    } else if (sourceType === 'file') {
      const readStream = fs.createReadStream(source, opts.fs);
      const header = await readGzipHeaderFromStream(readStream);
      rawName = header.name;
      streamSource = header.stream;
    } else if (sourceType === 'stream') {
      const header = await readGzipHeaderFromStream(source);
      rawName = header.name;
      streamSource = header.stream;
    }

    let fileName = sanitizeGzipFilename(rawName);
    if (!fileName && sourceType === 'file') {
      const base = path.basename(source);
      if (/\.gz$/i.test(base)) {
        fileName = sanitizeGzipFilename(base.slice(0, -3));
      }
    }
    if (!fileName) {
      if (streamSource && streamSource !== source && typeof streamSource.destroy === 'function') {
        streamSource.destroy();
      }
      throw new Error('Gzip archive does not contain an original filename in its metadata');
    }

    const resolvedDestDir = path.resolve(dest);
    const destFilePath = path.join(resolvedDestDir, fileName);
    const resolvedDestPath = path.resolve(destFilePath);
    if (!utils.isPathWithinParent(resolvedDestPath, resolvedDestDir)) {
      if (streamSource && streamSource !== source && typeof streamSource.destroy === 'function') {
        streamSource.destroy();
      }
      throw new Error(`Unsafe gzip filename: "${rawName}"`);
    }

    const realDestDir = await fs.promises.realpath(resolvedDestDir).catch(() => resolvedDestDir);
    if (!await utils.isRealPathSafe(resolvedDestPath, resolvedDestDir, realDestDir)) {
      if (streamSource && streamSource !== source && typeof streamSource.destroy === 'function') {
        streamSource.destroy();
      }
      throw new Error(`Unsafe gzip extraction path: "${destFilePath}"`);
    }

    await utils.unlinkSymlink(destFilePath);
    const destStream = fs.createWriteStream(destFilePath, { flags: utils.NO_FOLLOW_WRITE_FLAGS });
    const uncompressStream = new GzipUncompressStream({ ...opts, source: streamSource });
    return utils.safePipe([ uncompressStream, destStream ]);
  }

  return uncompressToFile(source, dest, opts);
}

exports.FileStream = GzipFileStream;
exports.UncompressStream = GzipUncompressStream;
exports.compressFile = utils.makeFileProcessFn(GzipFileStream);
exports.uncompress = uncompress;
exports.decompress = uncompress;
