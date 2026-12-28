import { gzipSync } from 'node:zlib'

/**
 * A gzipped ustar archive of in-memory files: enough for publishing source
 * code without a tar dependency. Entries keep the given order; mtime is 0 so
 * the same files give the same archive.
 */
export function tarGz(entries) {
  const blocks = []
  for (const { path, data } of entries) {
    if (Buffer.byteLength(path) > 100) throw new Error(`tar: path longer than 100 bytes: ${path}`)
    const header = Buffer.alloc(512)
    header.write(path, 0)
    header.write('0000644\0', 100)                                   // mode
    header.write('0000000\0', 108)                                   // uid
    header.write('0000000\0', 116)                                   // gid
    header.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124)
    header.write('00000000000\0', 136)                               // mtime
    header.write('        ', 148)                                    // checksum placeholder
    header.write('0', 156)                                           // regular file
    header.write('ustar\0' + '00', 257)
    let sum = 0
    for (const byte of header) sum += byte
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512))
  }
  blocks.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(blocks), { level: 9 })
}
