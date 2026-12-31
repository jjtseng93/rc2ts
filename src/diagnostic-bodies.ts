// Mixed modules keep their handwritten bodies in the same translation
// unit. Only the procedural derives and the checked inputs are projected.
import {implementationItems} from "./associated-impl-syntax";
import type {BlockItems} from "./body-block-items";
import {bodyDeclaration,type FnItem,type Item,type ImplItem,type StructItem} from "./body-declarations";
import {BodyEmitter} from "./body-emitter";
import {parseBodyType} from "./body-type";
import {ident,term,variables,type Signature,type Term,type Variables} from "./body-values";
import {DiagnosticExpressions} from "./diagnostic-body-expressions";
import {diagnosticDispatch,sessionInputs} from "./diagnostic-body-inputs";
import {DiagnosticBindings} from "./diagnostic-body-types";
import {diagnosticPayloads} from "./diagnostic-reports";
import {definition} from "./expansion-bridge";
import {attributeComment,metadataAttribute} from "./item-attributes";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {indent} from "./record-code";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {Use} from "./use";

const comment=(a:Row)=>attributeComment(["#","[",...a,"]"]);
const exported=(d:Item)=>d.vis?"export ":"";
class DiagnosticEmitter extends BodyEmitter{
  constructor(items:Item[],ctx:RecordIndex,readonly inputs:DiagnosticBindings){
    super(items,ctx,{},inputs);
    for(const item of items){
      if(item.kind==="fn"){
        need(!item.receiver&&!inputs.functions.has(item.name)&&!inputs.local.has(item.name),"invalid function "+item.name);
        inputs.functions.set(item.name,inputs.signature(item));
      }else if(item.kind==="impl")this.methods(item);
    }
  }
  private methods(item:ImplItem){
    const s=this.inputs,vars=variables(item),on=s.resolve(item.self,vars),name=on.name;
    need(!item.negative&&!item.modifiers.length&&!item.vis&&!item.predicates.length&&item.items.length&&
      item.attrs.every(a=>metadataAttribute(a))&&item.self.row.length===1&&on.def?.kind==="struct"&&
      on.def.form==="struct"&&!on.def.params.length&&!on.borrow&&!s.methodsOn.has(name),"unsupported diagnostic impl");
    vars.set("Self",on);
    const group=new Map<string,Signature>();
    const region=item.params[0]?.name??"_";
    if(item.trait){
      need(item.trait.row.join("")==="Diagnostic<'"+region+">"&&
        (!item.params.length||item.params.length===1&&item.params[0].kind==="lifetime"&&!item.params[0].bounds.length)&&
        item.items.length===1&&!s.model.records.has(name),
        "unverified diagnostic trait");
      const owner=definition(this.ctx.scope,"Diagnostic","trait","rustc_errors::diagnostic");
      signature(owner,"#[track_caller] fn into_diag(self,dcx:DiagCtxtHandle<'a>,level:Level)->Diag<'a>;");
      s.manual.add(name);
    }else need(!item.params.length&&s.model.records.has(name),"unverified inherent impl");
    for(const f of item.items){
      need(f.kind==="fn"&&!group.has(f.name)&&/^[a-zA-Z_]\w*$/.test(f.name)&&f.name!=="constructor","invalid diagnostic method");
      const sig=s.signature(f,vars);
      if(item.trait){
        need(f.name==="into_diag"&&f.receiver?.kind==="owned"&&!f.receiver.type&&!f.vis&&
          f.args.map(a=>a.type.row.join("")).join(",")==="DiagCtxtHandle<'"+region+">,Level"&&
          f.result?.row.join("")==="Diag<'"+region+">",
          "invalid Diagnostic::into_diag signature");
        // The attribute on the trait declaration applies to every impl.
        s.tracked.add(f);
      }else need(!f.receiver,"instance method on a derived structural payload");
      group.set(f.name,sig);
    }
    s.classes.add(name);
    s.methodsOn.set(name,group);
  }
  protected override expressions(vars:Variables,result:Term){return new DiagnosticExpressions(this.inputs,vars,result);}
  protected override callable(sig:Signature,on?:Term,outer?:{params:Row;head?:string},items?:BlockItems,local?:string){
    const {fn}=sig;
    if(this.inputs.tracked.has(fn)){
      const declaration:FnItem={...fn,args:[...fn.args,{attrs:[],type:parseBodyType(["Loc"]),
        pattern:{kind:"binding",name:"$at",byRef:false,mutable:false,at:0,end:1}}]};
      sig={...sig,fn:declaration,args:[...sig.args,term("Loc")]};
    }
    return super.callable(sig,on,outer,items,local);
  }
  private payload(d:StructItem){
    const s=this.inputs,methods=s.methodsOn.get(d.name),model=s.model.records.get(d.name);
    need(methods&&d.form==="struct"&&!d.params.length&&!d.predicates.length&&!d.modifiers.length&&
      (model||!d.attrs.length),"unverified diagnostic payload "+d.name);
    const on={...term(d.name),def:d},params=d.fields.map(f=>{
      need(!f.attrs.length&&!f.default&&f.name!=="constructor"&&f.name===ident(f.name),"invalid field "+f.name);
      return "readonly "+f.name+": "+s.spelling(s.field(on,f.name).type);
    });
    const body=[(d.fields.some(f=>!f.vis)?"private ":"")+"constructor("+params.join(", ")+") {}"];
    for(const sig of methods.values())body.push(...sig.fn.attrs.map(comment),this.callable(sig,on));
    return [...d.attrs.map(comment),exported(d)+"class "+d.name+" {",indent(body.join("\n")),"}"].join("\n");
  }
  render(d:Item){
    if(d.kind==="fn")return [...d.attrs.map(comment),this.callable(this.inputs.functions.get(d.name)!)].join("\n");
    if(d.kind==="impl")return d.attrs.map(comment).join("\n");
    need(d.kind==="struct"||d.kind==="enum","unexpected diagnostic item");
    if(d.kind==="struct"&&this.inputs.classes.has(d.name))return this.payload(d);
    const b=this.inputs.model.records.get(d.name);
    need(b&&b.kind===d.kind,"unexpected diagnostic declaration "+d.name);
    return b.declaration;
  }
}

function checkImports(space:DiagnosticBindings,uses:Use[],payloads:ReturnType<typeof diagnosticPayloads>){
  const required=new Set<string>(payloads.sources.values());
  for(const name of payloads.derives)required.add("rustc_macros::"+name);
  if(space.manual.size)required.add("rustc_errors::Diagnostic");
  if(space.keys.size)required.add("rustc_errors::StashKey");
  if(space.featureNames.size)required.add("rustc_span::sym");
  if(space.codes.size)required.add("rustc_errors::codes");
  if(space.sessionImports.has("find_feature_issue"))required.add("rustc_feature::find_feature_issue");
  for(const name of space.lints)required.add("crate::lint::builtin::"+name);
  for(const name of ["Span","Ident","Symbol"])
    if(payloads.inputs.has(name)||space.resolved.has(name))required.add("rustc_span::"+name);
  for(const name of space.resolved){
    if(name==="Span"||name==="Symbol")continue;
    const prefix=name==="Session"?"crate":name==="ParseSess"?"crate::parse":
      name==="GateIssue"?"rustc_feature":name==="LitError"?"rustc_ast::util::literal":"rustc_errors";
    required.add(prefix+"::"+name);
  }
  for(const u of uses){
    const path=u.path.join("::");
    need(!u.vis&&!u.renamed&&!u.selfImport&&u.glob===(path==="rustc_errors::codes")&&
      (u.glob||u.local===u.path.at(-1))&&required.delete(path),"invalid diagnostic import "+path);
    if(u.glob){
      const row=space.ctx.scope.source().uses.find(a=>a.join("")==="use"+path+"::*;");
      need(row,"missing indexed glob "+path);
      space.register({kind:"use",vis:"",attrs:[],start:0,row,uses:[u],modifiers:[],notes:[]});
    }
  }
  need(!required.size,"missing diagnostic imports "+[...required].join(", "));
}

export function diagnosticBodies(ctx:RecordIndex,source:string,tokens:Row){
  const module=implementationItems(tokens,["struct","enum","impl","fn"],false);
  if(!module?.items.some(e=>e.kind==="fn"||e.kind==="impl"))return;
  const rows=module.items.filter(({d,kind})=>(kind==="struct"||kind==="enum")&&d.attrs[0]?.[0]==="derive").map(e=>e.d);
  if(!rows.some(d=>d.attrs[0].some(a=>a==="Diagnostic"||a==="Subdiagnostic")))return;
  const payloads=diagnosticPayloads(ctx,rows,{allowPrivate:true});
  const items=module.items.map(e=>bodyDeclaration(e.d));
  const inputs=new DiagnosticBindings(ctx,items,source,payloads.model);
  const emitter=new DiagnosticEmitter(items,ctx,inputs),body:Row=[];
  for(const [i,item] of items.entries()){
    body.push(...module.notes(module.items[i].at+1));
    const text=emitter.render(item);
    if(text)body.push(text);
  }
  checkImports(inputs,module.groups.flat(),payloads);
  const session=sessionInputs(inputs),dispatch=diagnosticDispatch(inputs);
  const header:Row=[],api=inputs.apiImports;
  for(const id of payloads.inputs)if(!inputs.sessionImports.has(id))api.add(id);
  const names=new Set<string>();
  function add(list:Iterable<string>,from:string){
    const selected=[...list];
    for(const name of selected){
      need(!names.has(name)&&!inputs.used.has(name),"shadowed diagnostic input "+name);
      names.add(name);
    }
    if(selected.length)header.push("import { "+selected.join(", ")+" } from "+JSON.stringify(from)+";");
  }
  const iter:Row=[],helpers:Row=[];
  for(const id of inputs.helpers){
    (["Iter","seq","utf8","whileSome","ok_or","ok_or_else","IterView","Iterator","IntoIterator",
      "DoubleEndedIterator","ExactSizeIterator"].includes(id)?iter:helpers).push(id);
    api.delete(id);
  }
  add(api,ctx.relative(ctx.scope,"api"));
  add(inputs.sessionImports,ctx.relative(ctx.scope,"session"));
  add(dispatch.imports,ctx.relative(ctx.scope,"derive"));
  add(iter,"@rc2ts/std-iter");
  add(helpers,"@rc2ts/compat");
  header.push(...inputs.publish());
  payloads.emit("api",dispatch.lines);
  if(inputs.sessionImports.size)ctx.provide(ctx.scope,"session",session);
  return [...header,"",body.join("\n\n"),...module.notes(Infinity),""].join("\n");
}
