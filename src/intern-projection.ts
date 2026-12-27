import {groups,item} from "./fragment";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

// Keep the actual order from the proc-macro (including deferred environment
// values and duplicate reuse). Never reconstruct it from sorted identifiers.
function prefill(scope:RecordScope,source:Row){
  const {tokens}=scope.source();
  const calls=groups(tokens,"symbols","!");
  need(calls.length===1,"missing keyword and symbol declarations");
  const {tokens:raw,body}=calls[0],expanded=scope.quoted?.([raw[0]],body);
  need(expanded,"unresolved symbol expansion");
  const method=item(item(expanded,"impl","Interner").body,"fn","with_extra_symbols");
  const c=new MethodSyntax(method.body);
  c.need("Interner","::","prefill","(","&");
  const strings=c.group("["),values:Row=[];
  c.need(",","extra_symbols",",",")");c.done();
  for(let i=0;i<strings.length;i+=2){
    const value=stringToken(strings[i]);
    need(value!==undefined&&strings[i+1]===",","invalid preinterned text");
    values.push(value);
  }
  const count=expanded.indexOf("PREDEFINED_SYMBOLS_COUNT");
  need(count>0&&expanded[count+4]===String(values.length)&&new Set(values).size===values.length,"inconsistent symbol expansion");
  source.push(...raw);
  return values;
}
function methods(owner:RecordScope,source:Row){
  const {tokens,items}=owner.source();
  const decl=(id:string,pattern:string)=>{
    const d=items.get(id);need(d&&shape(d.row.slice(d.start),pattern),"incompatible declaration "+id);
    source.push(...d.row);
  };
  const select=(id:string,name:string)=>{
    const candidates=groups(tokens,"impl",id).filter(group=>group.head.length===2)
        .flatMap(g=>groups(g.body,"fn",name));
    need(candidates.length===1,"missing method "+id+"::"+name);
    const {tokens:t}=candidates[0];
    source.push("impl",id,"{",...t,"}");
    return t;
  };
  const method=(id:string,name:string,pattern:string)=>{
    const fn=select(id,name);
    need(shape(fn,pattern),"unexpected implementation of "+id+"::"+name);
  };
  return {select,method,decl};
}

// Recognize arena-backed storage with a content-keyed index. The native
// map may only replace the hash table when equality compares every byte,
// lookup is synchronous and the vacant path copies the input into the arena.
function storage(owner:RecordScope,source:Row){
  const {decl,method,select}=methods(owner,source);
  const external=(local:string,expected:string,imported=expected)=>{
    const b=owner.find([local]);
    return b?.external===imported||!!b?.owner.registry&&b.owner.id+"::"+b.name===expected;
  };
  const lock=owner.find(["Lock"]),arena=owner.find(["DroplessArena"]);
  need(external("FxBuildHasher","rustc_hash::FxBuildHasher")&&
    ["Entry","HashTable"].every(id=>external(id,"hashbrown::table::"+id,"hashbrown::hash_table::"+id))&&
    lock?.kind==="struct"&&lock.name==="Lock"&&lock.owner.local&&
    lock.owner.source().tokens.join("").includes("pubfnwith_lock<F:FnOnce(&mutT)->R,R>(&self,f:F)->R")&&
    arena?.kind==="struct"&&arena.name==="DroplessArena"&&arena.owner.local&&
    arena.owner.source().tokens.join("").includes("pubfnalloc_slice<T>(&self,slice:&[T])->&mut[T]")&&
    ["Vec","Default","panic"].every(id=>owner.prelude(id))&&["u8","u32","usize"].every(id=>owner.primitive(id)),
    "unresolved interner storage");
  decl("Interner","struct Interner(Lock<InternerInner>);");
  decl("InternerInner",`struct InternerInner{arena:DroplessArena,
    indices:HashTable<(&'static[u8],u32)>,byte_strs:Vec<&'static[u8]>,}`);
  const fill=select("Interner","prefill");
  const at=fill.findIndex(t=>t.startsWith('"')),msg=stringToken(fill[at]);
  need(msg!==undefined&&msg.endsWith("{:?}")&&!/[{}]/.test(msg.slice(0,-4)),"unsupported duplicate error");
  const body=fill.slice();body[at]="message";
  const hint=body.indexOf("additional_capacity")+2;
  need(/^\d+$/.test(body[hint]),"invalid capacity");body[hint]="capacity";
  need(shape(body,`fn prefill(init:&[&'static str],extra:&[&'static str])->Self{
    let @values=init.iter().copied().chain(extra.iter().copied()).map(|@s|@s.as_bytes());
    let additional_capacity=capacity;
    let @size=@values.size_hint().0+additional_capacity;
    let mut @conflicts:Vec<&[u8]> = Vec::new();
    let mut indices:HashTable<(&'static[u8],u32)> = HashTable::with_capacity(@size);
    let @hasher=FxBuildHasher::default();
    let mut byte_strs:Vec<&'static[u8]> = Vec::with_capacity(@size);
    for @v in @values{
      match indices.entry(@hasher.hash_one(&@v),|&(@k,_)|@k==@v,|&(@k,_)|@hasher.hash_one(@k)){
        Entry::Occupied(@entry)=>@conflicts.push(@entry.get().0),
        Entry::Vacant(@view)=>{@view.insert((@v,byte_strs.len() as u32));byte_strs.push(@v);}
      }
    }
    if @conflicts.len()!=0{panic!(message,@conflicts)}
    Interner(Lock::new(InternerInner{arena:Default::default(),indices,byte_strs}))
  }`),"unsupported interner initializer");
  method("Interner","intern_str","fn intern_str(&self,@s:&str)->Symbol{Symbol::new(self.intern_inner(@s.as_bytes()))}");
  method("Interner","intern_byte_str","fn intern_byte_str(&self,@s:&[u8])->ByteSymbol{ByteSymbol::new(self.intern_inner(@s))}");
  method("Interner","intern_inner",`fn intern_inner(&self,@s:&[u8])->u32{
    let @h=FxBuildHasher::default();
    let @hash=@h.hash_one(@s);
    self.0.with_lock(|@i|{
      match @i.indices.entry(@hash,|&(@k,_)|@k==@s,|&(@k,_)|@h.hash_one(@k),){
        Entry::Occupied(@v)=>@v.get().1,
        Entry::Vacant(@view)=>{
          let @s:&[u8]=@i.arena.alloc_slice(@s);
          let @s:&'static[u8]=unsafe{&*(@s as *const [u8])};
          let @idx=@i.byte_strs.len() as u32;
          @view.insert((@s,@idx));@i.byte_strs.push(@s);@idx
        }
      }
    })
  }`);
  method("Interner","get_str",`fn get_str(&self,@s:Symbol)->&str{
    let @v=self.get_inner(@s.0.as_usize());unsafe{str::from_utf8_unchecked(@v)} }`);
  method("Interner","get_byte_str","fn get_byte_str(&self,@s:ByteSymbol)->&[u8]{self.get_inner(@s.0.as_usize())}");
  method("Interner","get_inner","fn get_inner(&self,@n:usize)->&[u8]{self.0.with_lock(|@i|@i.byte_strs[@n])}");
  return msg.slice(0,-4);
}

function wrappers(owner:RecordScope,source:Row){
  const {decl,method}=methods(owner,source);
  const {tokens}=owner.source();
  const index=item(tokens,"newtype_index","!");
  const descriptor=owner.privateIndex?.(["rustc_index","newtype_index"],index.body);
  need(shape(index.body,"#[orderable]struct SymbolIndex{}")&&
     descriptor?.name==="SymbolIndex","unsupported SymbolIndex representation");
  source.push("rustc_index","::",...index.tokens);
  for(const type of ["Symbol","ByteSymbol"]){
    decl(type,"struct "+type+"(SymbolIndex);");
    method(type,"new","pub const fn new(@n:u32)->Self{"+type+"(SymbolIndex::from_u32(@n))}");
    method(type,"as_u32","pub fn as_u32(self)->u32{self.0.as_u32()}");
  }
  method("Symbol","intern",`pub fn intern(@s:&str)->Self{
    with_session_globals(|@g|@g.symbol_interner.intern_str(@s))}`);
  method("Symbol","as_str",`pub fn as_str(&self)->&str{
    with_session_globals(|@g|unsafe{std::mem::transmute::<&str,&str>(@g.symbol_interner.get_str(*self))})}`);
  method("ByteSymbol","intern",`pub fn intern(@s:&[u8])->Self{
    with_session_globals(|@g|{@g.symbol_interner.intern_byte_str(@s)})}`);
  method("ByteSymbol","as_byte_str",`pub fn as_byte_str(&self)->&[u8]{
    with_session_globals(|@g|unsafe{std::mem::transmute::<&[u8],&[u8]>(@g.symbol_interner.get_byte_str(*self))})}`);
  const access=owner.find(["with_session_globals"]);
  const getter=access?.owner.source().items.get("with_session_globals");
  need(access?.kind==="fn"&&getter&&shape(getter.row.slice(getter.start),
    "fn with_session_globals<@r,@f>(@cb:@f)->@r where @f:FnOnce(&SessionGlobals)->@r,{SESSION_GLOBALS.with(@cb)}"),"invalid session accessor");
  const span=owner.find(["DUMMY_SP"]),dummy=span?.owner.source().tokens.join("");
  need(dummy?.includes("pubstructSpan(u64);")&&dummy.includes("implInlineCtxt{constPREFIX_VALUE:u32=0b0;")&&
    dummy.includes("Some(Span(Self::PREFIX.set(Self::PREFIX_VALUE)|Self::LEN.set(len)|Self::CTXT.set(ctxt)|Self::LO.set(lo),))"),
    "unexpected packed span");
  need(span?.kind==="const"&&span.owner===owner.find(["Span"])?.owner&&
    dummy?.includes("pubconstDUMMY_SP:Span=InlineCtxt::try_new_span(0,0,0).unwrap();"),"unexpected dummy span");
  decl("Ident","struct Ident{pub name:Symbol,pub span:Span,}");
  method("Ident","new",`pub fn new(name:Symbol,span:Span)->Ident{
    if cfg!(debug_assertions)&&name==sym::empty{crate::span_bug!(span,"called \`Ident::new\` with empty symbol");}
    Ident{name,span}}`);
  method("Ident","with_dummy_span","pub fn with_dummy_span(@s:Symbol)->Ident{Ident::new(@s,DUMMY_SP)}");
  method("Ident","from_str","pub fn from_str(@s:&str)->Ident{Ident::with_dummy_span(Symbol::intern(@s))}");
  method("Ident","as_str","pub fn as_str(&self)->&str{self.name.as_str()}");
  method("Ident","without_first_quote",String.raw`pub fn without_first_quote(self)->Ident{
    self.as_str().strip_prefix('\'').map_or(self,|@s|Ident::new(Symbol::intern(@s),self.span))}`);
  return descriptor.max;
}

export function internProjection(ctx:RecordIndex,owner:RecordScope,compat:string,debug:boolean,keywords:Set<string>){
  const source:Row=[];
  const values=prefill(owner,source),message=storage(owner,source);
  const max=wrappers(owner,source);
  const table=(ns:string,names:Set<string>)=>{
    const out:Row=[];
    for(const id of names){
      const b=owner.find([ns,id]),value=b?.symbolValue;
      need(b?.kind==="const"&&value!==undefined&&values.includes(value)&&id!=="__proto__","unknown predefined symbol");
      out.push(id+": Symbol.new("+values.indexOf(value)+"),");
    }
    return "export const "+ns+" = {\n"+indent(out.join("\n"))+"\n} as const;";
  };
  const ts=`import { SESSION_GLOBALS, InternStorage } from ${JSON.stringify(compat)};

const PREFILL = [
${indent(values.map(v=>JSON.stringify(v)+",").join("\n"))}
];
export const PREDEFINED_SYMBOLS_COUNT = PREFILL.length;
const DUMMY_SP = 0n;

export class Ident {
    private constructor(readonly name: Symbol, readonly span: bigint) {}
    static new(name: Symbol, span: bigint) {
${debug?'        if (name.as_u32() === sym.empty.as_u32()) throw Error("called `Ident::new` with empty symbol");\n':""}        return new Ident(name, span);
    }
    static with_dummy_span(name: Symbol) { return Ident.new(name, DUMMY_SP); }
    static from_str(string: string) { return Ident.with_dummy_span(Symbol.intern(string)); }
    without_first_quote(): Ident {
        const text = this.as_str();
        return text.startsWith("'") ? Ident.new(Symbol.intern(text.slice(1)), this.span) : this;
    }
    as_str(): string { return this.name.as_str(); }
}

function with_session_globals() {
    const session_globals = SESSION_GLOBALS.get();
    if (!(session_globals.symbol_interner instanceof Interner)) throw Error("missing symbol interner");
    return session_globals.symbol_interner;
}

class SymbolIndex {
    static from_u32(n: number) {
        if (!Number.isInteger(n) || n < 0 || n > ${max}) throw Error("assertion failed: value <= ${max}");
        return n;
    }
}

export class Symbol {
    private constructor(private readonly _0: number) {}
    static new(n: number) { return new Symbol(SymbolIndex.from_u32(n)); }
    static intern(str: string): Symbol { return with_session_globals().intern_str(str); }
    as_str(): string { return with_session_globals().get_str(this); }
    as_u32() { return this._0; }
}

export class ByteSymbol {
    private constructor(private readonly _0: number) {}
    static new(n: number) { return new ByteSymbol(SymbolIndex.from_u32(n)); }
    static intern(byte_str: Uint8Array): ByteSymbol { return with_session_globals().intern_byte_str(byte_str); }
    as_byte_str(): Uint8Array { return with_session_globals().get_byte_str(this); }
    as_u32() { return this._0; }
}

export class Interner {
    private constructor(private indices: Map<string, number>, private byte_strs: Uint8Array[]) {}
    static with_extra_symbols(extra_symbols: readonly string[]) {
        return Interner.prefill(PREFILL, extra_symbols);
    }
    static prefill(init: readonly string[], extra: readonly string[]) {
        const values = [...init, ...extra];
        const conflicting_values: Uint8Array[] = [];
        const indices = new Map<string, number>();
        const byte_strs: Uint8Array[] = [];
        for (const text of values) {
            const v = InternStorage.as_bytes(text);
            const key = InternStorage.key(v);
            if (indices.has(key)) conflicting_values.push(v);
            else {
                indices.set(key, byte_strs.length);
                byte_strs.push(v);
            }
        }
        if (conflicting_values.length !== 0) {
            throw Error(${JSON.stringify(message)} + InternStorage.debug(conflicting_values));
        }
        return new Interner(indices, byte_strs);
    }
    intern_str(str: string) { return Symbol.new(this.intern_inner(InternStorage.as_bytes(str))); }
    intern_byte_str(byte_str: Uint8Array) { return ByteSymbol.new(this.intern_inner(byte_str)); }
    private intern_inner(byte_str: Uint8Array) {
        const key = InternStorage.key(byte_str);
        const v = this.indices.get(key);
        if (v !== undefined) return v;
        const idx = this.byte_strs.length;
        this.indices.set(key, idx);
        this.byte_strs.push(new Uint8Array(byte_str));
        return idx;
    }
    get_str(symbol: Symbol) {
        const byte_str = this.get_inner(symbol.as_u32());
        return InternStorage.from_utf8(byte_str);
    }
    get_byte_str(symbol: ByteSymbol) { return new Uint8Array(this.get_inner(symbol.as_u32())); }
    private get_inner(index: number) {
        if (index >= this.byte_strs.length) throw Error("index out of bounds");
        return this.byte_strs[index];
    }
}

${table("kw",keywords)}
${table("sym",new Set(["empty"]))}
`;
  checkSimilarity(owner.id+" interner",source.join(" "),ts);
  return ctx.provide(owner,"interner",ts);
}
