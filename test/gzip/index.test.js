'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { Readable } = require('stream');
const { randomUUID } = require('node:crypto');
const compressing = require('../..');
const assert = require('assert');
const isWindows = os.platform() === 'win32';

function createGzipWithHeader(content, opts = {}) {
  const compressed = zlib.gzipSync(content);
  const headerParts = [];
  let flg = 0;

  if (opts.extra) {
    flg |= 0x04;
    const xlenBuf = Buffer.alloc(2);
    xlenBuf.writeUInt16LE(opts.extra.length, 0);
    headerParts.push(xlenBuf, opts.extra);
  }

  if (opts.filename !== undefined) {
    flg |= 0x08;
    headerParts.push(Buffer.from(opts.filename, 'latin1'), Buffer.from([ 0 ]));
  }

  const fixedHeader = Buffer.from(compressed.subarray(0, 10));
  fixedHeader[3] = (fixedHeader[3] & ~0x0c) | flg;
  return Buffer.concat([ fixedHeader, ...headerParts, compressed.subarray(10) ]);
}

describe('test/gzip/index.test.js', () => {
  describe('gzip.compressFile()', () => {
    it('gzip.compressFile(file, stream)', async () => {
      const sourceFile = path.join(__dirname, '..', 'fixtures', 'xx.log');
      const destFile = path.join(os.tmpdir(), randomUUID() + '.log.gz');
      // console.log('destFile', destFile);
      const fileStream = fs.createWriteStream(destFile);
      await compressing.gzip.compressFile(sourceFile, fileStream);
      assert(fs.existsSync(destFile));
    });

    it('gzip.compressFile(file, destStream) should error if destStream emit error', async () => {
      const sourceFile = path.join(__dirname, '..', 'fixtures', 'xx.log');
      const destFile = path.join(os.tmpdir(), randomUUID() + '.gz');
      const fileStream = fs.createWriteStream(destFile);
      setImmediate(() => fileStream.emit('error', new Error('xx')));

      let err;
      try {
        await compressing.gzip.compressFile(sourceFile, fileStream);
      } catch (e) {
        err = e;
      }
      assert(err && err.message === 'xx');
    });

    it('gzip.compressFile(buffer, stream)', async () => {
      const sourceFile = path.join(__dirname, '..', 'fixtures', 'xx.log');
      const sourceBuffer = fs.readFileSync(sourceFile);
      const destFile = path.join(os.tmpdir(), randomUUID() + '.log.gz');
      // console.log('destFile', destFile);
      const fileStream = fs.createWriteStream(destFile);
      await compressing.gzip.compressFile(sourceBuffer, fileStream);
      assert(fs.existsSync(destFile));
    });

    it('gzip.compressFile(sourceStream, destStream)', async () => {
      const sourceFile = path.join(__dirname, '..', 'fixtures', 'xx.log');
      const sourceStream = fs.createReadStream(sourceFile);
      const destFile = path.join(os.tmpdir(), randomUUID() + '.log.gz');
      // console.log('destFile', destFile);
      const fileStream = fs.createWriteStream(destFile);
      await compressing.gzip.compressFile(sourceStream, fileStream);
      assert(fs.existsSync(destFile));
    });
  });

  describe('gzip.uncompress()', () => {
    it('gzip.uncompress(sourceFile, destStream)', async () => {
      const sourceFile = path.join(__dirname, '..', 'fixtures', 'xx.log.gz');
      const originalFile = path.join(__dirname, '..', 'fixtures', 'xx.log');
      const destFile = path.join(os.tmpdir(), randomUUID() + '.log');
      const fileStream = fs.createWriteStream(destFile);
      await compressing.gzip.uncompress(sourceFile, fileStream);
      assert(fs.existsSync(destFile));
      if (!isWindows) {
        // EOL not equal to linux
        assert(fs.readFileSync(destFile, 'utf8') === fs.readFileSync(originalFile, 'utf8'));
      }
    });

    it('gzip.uncompress(sourceStream, destStream)', async () => {
      const sourceStream = fs.createReadStream(path.join(__dirname, '..', 'fixtures', 'xx.log.gz'));
      const originalFile = path.join(__dirname, '..', 'fixtures', 'xx.log');
      const destFile = path.join(os.tmpdir(), randomUUID() + '.log');
      const fileStream = fs.createWriteStream(destFile);
      await compressing.gzip.uncompress(sourceStream, fileStream);
      assert(fs.existsSync(destFile));
      if (!isWindows) {
        // EOL not equal to linux
        assert(fs.readFileSync(destFile, 'utf8') === fs.readFileSync(originalFile, 'utf8'));
      }
    });

    it('gzip.uncompress(sourceStream, destFile)', async () => {
      const sourceStream = fs.createReadStream(path.join(__dirname, '..', 'fixtures', 'xx.log.gz'));
      const originalFile = path.join(__dirname, '..', 'fixtures', 'xx.log');
      const destFile = path.join(os.tmpdir(), randomUUID() + '.log');
      await compressing.gzip.uncompress(sourceStream, destFile);
      assert(fs.existsSync(destFile));
      if (!isWindows) {
        // EOL not equal to linux
        assert(fs.readFileSync(destFile, 'utf8') === fs.readFileSync(originalFile, 'utf8'));
      }
    });

    it('gzip.uncompress(sourceFile, destFile)', async () => {
      const sourceFile = path.join(__dirname, '..', 'fixtures', 'xx.log.gz');
      const originalFile = path.join(__dirname, '..', 'fixtures', 'xx.log');
      const destFile = path.join(os.tmpdir(), randomUUID() + '.log');
      await compressing.gzip.uncompress(sourceFile, destFile);
      assert(fs.existsSync(destFile));
      if (!isWindows) {
        // EOL not equal to linux
        assert(fs.readFileSync(destFile, 'utf8') === fs.readFileSync(originalFile, 'utf8'));
      }
    });

    it('gzip.uncompress(buffer, destFile)', async () => {
      const sourceBuffer = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'xx.log.gz'));
      const originalFile = path.join(__dirname, '..', 'fixtures', 'xx.log');
      const destFile = path.join(os.tmpdir(), randomUUID() + '.log');
      await compressing.gzip.uncompress(sourceBuffer, destFile);
      assert(fs.existsSync(destFile));
      if (!isWindows) {
        // EOL not equal to linux
        assert(fs.readFileSync(destFile, 'utf8') === fs.readFileSync(originalFile, 'utf8'));
      }
    });

    it('gzip.uncompress(file, destDir) should use original FNAME metadata', async () => {
      const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'compressing-gzip-'));
      const destDir = path.join(tmpDir, 'out');
      await fs.promises.mkdir(destDir);
      const gzFile = path.join(tmpDir, 'archive.gz');
      const content = 'hello from gzip FNAME metadata\n';
      await fs.promises.writeFile(gzFile, createGzipWithHeader(content, { filename: 'coolFilename.txt' }));

      await compressing.gzip.uncompress(gzFile, destDir);
      const extracted = path.join(destDir, 'coolFilename.txt');
      assert(fs.existsSync(extracted));
      assert.strictEqual(await fs.promises.readFile(extracted, 'utf8'), content);
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    });

    it('gzip.uncompress(buffer, destDir) should parse FNAME after FEXTRA', async () => {
      const destDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'compressing-gzip-'));
      const content = 'hello with FEXTRA and FNAME\n';
      const gzBuffer = createGzipWithHeader(content, {
        extra: Buffer.from('extra-meta'),
        filename: 'nested-meta.log',
      });

      await compressing.gzip.uncompress(gzBuffer, destDir);
      const extracted = path.join(destDir, 'nested-meta.log');
      assert(fs.existsSync(extracted));
      assert.strictEqual(await fs.promises.readFile(extracted, 'utf8'), content);
      await fs.promises.rm(destDir, { recursive: true, force: true });
    });

    it('gzip.uncompress(stream, destDir) should handle byte-by-byte header chunks', async () => {
      const destDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'compressing-gzip-'));
      const content = 'byte-by-byte stream';
      const gzBuffer = createGzipWithHeader(content, { filename: 'chunked.txt' });
      const byteChunks = [];
      for (let i = 0; i < gzBuffer.length; i++) {
        byteChunks.push(gzBuffer.subarray(i, i + 1));
      }
      const sourceStream = Readable.from(byteChunks);

      await compressing.gzip.uncompress(sourceStream, destDir);
      const extracted = path.join(destDir, 'chunked.txt');
      assert(fs.existsSync(extracted));
      assert.strictEqual(await fs.promises.readFile(extracted, 'utf8'), content);
      await fs.promises.rm(destDir, { recursive: true, force: true });
    });

    it('gzip.uncompress(file, destDir) should sanitize path traversal in FNAME', async () => {
      const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'compressing-gzip-'));
      const destDir = path.join(tmpDir, 'out');
      await fs.promises.mkdir(destDir);
      const gzFile = path.join(tmpDir, 'traversal.gz');
      const content = 'safe extraction';
      await fs.promises.writeFile(gzFile, createGzipWithHeader(content, { filename: '../../evil.txt' }));

      await compressing.gzip.uncompress(gzFile, destDir);
      assert(fs.existsSync(path.join(destDir, 'evil.txt')));
      assert(!fs.existsSync(path.join(tmpDir, 'evil.txt')));
      assert.strictEqual(await fs.promises.readFile(path.join(destDir, 'evil.txt'), 'utf8'), content);
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    });

    it('gzip.uncompress(file, destDir) should fall back to basename without .gz when FNAME is absent', async () => {
      const destDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'compressing-gzip-'));
      const sourceFile = path.join(__dirname, '..', 'fixtures', 'xx.log.gz');
      const originalFile = path.join(__dirname, '..', 'fixtures', 'xx.log');

      await compressing.gzip.uncompress(sourceFile, destDir);
      const extracted = path.join(destDir, 'xx.log');
      assert(fs.existsSync(extracted));
      if (!isWindows) {
        assert.strictEqual(fs.readFileSync(extracted, 'utf8'), fs.readFileSync(originalFile, 'utf8'));
      }
      await fs.promises.rm(destDir, { recursive: true, force: true });
    });

    it('gzip.uncompress(buffer, destDir) should reject when FNAME metadata is missing', async () => {
      const destDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'compressing-gzip-'));
      const sourceBuffer = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'xx.log.gz'));

      await assert.rejects(
        () => compressing.gzip.uncompress(sourceBuffer, destDir),
        /original filename/
      );
      await fs.promises.rm(destDir, { recursive: true, force: true });
    });

    it('gzip.uncompress(stream, destDir) should reject when FNAME metadata is missing', async () => {
      const destDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'compressing-gzip-'));
      const sourceStream = fs.createReadStream(path.join(__dirname, '..', 'fixtures', 'xx.log.gz'));

      await assert.rejects(
        () => compressing.gzip.uncompress(sourceStream, destDir),
        /original filename/
      );
      await fs.promises.rm(destDir, { recursive: true, force: true });
    });
  });
});
