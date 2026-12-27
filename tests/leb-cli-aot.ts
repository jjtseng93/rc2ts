import {Bytes} from "../src/host-byte-ptr";
import {ByteVec} from "../src/host-byte-vec";
import {u128,i64} from "../src/host-words";
import {unwrap} from "../src/compat";
import {MemDecoder,MAGIC_END_BYTES} from "../output/rustc_serialize/src/opaque.byte";
import {write_i64_leb128,read_i64_leb128,write_u128_leb128,read_u128_leb128,max_leb128_len} from "../output/rustc_serialize/src/leb128";
import {test_i16_leb128,test_u128_leb128} from "../output/rustc_serialize/src/leb128/tests";

const stream=new ByteVec();
const small=Bytes.zero(max_leb128_len(i64)),big=Bytes.zero(max_leb128_len(u128));
stream.extend(small,write_i64_leb128(small,-134n));
stream.extend(big,write_u128_leb128(big,1n<<127n));
stream.extend(new Bytes(new Uint8Array([0x45,0x89,0,0x80])));
stream.extend(MAGIC_END_BYTES);
const decoder=unwrap(MemDecoder.new(stream.bytes(),0n));
console.log(decoder.peek_byte(),read_i64_leb128(decoder),read_u128_leb128(decoder),decoder.position());
console.log(decoder.read_u16(),decoder.read_i16(),decoder.remaining(),decoder.split_at(0n).len());
test_i16_leb128();
test_u128_leb128();
