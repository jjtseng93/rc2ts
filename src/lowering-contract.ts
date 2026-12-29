import {inside,read} from "./choice-head";
import {sections} from "./expansion-bridge";
import {functionHeader,parameter,type Row} from "./item-syntax";
import {lowerCalls,declare,type Methods} from "./lowering-calls";
import {contractInputs} from "./lowering-contract-inputs";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

function lowerType(t:Row):string{
  const ty=t.join("");
  if(ty==="implFnOnce(&mutSelf)->rustc_hir::Expr<'hir>")return "(cx:this)=>rustc_hir.Expr<hir>";
  if(ty==="&'hir[rustc_hir::Stmt<'hir>]")return "readonly rustc_hir.Stmt<hir>[]";
  if(ty==="&Box<rustc_ast::Expr>")return "rustc_ast.Expr";
  if(ty==="&rustc_ast::FnContract")return "rustc_ast.FnContract";
  if(ty==="Option<&'hirrustc_hir::Expr<'hir>>")return "Option<rustc_hir.Expr<hir>>";
  if(ty==="Option<rustc_hir::Stmt<'hir>>")return "Option<rustc_hir.Stmt<hir>>";
  if(/^(?:&'hir)?rustc_hir::(?:Block|Expr|ExprKind|Stmt)<'hir>$/.test(ty)||["rustc_span::Span","rustc_span::Ident","rustc_hir::HirId"].includes(ty))
    return ty.replace(/^&'hir/,"").replace("::",".").replace("'hir","hir");
  throw SyntaxError("unsupported lowering type "+ty);
}

export function contractLowering(t:Row,get:()=>RecordIndex){
  if(!["LoweringContext","FnContract","arena_vec","contract_ensures","LangItem"].every(v=>t.includes(v)))return;
  const m=sections(t);
  read(m.imports,"use std::sync::Arc;use rustc_attr_ir::lang_items::LangItem;use rustc_span::sym;use crate::LoweringContext;");
  need(m.items.length===1,"contract impl");
  const [item]=m.items;
  const body=inside(read(item.body,"impl<'hir> LoweringContext<'_,'hir> @@body").body);
  const tables:Methods={arity:new Map(),symbols:new Set(),items:new Set()},decls=[];
  const notes=new Map<string,string[]>();
  let at=0;
  for(const note of item.comments){
    at=t.indexOf(note,at);
    const fn=note.startsWith("///")?t.indexOf("fn",at):t.slice(0,at).lastIndexOf("fn");
    const name=fn<0?"":t[fn+1];
    notes.set(name,[...notes.get(name)??[],note]);
    at++;
  }
  for(let i=0;i<body.length;){
    if(body[i]==="pub"){read(body.slice(i,i+4),"pub(super)");i+=4;}
    const h=functionHeader(body,i);
    need(h&&h.generics.length===0&&!h.predicates.length&&h.params[0]?.join("")==="&mutself","mutable HIR builder method");
    const name=typeName(h.name);
    need(!tables.arity.has("self."+name)&&!["constructor","tcx","arena","contract_ensures"].includes(name),"distinct lowering method");
    tables.arity.set("self."+name,h.params.length-1);
    i=groupEnd(body,h.body);
    decls.push({h,name,tokens:body.slice(h.body+1,i-1)});
  }
  const methods=decls.map(({h,name,tokens})=>{
    const scope=new Map([["self","self"]]),arity=new Map(tables.arity);
    const params=h.params.slice(1).map(row=>{
      const p=parameter(row);
      need(p&&!p.mutable&&!scope.has(p.name),"lowering parameter");
      const key=declare(scope,p.name);
      if(p.type[0]==="impl")arity.set(key,1);
      return key+":"+lowerType(p.type);
    });
    const code=lowerCalls(tokens,scope,{...tables,arity});
    const comments=notes.get(name)??[];
    notes.delete(name);
    return [...comments,name+"("+params.join(", ")+"):"+lowerType(h.result)+"{",
      indent("const self=this\n"+code),"}"].join("\n");
  });
  need(methods.length&&tables.symbols.size&&tables.items.size,"contract lowering declarations");
  const api=contractInputs(get(),tables.symbols,tables.items);
  return [...m.header,`import {Arc,LangItem,sym,LoweringContext as Base,rustc_ast,rustc_hir,rustc_span,Ident,Option,Some,None,crate} from "${api}"`,
    ...item.docs,...[...notes.values()].flat(),"export abstract class LoweringContext<hir> extends Base<hir>{",
    indent(methods.join("\n\n")),"}",...m.footer,""].join("\n");
}
