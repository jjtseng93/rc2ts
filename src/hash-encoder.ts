import {inside,read} from "./choice-head";
import {definition,distinct,sections} from "./expansion-bridge";
import {hashSlots,type Slot} from "./hash-slots";
import type {Row} from "./item-syntax";
import {stableSource,compactWord} from "./stable-hasher-input";
import {signature} from "./lint-handler";
import type {RecordScope} from "./record-index";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

function grammar(t:Row){
  return {a:read(t,`pub(crate) struct @record(pub(crate) StableHasher);
    macro_rules! @methods {
      ($($@method:ident($@ty:ty);)*)=>{
        $(#[inline] fn $@method(&mut self,@value:$@ty){@value.hash(&mut self.0)})*
      }
    }
    impl Encoder for @record {
      @methods! @@primitive
    }
    impl SpanEncoder for @record {
      fn encode_span(&mut self,@span:Span){
        @span.with_parent(None).hash(&mut self.0);
      }
      @methods! @@references
    }`)};
}

// Resolve the trait contract independently of the two macro invocations.
// A default method is not a required slot and cannot be silently substituted.
function slots(owner:RecordScope,name:string,invocation:Row){
  const row=owner.source().items.get(name)?.row;
  need(row,"encoder trait");
  const body=read(row,`pub trait ${name}${name==="Encoder"?"":":Encoder"} @@body`).body;
  const required=new Map<string,string>();
  for(const item of sections(inside(body)).items){
    if(item.body.at(-1)!==";")continue;
    if(item.body[0]==="const"&&item.body.includes("="))continue;
    const m=read(item.body,"fn @method(&mut self,@param:@@@ty);");
    required.set(m.method[0],m.ty.join(""));
  }
  if(name==="SpanEncoder"){
    need(required.get("encode_span")==="Span","span encoder hook");
    required.delete("encode_span");
  }
  const result:Slot[]=[],tokens=inside(invocation);
  for(let pos=0;pos<tokens.length;){
    const end=tokens.indexOf(";",pos);
    need(end>pos,"hash encoder invocation");
    const m=read(tokens.slice(pos,end+1),"@method(@@@ty);");
    const key=m.method[0],ty=m.ty.join("");
    need(required.get(key)===ty,"hash encoder signature "+key);
    required.delete(key);
    result.push({name:key,ty:ty==="&[u8]"?"Bytes":ty});
    pos=end+1;
  }
  need(!required.size,"missing hash encoder slots");
  distinct(result.map(s=>s.ty));
  return result;
}

export function stableHashBackend(s:RecordScope){
  compactWord(stableSource(s.find(["StableHasher"])));
}

export function hashEncoder(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["Encoder","SpanEncoder","StableHasher","macro_rules","with_parent"].every(k=>tokens.includes(k)))return;
  const {a,d,notes,emit}=visitorSource(tokens,grammar);
  const ctx=resolve.recordIndex(),s=ctx.scope;
  distinct([a.record[0],a.methods[0],"Encoder","SpanEncoder","Hash","StableHasher","None","n"]);
  need(a.method[0]!==a.ty[0]&&a.value[0]!=="self"&&a.span[0]!=="self"&&a.span[0]!=="None","shadowed macro binding");
  const imports=["std::hash::Hash","rustc_data_structures::stable_hash::StableHasher","rustc_serialize::Encoder",
    ...["CrateNum","DefId","DefIndex"].map(t=>"rustc_span::def_id::"+t),
    ...["ByteSymbol","ExpnId","Span","SpanEncoder","Symbol","SyntaxContext"].map(t=>"rustc_span::"+t)];
  need(!d.modules.length&&d.uses.length===imports.length&&d.uses.every((u,i)=>
    !u.vis&&!u.glob&&!u.extern&&u.path.join("::")===imports[i]&&u.local===u.path.at(-1)),"hash encoder imports");
  const hash=s.find(["Hash"]);
  need(hash?.name==="Hash"&&hash.kind==="trait"&&hash.owner.id==="core::hash","standard Hash");
  stableHashBackend(s);
  const primitive=definition(s,"Encoder","trait","rustc_serialize::serialize");
  const references=definition(s,"SpanEncoder","trait","rustc_span");
  need(references.find(["Encoder"])?.owner.id===primitive.id,"encoder supertrait");
  const numbers=slots(primitive,"Encoder",a.primitive),borrowed=slots(references,"SpanEncoder",a.references);
  const span=definition(s,"Span","struct","rustc_span::span_encoding");
  signature(span,"pub fn with_parent(self,parent:Option<LocalDefId>)->Span");
  need(numbers.every(t=>/^(?:[ui](?:8|16|32|64|128|size)|Bytes)$/.test(t.ty)),"hash primitive");
  for(const {ty} of borrowed){
    const def=s.find([ty]),decl=references.find([ty]);
    need(def?.kind==="struct"&&def.name===ty&&def.owner.id.startsWith("rustc_span::")&&
      def.owner.id===decl?.owner.id&&def.name===decl.name,"encoder operand "+ty);
  }
  ctx.provide(s,"api",hashSlots(numbers,borrowed));
  const api=ctx.relative(s,"api");
  const witnesses=(slots:Slot[],pad:string,numeric=false)=>slots.map(({name,ty})=>
    `${pad}${name}:(${numeric?"n.":""}${ty}),`).join("\n");
  return emit`import {Hash, StableHasher, Encoder as Encode, SpanEncoder as SpanEncode, CrateNum, DefId, DefIndex,
    ByteSymbol, ExpnId, Span, Symbol, SyntaxContext, n, None} from "${api}"
${notes(0,"struct","record")}export class @record {
    constructor(readonly _0:StableHasher){}
}
${notes(0,"macro_rules","!","methods")}const @methods=Hash.methods(function(self,@value){
    @value.hash(self._0)
})
${notes(0,"impl","Encoder")}export const Encoder:Encode<@record>=@methods.emit({
${witnesses(numbers,"    ",true)}
})
${notes(0,"impl","SpanEncoder")}export const SpanEncoder:SpanEncode<@record>={
    encode_span(self,@span:Span){
${notes(8,"span",".","with_parent")}        @span.with_parent(None).hash(self._0)
    },
    ...@methods.span({
${witnesses(borrowed,"        ")}
    })
}
${notes(0)}`;
}
