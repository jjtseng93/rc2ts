import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {structure} from "./record-fields";
import type {RecordBinding,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {ensure} from "./sequence-expr";
import type {Use} from "./use";

export function optionInputs(scope:RecordScope,uses:Use[],suite=false){
  const resolved=new Map<string,RecordBinding>();
  for(const u of uses){
    const b=scope.find([u.local]);
    ensure(!u.vis&&!u.glob&&!u.extern&&b&&b.name===u.local&&sameBinding(scope.find(u.path),b));
    ensure(!resolved.has(u.local));resolved.set(u.local,b);
  }
  function record(name:string){
    const b=resolved.get(name);
    ensure(b&&b.kind==="struct"&&b.owner.local);
    return b;
  }
  ensure(resolved.size===4&&resolved.get("PathBuf")?.external==="std::path::PathBuf");
  const dcx=record("EarlyDiagCtxt"),opts=record("UnstableOptions");
  function contains(b:RecordBinding,seq:string){
    return b.owner.source().tokens.join(" ").includes(seq);
  }
  ensure(contains(dcx,"pub struct EarlyDiagCtxt { dcx : DiagCtxt , }")&&
    contains(dcx,"pub fn new ( output : ErrorOutputType ) -> Self { let emitter = mk_emitter ( output ) ; Self { dcx : DiagCtxt :: new ( emitter ) } }")&&
    contains(dcx,"pub fn early_struct_fatal ( & self , msg : impl Into < DiagMessage > ) -> Diag < ' _ > { self . dcx . handle ( ) . struct_fatal ( msg ) }"));
  const input=opts.expandedRecord;
  ensure(input&&structure(input)?.get("namespaced_crates")?.type.join("")==="bool"&&opts.owner.source().calls.some(call=>
    call.row[3]===opts.name&&call.row.join(" ").includes("namespaced_crates : bool = ( false , parse_bool , [ TRACKED ] ,")));
  if(!suite){
    const diag=record("Diag");
    ensure(contains(diag,"pub fn help ( & mut self , msg : impl Into < DiagMessage > ) -> & mut Self { self . sub ( Sublevel :: Help , msg , MultiSpan :: new ( ) ) ; self }")&&
      contains(diag,"pub fn cancel ( mut self ) { self . diag = None ; drop ( self ) ; }"));
  }
  return resolved;
}

export function splitHeader(fn:Row){
  const start=fn.indexOf("{");
  const h=shape(fn.slice(0,start),`fn @id<'@r>(
    @dcx:&'@r EarlyDiagCtxt,@opts:&UnstableOptions,@arg:&str,
  )->Result<@record,Diag<'@r>>`);
  ensure(h&&new Set([h.id,h.dcx,h.opts,h.arg,h.record]).size===5);
  return h;
}
