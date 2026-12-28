// Derived diagnostics with named primary spans, span notes and named
// arguments. Keep the enum payload declaration separate from the code
// produced by its registered derive, just like a whole diagnostic module.
import {basename} from "node:path";
import {bind,inside,read} from "./choice-head";
import {diagnosticState} from "./diagnostic-state";
import {definition} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {attributes,type RecordIndex} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

const q=JSON.stringify;
function message(text:Row){
  const value=stringToken(text[0]);
  need(value!==undefined,"literal diagnostic message");
  return value;
}
export function variantDiagnostic(ctx:RecordIndex,name:string){
  const owner=definition(ctx.scope,name,"enum","rustc_trait_selection::diagnostics");
  const base=owner.derive?.("Diagnostic","diag");
  need(base?.id==="rustc_macros"&&owner.derive?.("Diagnostic","note")===base&&owner.derive?.("Diagnostic","primary_span")===base,
    "registered diagnostic helpers");
  const group=base.child("diagnostics"),builder=group?.child("diagnostic_builder");
  signature(group,"fn diagnostic_derive(s:Structure<'_>)->TokenStream{DiagnosticDerive::new(s).into_tokens()}");
  signature(group?.child("diagnostic"),"let mut diag=rustc_errors::Diag::new(dcx,level,#message);");
  signature(builder,"diag.span(#binding);");
  signature(builder,"quote!{diag.arg(stringify!(#ident),#field_binding);}");
  definition(owner,"Span","struct","rustc_span::span_encoding");
  definition(owner,"Symbol","struct","rustc_span::symbol");
  const item=owner.source().items.get(name)!;
  const en=read(item.row,"#[derive(Diagnostic)] pub(crate) enum @name @@variants");
  const result=new Map<string,Map<string,string>>(),layout:Row=[],titles:Row=[],actions:Map<string,string>[]=[];
  const all=new Map<string,string>();
  for(const row of parts(inside(en.variants),true)){
    const v=read(row,"#[diag(@@text)] @variant @@fields"),key=typeName(v.variant[0]);
    need(!result.has(key),"duplicate diagnostic");
    const number=result.size,fields=new Map<string,string>(),ops=new Map<string,string>(),messages=[message(v.text)];
    let primary=false;
    for(const f of parts(inside(v.fields),true)){
      const {attrs,end}=attributes(f),p=read(f.slice(end),"@name:@@type");
      const id=typeName(p.name[0]),ty=p.type.join(""),type=ty==="()"?"null":ty;
      need(["Span","Symbol","null"].includes(type)&&!fields.has(id)&&(!all.has(id)||all.get(id)===type)&&attrs.length<=1,
        "named span or symbol");
      need(!["level","at","dcx","d","tag"].includes(id),"diagnostic local");
      all.set(id,type);fields.set(id,type);
      if(type==="Symbol"){
        need(!attrs.length,"unexpected symbol attributes");
        ops.set(id,"arg");
      }else if(type==="Span"&&bind(attrs[0]??[],"primary_span")){
        need(!primary,"unique primary span");primary=true;ops.set(id,"primary");
      }else{
        need(attrs.length===1,"missing note");
        const text=message(read(attrs[0],"note(@@text)").text);
        messages.push(text);
        ops.set(id,q(text));
      }
    }
    const used=new Set<string>();
    for(const text of messages){
      need(!/[{}]/.test(text.replace(/\{\$(\w+)\}/g,(_,n)=>{used.add(n);return "";})),"named diagnostic argument");
    }
    need(primary&&[...used].every(n=>fields.get(n)==="Symbol")&&[...fields].every(([n,t])=>t!=="Symbol"||used.has(n)),
      "all symbol arguments resolved");
    result.set(key,fields);
    layout.push("    "+key+": fields("+number+")<{ "+[...fields].map(([n,t])=>n+": "+t).join(", ")+" }>,");
    titles.push(q(messages[0]));
    actions.push(ops);
  }
  // A common ordered field list permits one body for all constructors.
  // Missing fields are never used. Variant text is indexed by the ordinal
  // of the source variant rather than by the order of the match arms.
  const required=(name:string)=>actions.every(ops=>ops.has(name));
  const text=(texts:Row)=>{
    const names=new Set(texts.filter(Boolean));
    return names.size===1?[...names][0]:"["+texts.map(t=>t||'""').join(", ")+"][this.tag]";
  };
  const order=[...all.keys()],calls:Row=[];
  for(const ops of actions)need(order.filter(n=>ops.has(n)).join() === [...ops.keys()].join(),"shared field order");
  for(const [name,type] of all){
    const list=actions.map(ops=>ops.get(name)??"");
    const active=list.filter(Boolean);
    const prefix=required(name)?"":"if("+name+"!==undefined)";
    if(active.every(t=>t==="arg"))calls.push(prefix+"d.arg("+q(name)+","+name+");");
    else if(active.every(t=>t==="primary"))calls.push(prefix+"d.span("+name+");");
    else{
      need(active.every(t=>t.startsWith('"')),"note-only field");
      const invoke=type==="null"?"note(":"span_note("+name+",";
      calls.push(prefix+"d."+invoke+"{inline:"+text(list)+"});");
    }
  }
  const {provider,origin}=diagnosticState({...ctx,scope:owner});
  const stem=basename(owner.file,".rs"),derive=stem+".variant_derive";
  const projection=`import { fields, Span, Symbol } from "./${derive}";
export const ${name} = {
${layout.join("\n")}
};
`;
  checkSimilarity(owner.id+"::"+name,item.row.join(" "),projection);
  ctx.provide(owner,"variant_derive",`import type { Span } from "${ctx.typeImport(owner,["rustc_span","Span"],true)}";
import type { DiagCtxtHandle, Level } from "${origin}";
import type { Location as Loc } from "@rc2ts/host";
import { Diag } from "${provider}";
export type { Span };
export type Symbol=string;
interface Payload {
${[...all].map(([n,t])=>"    "+n+(required(n)?": ":"?: ")+t+";").join("\n")}
}
export class Diagnostic {
    constructor(readonly tag:number, readonly fields:Payload){}
    into_diag<D>(dcx:DiagCtxtHandle<D>,level:Level,at:Loc):Diag<D>{
        const {${order.filter(n=>!required(n)||all.get(n)!=="null").join(",")}}=this.fields;
        const d=Diag.new(dcx,level,{inline:${text(titles)}},at);
${calls.map(o=>"        "+o).join("\n")}
        return d;
    }
}
export function fields(tag:number){
    return <T extends Payload>(value:T)=>new Diagnostic(tag,value);
}
`);
  return {result,provider,spec:ctx.provide(owner,"variants",projection),derive:ctx.relative(owner,"variant_derive")};
}
