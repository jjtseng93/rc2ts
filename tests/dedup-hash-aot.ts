import {DedupHashEncoder as D,Encoder as e,SpanEncoder as s} from "../output/rustc_errors/src/dedup_hash"
import {StableHasher} from "../src/host-stable-hash"
import type {Span} from "../output/rustc_errors/src/dedup_hash.api"
class Position implements Span {
    constructor(readonly lo:number,readonly parent:number|null){}
    with_parent(v:null){return new Position(this.lo,v)}
    hash(h:StableHasher){h.write_usize(this.lo);if(this.parent!==null)h.write_usize(this.parent)}
}
class SymbolId{constructor(readonly id:number){}hash(h:StableHasher){h.write_usize(this.id)}}
class ByteSymbolId{constructor(readonly id:number){}hash(h:StableHasher){h.write_usize(this.id)}}
class Expn{constructor(readonly id:number){}hash(h:StableHasher){h.write_usize(this.id)}}
class Ctxt{constructor(readonly id:number){}hash(h:StableHasher){h.write_usize(this.id)}}
class Crate{constructor(readonly id:number){}hash(h:StableHasher){h.write_usize(this.id)}}
class Index{constructor(readonly id:number){}hash(h:StableHasher){h.write_usize(this.id)}}
class Definition{constructor(readonly id:number){}hash(h:StableHasher){h.write_usize(this.id)}}
const hash=StableHasher.new(),state=new D(hash)

e.emit_usize(state,1)
e.emit_u128(state,2n)
e.emit_u64(state,3n)
e.emit_u32(state,4)
e.emit_u16(state,5)
e.emit_u8(state,6)
e.emit_isize(state,-7n)
e.emit_i128(state,-8n)
e.emit_i64(state,-9n)
e.emit_i32(state,-10)
e.emit_i16(state,-11)
e.emit_raw_bytes(state,Uint8Array.of(42,43))
s.encode_symbol(state,new SymbolId(12))
s.encode_byte_symbol(state,new ByteSymbolId(13))
s.encode_expn_id(state,new Expn(14))
s.encode_syntax_context(state,new Ctxt(15))
s.encode_crate_num(state,new Crate(16))
s.encode_def_index(state,new Index(17))
s.encode_def_id(state,new Definition(18))
s.encode_span(state,new Position(92,27))
const [a,b]=hash.finish({from(p){return p}})
console.log(a,b)
