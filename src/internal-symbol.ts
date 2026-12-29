import {parts as split} from "./fragment";
// Internal names use a small part of the v0 printer. Reject any extra
// prefix writes, path components or state mutations in those methods.
import {bind,read,inside} from "./choice-head";
import {find,same} from "./query-contract";
import {definition} from "./expansion-bridge";
import type {RecordIndex,RecordScope} from "./record-index";
import {members} from "./receiver-types";
import {parts} from "./item-syntax";
import {signature} from "./lint-handler";
import {source,requireCode} from "./jit-lanes";
import {need} from "./traversal-model";
import {stringToken} from "./record-code";
import {rustTokens} from "./rust";
import {checkSimilarity} from "./similarity";

function tyInputs(ctx:RecordIndex,s:RecordScope,hash:string){
  const owner=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  same(ctx.scope,"TyCtxt",find(s,"TyCtxt"));
  signature(owner,"pub fn lang_items(self)->&'tcx rustc_attr_ir::lang_items::LanguageItems");
  signature(owner,"pub fn stable_crate_id(self,crate_num:CrateNum)->StableCrateId");
  const ids=definition(s,"DefId","struct","rustc_span::def_id");
  signature(ids,"pub fn as_hash(self)->Hash64");
  signature(ids,"pub krate:CrateNum,");
  signature(s,"struct BinderLevel{lifetime_depths:Range<u32>,}");
  const items=find(owner,"rustc_attr_ir::lang_items::LanguageItems").owner;
  signature(items,"Sized,sym::sized,sized_trait,Target::Trait,GenericRequirement::Exact(0);");
  definition(s,"Ty","struct","rustc_middle::ty");
  definition(s,"ty::GenericArgs","struct","rustc_middle::ty::generic_args");
  definition(s,"ty::Const","type","rustc_middle::ty::consts");
  // Nothing is inserted in the caches when printing an internal name.
  ctx.provide(s,"api",`import type {Hash64} from "${hash}";
export interface TyCtxt {
    lang_items(): {sized_trait(): {expect(message:string): Pick<DefId,"krate">}};
    stable_crate_id(krate:number): {as_hash():Hash64};
}
export interface BinderLevel {lifetime_depths:{start:number,end:number}}
export interface DefId {krate:number,index:number}
declare const key:unique symbol;
export type Ty = {readonly [key]:"Ty"};
export namespace ty {
    export type GenericArgs = {readonly [key]:"GenericArgs"};
    export type Const = {readonly [key]:"Const"};
}
`);
}

function literal(t:readonly string[]){
  const value=stringToken(t[0]);
  need(t.length===1&&value!==undefined,"symbol literal");
  return JSON.stringify(value);
}

export function internalSymbol(ctx:RecordIndex,s=definition(ctx.scope,"mangle_internal_symbol","fn","rustc_symbol_mangling::v0")){
  const radix=definition(s,"ToBaseN","trait","rustc_data_structures::base_n");
  const hash=definition(s,"Hash64","struct","rustc_hashes");
  const r=ctx.load(radix),h=ctx.load(hash);
  need(r?.includes("export class U64 extends ToBaseN")&&r.includes("export const {deref}")&&
    h?.includes("export const Hash64")&&h.includes("as_u64(self)"),"translated base_n and hash operations");
  const radixSpec=ctx.link(radix),hashSpec=ctx.link(hash);
  const ext=s.find(["punycode","encode"]);
  need(ext?.kind==="fn"&&ext.owner.registry==="punycode-0.4.1","locked punycode import");
  requireCode(source(ext.owner),"pub fn encode(input:&str)->Result<String,()>");
  need(s.find(["bug"])?.owner.id==="rustc_span::macros"&&s.find(["FxHashMap"])?.owner.registry?.startsWith("rustc-hash-"),"symbol imports");
  tyInputs(ctx,s,hashSpec);
  const {items,uses,implementations}=s.source();
  const use=[
    "use std::fmt::Write;","use rustc_data_structures::base_n::ToBaseN;","use rustc_data_structures::fx::FxHashMap;",
    "use rustc_hashes::Hash64;","use rustc_hir::def_id::DefId;","use rustc_middle::ty::print::PrintError;",
    "use rustc_middle::ty::{self,Ty,TyCtxt};","use rustc_span::bug;",
  ];
  for(const syntax of use){
    const t=rustTokens(syntax),end=t.lastIndexOf("::"),names=t[end+1]==="{"?parts(t.slice(end+2,-2)).flat():[t[end+1]];
    need(uses.some(row=>row.slice(0,end+1).join("")===t.slice(0,end+1).join("")&&names.every(n=>row.includes(n))),syntax);
  }
  function item(name:string){
    const d=items.get(name);
    need(d&&!d.attrs.length,"symbol component "+name);
    return d.row;
  }
  const print=item("mangle_internal_symbol");
  const a=read(print,`pub fn mangle_internal_symbol<'tcx>(tcx:TyCtxt<'tcx>,item_name:&str)->String{
    match item_name @@exceptions
    let prefix=@@prefix;
    let mut p:V0SymbolMangler<'_> =V0SymbolMangler{
      tcx,start_offset:prefix.len(),is_exportable:false,paths:FxHashMap::default(),types:FxHashMap::default(),
      consts:FxHashMap::default(),binders:vec![],out:String::from(prefix),
    };
    p.path_append_ns(|p|{
      p.push(@@tag);
      p.push_disambiguator_fixed_len({
        let core=tcx.lang_items().sized_trait().expect(@@missing).krate;
        tcx.stable_crate_id(core).as_hash()
      });
      p.push_ident(@@root);
      Ok(())
    },'v',0,item_name,).unwrap();
    std::mem::take(&mut p.out)
  }`);
  const branches=parts(inside(a.exceptions));
  read(branches.pop()??[],"_=>{}");
  const exceptions=branches.map(t=>{
    const x=read(t,"@@@keys => return item_name.to_owned()");
    return split([...x.keys],"|").map(k=>"case "+literal(k)+":").join(" ")+" return item_name;";
  }).join("\n        ");
  const record=item("V0SymbolMangler");
  read(record,`struct V0SymbolMangler<'tcx>{
    tcx:TyCtxt<'tcx>,binders:Vec<BinderLevel>,out:String,is_exportable:bool,start_offset:usize,
    paths:FxHashMap<(DefId,ty::GenericArgs<'tcx>),usize>,types:FxHashMap<Ty<'tcx>,usize>,consts:FxHashMap<ty::Const<'tcx>,usize>,
  }`);
  const body=implementations.map(d=>bind(d.row,"impl<'tcx>V0SymbolMangler<'tcx> @@block")).find(x=>x)?.block;
  need(body,"printer implementation");
  const methods=[...members(body,0)];
  const rows:string[][]=[];
  function method(name:string,syntax:string){
    const m=methods.find(d=>d.row[d.start+1]===name);
    need(m,"printer method "+name);
    rows.push([...m.row]);
    return read(m.row,"fn "+name+syntax);
  }
  method("push","(&mut self,s:&str){self.out.push_str(s);}");
  method("push_integer_62","(&mut self,x:u64){push_integer_62(x,&mut self.out)}");
  method("push_opt_integer_62","(&mut self,tag:&str,x:u64){if let Some(x)=x.checked_sub(1){self.push(tag);self.push_integer_62(x);}}");
  const dis=method("push_disambiguator","(&mut self,dis:u64){self.push_opt_integer_62(@@tag,dis);}");
  const fixed=method("push_disambiguator_fixed_len",`(&mut self,dis:Hash64){
    let x=dis.as_u64();
    if let Some(x)=x.checked_sub(1){
      self.push(@@tag);
      if let Some(x)=x.checked_sub(1){self.out.push_str(&x.to_base_fixed_len(62));}
      self.out.push('_');
    }
  }`);
  method("push_ident","(&mut self,ident:&str){push_ident(ident,&mut self.out)}");
  const path=method("path_append_ns",`(&mut self,print_prefix:impl FnOnce(&mut Self)->Result<(),PrintError>,
      ns:char,disambiguator:u64,name:&str,)->Result<(),PrintError>{
    self.push(@@tag);self.out.push(ns);print_prefix(self)?;self.push_disambiguator(disambiguator);self.push_ident(name);Ok(())
  }`);
  const integer=item("push_integer_62"),encoder=item("encode_integer_62"),ident=item("push_ident");
  read(encoder,`pub(crate) fn encode_integer_62(x:u64)->String{
      let mut output=String::new(); push_integer_62(x,&mut output); output
  }`);
  read(integer,`pub(crate) fn push_integer_62(x:u64,output:&mut String){
      if let Some(x)=x.checked_sub(1){output.push_str(&x.to_base(62));} output.push('_');
  }`);
  read(ident,`pub(crate) fn push_ident(ident:&str,output:&mut String){
    let mut use_punycode=false;
    for b in ident.bytes(){match b{
      b'_'|b'a'..=b'z'|b'A'..=b'Z'|b'0'..=b'9'=>{}
      0x80..=0xff=>use_punycode=true,
      _=>bug!("symbol_names: bad byte {} in ident {:?}",b,ident),
    }}
    let punycode_string;
    let ident=if use_punycode{
      output.push('u');
      let mut punycode_bytes=match punycode::encode(ident){
        Ok(s)=>s.into_bytes(),
        Err(())=>bug!("symbol_names: punycode encoding failed for ident {:?}",ident),
      };
      if let Some(c)=punycode_bytes.iter_mut().rfind(|&&mut c|c==b'-'){*c=b'_';}
      punycode_string=String::from_utf8(punycode_bytes).unwrap();
      &punycode_string
    }else{ident};
    let _=write!(output,"{}",ident.len());
    if let Some('_'|'0'..='9')=ident.chars().next(){output.push('_');}
    output.push_str(ident);
  }`);
  const rs=[...use,print.join(" "),record.join(" "),"impl<'tcx>V0SymbolMangler<'tcx>{",
    ...rows.map(x=>x.join(" ")),"}",integer.join(" "),encoder.join(" "),ident.join(" ")].join("\n");
  const ts=`import {U64, deref} from "${radixSpec}";
import {Hash64} from "${hashSpec}";
import {FxHashMap, str, u64, bool, usize, char, String, bug, punycode, Vec} from "@rc2ts/mangle";
import type {BinderLevel, DefId, ty, Ty, TyCtxt} from "./v0.api";

export function mangle_internal_symbol(tcx: TyCtxt, item_name: str): string {
    switch(item_name) {
        ${exceptions}
    }
    const prefix = ${literal(a.prefix)};
    const p: V0SymbolMangler = new V0SymbolMangler({
        tcx,
        start_offset: prefix.length,
        is_exportable: false,
        paths: FxHashMap.default(),
        types: FxHashMap.default(),
        consts: FxHashMap.default(),
        binders: [],
        out: String.from(prefix),
    });
    p.path_append_ns(p => {
        p.push(${literal(a.tag)});
        const core = tcx.lang_items().sized_trait().expect(${literal(a.missing)}).krate;
        p.push_disambiguator_fixed_len(tcx.stable_crate_id(core).as_hash());
        p.push_ident(${literal(a.root)});
    }, "v", 0n, item_name);
    return p.out.value;
}

class V0SymbolMangler {
    constructor(readonly fields: {tcx: TyCtxt,binders:Vec<BinderLevel>,out:String,is_exportable:bool,start_offset:usize,paths:FxHashMap<[DefId,ty.GenericArgs],usize>,types:FxHashMap<Ty,usize>,consts:FxHashMap<ty.Const,usize>}){}
    get out(){return this.fields.out;}
    push(s: str){this.out.push_str(s);}
    push_integer_62(x: u64){push_integer_62(x,this.out);}
    push_opt_integer_62(tag: str,x:u64){
        if(x>0n){
            this.push(tag);
            this.push_integer_62(x-1n);
        }
    }
    push_disambiguator(dis:u64){this.push_opt_integer_62(${literal(dis.tag)},dis);}
    push_disambiguator_fixed_len(dis:Hash64){
        let x = BigInt(Hash64.as_u64(dis));
        if (x>0n){
            x-=1n;
            this.push(${literal(fixed.tag)});
            if(x>0n){
                this.out.push_str(deref(new U64(x-1n).to_base_fixed_len(62)));
            }
            this.out.push("_");
        }
    }
    push_ident(ident:str){push_ident(ident,this.out);}
    path_append_ns(
        print_prefix:(p:V0SymbolMangler)=>void,
        ns:char,disambiguator:u64,name:str
    ){
        this.push(${literal(path.tag)});
        this.out.push(ns);
        print_prefix(this);
        this.push_disambiguator(disambiguator);
        this.push_ident(name);
    }
}
function push_integer_62(x:u64,output:String){
    if(x>0n){
        output.push_str(deref(new U64(x-1n).to_base(62)));
    }
    output.push("_");
}
export function encode_integer_62(x:u64):string{
    let output=String.from("");
    push_integer_62(x,output);
    return output.value;
}

export function push_ident(ident:str,output:String){
    let use_punycode = false;
    for(const b of ident){
        if(b==='_'||'a'<=b&&b<='z'||'A'<=b&&b<='Z'||'0'<=b&&b<='9')continue;
        if(b>="\\x80")use_punycode=true;
        else bug("symbol_names: bad byte {} in ident {:?}", b.charCodeAt(0), ident);
    }
    let punycode_string;
    if (use_punycode){
        output.push("u");
        const punycode_bytes=punycode.encode(ident)?.into_bytes();
        if(punycode_bytes===undefined)bug("symbol_names: punycode encoding failed for ident {:?}", ident);
        const c=punycode_bytes.rfind(45);
        if(c>=0) punycode_bytes.set(c,95);
        punycode_string=String.from_utf8(punycode_bytes).unwrap();
        ident=punycode_string;
    }
    output.write("{}", str(ident).len());
    if(/^[_0-9]/.test(ident)){
        output.push("_");
    }
    output.push_str(ident);
}
`;
  checkSimilarity(s.id,rs,ts);
  return ctx.provide(s,"internal",ts);
}
