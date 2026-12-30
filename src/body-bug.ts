import {groupEnd,rustTokens} from "./rust";
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import {ident,never,value,type Value} from "./body-values";
import {parts,type Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {signature} from "./lint-handler";
import type {StandardBindings} from "./body-standard-bindings";
import type {Path} from "./body-syntax";
import type {RecordScope} from "./record-index";
import type {Use} from "./use";

function prove(scope:RecordScope){
  const owner=scope.find(["AtomicRef"]);
  ensure(owner?.owner.id==="rustc_data_structures::atomic_ref"&&owner.kind==="struct"&&owner.name==="AtomicRef"&&
    scope.find(["Location"])?.external==="core::panic::location::Location"&&
    scope.find(["panic_any"])?.external==="std::panic::panic_any"&&
    scope.find(["fmt","Arguments"])?.external==="core::fmt::Arguments"&&scope.prelude("None")&&
    ["ExplicitBug","EMIT_BUG_DIAGNOSTIC","bug_impl","default_emit_bug_diagnostic"].every(name=>
      scope.find([name])?.owner===scope),
    "missing bug diagnostic inputs");
  signature(scope,`pub macro bug {
    ()=>(bug!("impossible case reached")),
    ($($arg:tt)+)=>($crate::macros::bug_impl(None,std::format_args!($($arg)+),Location::caller())),
  }`);
  signature(scope,`pub fn bug_impl(span:Option<Span>,args:fmt::Arguments<'_>,location:&'static Location<'static>,)->!{
    let emitted=(*EMIT_BUG_DIAGNOSTIC)(span,args,location);
    if emitted {panic_any(ExplicitBug);} else {panic_any(format!("{args}"));}
  }`);
  signature(scope,"pub struct ExplicitBug;");
  signature(scope,`pub static EMIT_BUG_DIAGNOSTIC:AtomicRef<
    fn(Option<Span>,fmt::Arguments<'_>,&'static Location<'static>)->bool,
  > = AtomicRef::new(&(default_emit_bug_diagnostic as _));`);
  signature(scope,`fn default_emit_bug_diagnostic(
    _:Option<Span>,_args:fmt::Arguments<'_>,_location:&'static Location<'static>,
  )->bool{false}`);
  signature(owner.owner,`pub const fn new(initial:&'static T)->AtomicRef<T>{
    AtomicRef(AtomicPtr::new(initial as *const T as *mut T),PhantomData)
  }`);
  signature(owner.owner,`fn deref(&self)->&Self::Target{
    unsafe{&*self.0.load(Ordering::SeqCst)}
  }`);
  signature(owner.owner,`pub fn swap(&self,new:&'static T)->&'static T{
    unsafe{&*self.0.swap(new as *const T as *mut T,Ordering::SeqCst)}
  }`);
}

export class BugCalls{
  private binding?:{key:string;name:string;owner:RecordScope};
  source?:string;
  constructor(private readonly space:StandardBindings){}
  register(u:Use){
    const scope=this.space.ctx.scope;
    if(u.vis||u.glob||u.extern||u.local==="_"||u.path.at(-1)!=="bug")return false;
    const m=scope.macro(u.path);
    if(m?.owner.id!=="rustc_span::macros"||m.name!=="bug")return false;
    const b=scope.find(u.path);
    ensure(b?.kind==="macro"&&b.owner===m.owner&&sameBinding(scope.find([u.local]),b)&&!this.binding&&
      !this.space.local.has(u.local)&&scope.macro([u.local])?.owner===b.owner,"ambiguous bug macro import");
    prove(b.owner);
    this.binding={key:u.local,name:ident(u.local),owner:b.owner};
    return true;
  }
  publish(){
    const b=this.binding;
    if(b)return 'import { bug'+(b.name==="bug"?"":" as "+b.name)+' } from "@rc2ts/bug";';
  }
  call(path:Path,input:Row,locals:ReadonlyMap<string,Value>){
    const b=this.binding;
    if(!b||path.segments.join("::")!==b.key)return;
    const {scope,sourcePath}=this.space.ctx,source=this.source;
    ensure(!path.qualifier&&!path.args.some(a=>a.length)&&scope.macro(path.segments)?.owner===b.owner&&
      source&&sourcePath,"unverified bug macro source");
    const args=parts(input,true);
    const pattern=args.length===1&&args[0].length===1?stringToken(args[0][0]):undefined;
    ensure(pattern!==undefined,"expected captured diagnostic message");
    const argsTs=this.space.debugValues.captures(pattern,locals);
    // Matching the complete invocation gives the original call site. Never
    // guess for duplicate invocations, cfg expansion or synthetic bodies.
    const offsets:number[]=[],t=rustTokens(source,false,offsets);
    let position:number|undefined;
    for(let i=0;i<t.length;i++){
      if(t[i]!==b.key||t[i+1]!=="!"||t[i+2]!=="("||groupEnd(t,i+2)!==i+input.length+4||
          !input.every((v,j)=>t[i+3+j]===v))continue;
      ensure(position===undefined,"ambiguous diagnostic call site");
      position=offsets[i];
    }
    ensure(position!==undefined,"missing diagnostic call site");
    const before=source.slice(0,position).replace(/^\uFEFF/,""),lines=before.split("\n");
    return value(never,b.name+"("+JSON.stringify(pattern)+", ["+argsTs.join(", ")+"], "+JSON.stringify(sourcePath)+", "+lines.length+", "+(Array.from(lines.at(-1)!).length+1)+")");
  }
}
