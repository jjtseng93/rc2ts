// A private specialization of a synchronous default-scoped callback.
// Only the symbol interner is observable inside the verified test closure.
// The optional indexed store shares its session with its own checked symbol API.
// Neither specialization exposes hygiene, source maps or nested sessions.
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {ensure,variable} from "./sequence-expr";

export function textSession(ctx:RecordIndex,id:string,compat:string,path:Row=["crate",id],guard=false,interner?:{from:string;owner:RecordScope}){
  const b=ctx.scope.find(path);ensure(b&&b.kind==="fn"&&b.name===id&&b.owner.local);
  const scope=b.owner,{items,uses,tokens,implementations}=scope.source(),d=items.get(id);
  ensure(d&&scope.prelude("FnOnce")&&scope.prelude("None")&&scope.prelude("Option")&&scope.prelude("assert"));
  const entry=shape(d.row,"pub fn @id<@r>(@f:impl FnOnce()->@r)->@r{@create(@mod::@default,&[],None,@f)}",{id});
  ensure(entry);
  const creator=items.get(entry.create);
  ensure(creator);
  const at=creator.row.findIndex(t=>t.startsWith('"'));ensure(at>=0);
  const message=stringToken(creator.row[at]);
  ensure(message!==undefined);
  const source=creator.row.slice();source[at]="message";
  const h=shape(source,`pub fn @create<@r>(
    @edition:@Edition,@extra:&[&'static str],@sm:Option<@Inputs>,@f:impl FnOnce()->@r,
  )->@r{
    assert!(!@tls.is_set(),message);
    let @globals=@Globals::new(@edition,@extra,@sm);
    @tls.set(&@globals,@f)
  }`,{create:entry.create});
  ensure(h);
  const declaration=scope.find([h.Edition]),def=scope.find([entry.mod,entry.default]);
  ensure(declaration?.kind==="enum"&&def?.kind==="const"&&def.owner===declaration.owner&&def.name===entry.default&&
    sameBinding(scope.find([entry.mod,h.Edition]),declaration)&&scope.find([h.Inputs])?.kind==="struct"&&
    scope.find([h.Globals])?.owner===scope&&scope.find([h.Globals])?.kind==="struct");
  const importRow=uses.find(u=>shape(u,"use @mod::@type;",{mod:entry.mod,type:h.Edition}));
  ensure(importRow);
  const provider=ctx.load(declaration.owner);
  ensure(provider?.includes("export enum "+h.Edition+" ")&&provider.includes("export const "+entry.default+":"));
  const tlsRule="scoped_tls :: scoped_thread_local ! ( static "+h.tls+" : "+h.Globals+" ) ;";
  ensure(tokens.join(" ").includes(tlsRule));
  const macro=scope.find(["scoped_tls","scoped_thread_local"]);
  ensure(macro?.external==="scoped_tls::scoped_thread_local"||macro?.owner.registry&&macro.owner.id==="scoped_tls"&&macro.name==="scoped_thread_local");
  const init=implementations.map(v=>shape(v.row,`impl @Globals{
    pub fn new(@ed:@Edition,@symbols:&[&'static str],@input:Option<@Inputs>,)->@Globals{
      @Globals{symbol_interner:@symbol::@Interner::with_extra_symbols(@symbols),
      span_interner:@Lock::new(@spans::@SpanInterner::default()),metavar_spans:Default::default(),
      hygiene_data:@Lock::new(@hygiene::@HygieneData::new(@ed)),
      source_map:@input.map(|@args|@Arc::new(@SourceMap::with_inputs(@args))),}
    }
  }`,{Globals:h.Globals,Edition:h.Edition,Inputs:h.Inputs})).find(Boolean);
  ensure(init);
  if(interner){
    const storage=scope.find([init.symbol,init.Interner]);
    ensure(storage?.owner===interner.owner&&storage.kind==="struct"&&storage.name==="Interner");
  }
  const names=[h.edition,h.extra,h.sm,h.f,h.globals];
  ensure(new Set(names).size===names.length);
  for(const x of [...names,...Object.values(entry),h.r,h.create,h.tls,h.Globals,h.Edition])variable(x);
  const bind=(native:string,local:string)=>native===local?local:native+" as "+local;
  const spec=ctx.link(declaration.owner,declaration.owner.id.replaceAll("::","/"));
  // A closure that spans the whole caller can instead be represented by
  // lexical resource management. One disposal per invocation preserves
  // the unwind boundary and avoids an indirect call at the TLS boundary.
  const suffix=(r:string)=>guard?"":"<"+r+">";
  const code:Row=[
    "import { assert, None, "+bind("SESSION_GLOBALS",h.tls)+", "+bind("SessionGlobals",h.Globals)+" } from "+JSON.stringify(compat)+";",
    ...(interner?['import { Interner } from '+JSON.stringify(interner.from)+';']:[]),
    "import * as "+entry.mod+" from "+JSON.stringify(spec)+";","",
    (guard?"export ":"")+"function "+h.create+suffix(h.r)+"(",
    "    "+h.edition+": "+entry.mod+"."+h.Edition+",",
    "    "+h.extra+": readonly string[],",
    "    "+h.sm+": null,",
    ...(guard?[]:["    "+h.f+": () => "+h.r+","]),
    guard?") {":"): "+h.r+" {",
    "    assert(!"+h.tls+".is_set(), "+JSON.stringify(message)+");",
    "    const "+h.globals+" = "+h.Globals+".new("+h.edition+", "+h.extra+", "+h.sm+(interner?", Interner":"")+");",
    guard?"    return "+h.tls+".enter("+h.globals+");":"    return "+h.tls+".set("+h.globals+", "+h.f+");","}","",
    guard?"export function "+entry.id+"() {":"export function "+entry.id+"<"+entry.r+">("+entry.f+": () => "+entry.r+"): "+entry.r+" {",
    "    return "+h.create+"("+entry.mod+"."+entry.default+", [], None"+(guard?"":", "+entry.f)+");","}","",
  ];
  const ts=code.join("\n");
  checkSimilarity(scope.id+" text session",[...importRow,...creator.row,...d.row].join(" "),ts);
  return ctx.provide(scope,interner?"session-intern":guard?"session-scope":"session",ts);
}
