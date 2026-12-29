// Rust file names are local paths. Keep Bun's S3 URL handling out of
// std::fs, even when the hosting process has cloud credentials.
export function $fileBytes(path: string) {
    return Blob.prototype.bytes.call(Bun.file(path.startsWith("s3://") ? "./" + path : path));
}
// Unlike Response.text(), Rust preserves the BOM and rejects malformed
// input. A literal replacement character is valid data.
const $decoder = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true});
export function $decodeUTF8(bytes: Uint8Array): string {
    return String(TextDecoder.prototype.decode.call($decoder, bytes));
}
