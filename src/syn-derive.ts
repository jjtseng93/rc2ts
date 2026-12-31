// Resolve the external derive API through Rust's use resolver. Functions,
// local helpers and template bindings retain their own source names.
import {implementationItems} from "./associated-impl-syntax";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {method} from "./receiver-types";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {SynData} from "./syn-data";
import {SynCompiler,type Value} from "./syn-expressions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

const api=new Map([
  ["quote","quote::quote"],["parse_quote","syn::parse_quote"],["ToTokens","quote::ToTokens"],
  ["BindingInfo","synstructure::BindingInfo"],["TokenStream","proc_macro2::TokenStream"],["Ident","syn::Ident"],
  ["Fields","syn::Fields"],["Data","syn::Data"],["Structure","synstructure::Structure"],
  ["format_ident","quote::format_ident"],["quote_spanned","quote::quote_spanned"],["Spanned","syn::spanned::Spanned"]
]);
const versions=new Map([["syn","syn-3."],["quote","quote-1."],["synstructure","synstructure-0.14."],
  ["proc_macro2","proc-macro2-1."]]);
function external(s:RecordScope,route:string,kind:string){
  const parts=route.split("::"),pkg=parts[0],name=parts.at(-1)!,item=s.find(parts);
  // syn reexports the proc_macro2 type and defines a lookahead function
  // with the same name. Check the type origin even in the latter case.
  if(route==="syn::Ident"&&item?.kind==="fn"){
    const source=item.owner.packageTokens?.();
    need(source?.join(" ").includes("pub use proc_macro2 :: Ident ;"),"missing Ident type reexport");
    external(s,"proc_macro2::Ident","struct");
  }
  need(item&&item.name===name&&item.kind===kind&&!item.owner.local&&
      item.owner.registry?.startsWith(versions.get(pkg)!)&&item.owner.id.split("::")[0]===pkg,
    "unverified syntax dependency "+route);
  return item;
}
export {external as syntaxDependency};
export function syntaxDerives(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!tokens.includes("synstructure")||!tokens.includes("Structure")||
    !tokens.includes("quote")||!tokens.includes("TokenStream"))return;
  const plan=implementationItems(tokens,["fn","struct","enum"],false);
  if(!plan?.items.length)return;
  const {scope}=resolver.recordIndex(),names=new Set<string>(),provided=new Set<string>();
  for(const u of plan.groups.flat()){
    const path=u.path.join("::"),id=u.local;
    need(!u.glob&&!u.selfImport&&(api.get(id)===path||id==="Ident"&&path==="proc_macro2::Ident")&&!provided.has(id),"unavailable syntax import "+path);
    const kind=id==="ToTokens"||id==="Spanned"?"trait":id==="Ident"?path.startsWith("syn::")?"fn":"struct":
      ["Structure","TokenStream","BindingInfo"].includes(id)?"struct":["Fields","Data"].includes(id)?"enum":"macro";
    const b=external(scope,path,kind);
    if(kind==="macro"){
      const m=scope.macro([id]);
      need(m?.owner===b.owner&&m.name===id,"shadowed syntax macro "+id);
    }else need(sameBinding(scope.find([id]),b),"shadowed syntax item "+id);
    provided.add(id);
  }
  external(scope,"synstructure::Structure","struct");
  external(scope,"synstructure::AddBounds","enum");
  external(scope,"synstructure::BindStyle","enum");
  external(scope,"proc_macro2::TokenStream","struct");
  if(tokens.includes("syn")){
    external(scope,"syn::Data","enum");
    if(tokens.includes("Attribute"))external(scope,"syn::Attribute","struct");
    if(tokens.includes("Field"))external(scope,"syn::Field","struct");
    if(tokens.includes("Type")&&tokens.includes("Reference"))external(scope,"syn::Type","enum");
  }
  let start=0;
  const use=(name:string)=>{
    if(api.has(name))need(provided.has(name),"unbound derive name "+name);
    if(["Ok","None","Some"].includes(name))need(scope.prelude(name),"shadowed prelude "+name);
    names.add(name);
  };
  const data=new SynData(plan.items,use);
  const compiler=new SynCompiler(use,at=>plan.notes(start+at),data);
  const functions=new Map<string,Value>();
  const decls=plan.items.filter(x=>x.kind==="fn").map(({d,at})=>{
    const fn=method(d,false,true);
    need(fn?.body&&!fn.receiver&&!fn.generics.length&&!fn.predicates.length&&d.row[d.start]==="fn"&&!d.attrs.length,
      "unsupported derive signature");
    const name=typeName(fn.name),params=fn.params.map(p=>({...p,ts:compiler.type(p.type)})),result=compiler.type(fn.result);
    need(!functions.has(name)&&!data.has(name)&&!api.has(name),"shadowed derive helper");
    functions.set(name,{type:"function",code:name,call:{args:params.map(p=>p.ts.type),result:result.type}});
    return {fn,at,body:fn.body,name,params,result};
  });
  need(decls.some(d=>d.params.some(p=>p.ts.type==="Structure")&&d.result.type==="Tokens"),"expected a syntax handler");
  const lines=plan.notes(plan.items[0].at+1);
  const bodies=plan.items.map(x=>{
    const declaration=data.code.get(x.at);
    if(declaration){
      const lines=plan.notes(x.at+1);
      if(x.kind==="enum"){
        const name=x.d.row[1];
        lines.push("enum "+name+" {");
        let pos=x.at+3;
        for(const key of data.enums.get(name)!){
          lines.push(...plan.notes(pos+1).map(v=>"    "+v),"    "+key+",");pos+=2;
        }
        lines.push("}");
      }else lines.push(declaration);
      return lines.join("\n");
    }
    const {fn,body,name,at,params,result}=decls.find(v=>x.at===v.at)!;
    start=at+fn.decl.row.length-1-body.length;
    const vars=new Map(functions);
    const args=params.map(p=>{
      const k=typeName(p.name);
      need(!vars.has(k)&&!api.has(k),"conflicting derive parameter");
      vars.set(k,{code:k,type:p.ts.type,mutable:p.mutable||p.type.slice(0,2).join("")==="&mut"});
      return k+": "+p.ts.code;
    });
    const pre=plan.notes(start);
    const rendered=compiler.body(body,vars,result.type);
    if(body.includes("quote_spanned"))result.code="Spanned";
    return [...pre,(fn.decl.vis?"export ":"")+"function "+name+"("+args.join(", ")+"): "+result.code+" "+rendered].join("\n");
  });
  for(const id of provided)need(names.has(id),"unused syntax import "+id);
  for(const k of names)need(!functions.has(k)&&!data.has(k),"conflicting syntax export");
  return [...lines,'import { '+[...names].join(", ")+' } from "@rc2ts/syn";',"",bodies.join("\n\n"),...plan.notes(Infinity),""].join("\n");
}
