// Share the pair-of-references method and TraitDef reader with direct
// derives. Resolve the comparison provider through use, even if it lives
// in another source file. No inferred imports from the file name.
import {deriveSupport,DeriveInputs,traitFields} from "./derive-builders";
import {method} from "./derive-callback";
import {comparisonInputs,type Comparison} from "./derive-pairs";
import {definition,distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import type {RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {sameImports} from "./use-groups";
import {substitute} from "./visitor-walker";
import {compareHelpers,partialInit} from "./derive-fold";

type Item={body:Row;docs:Row;comments:Row};
const partial=`use rustc_ast::{Expr, ItemKind, ast};
use rustc_expand::base::ExtCtxt;
use rustc_span::{Span, kw, sym};
use thin_vec::thin_vec;
use crate::deriving::generic::*;
use crate::deriving::{call_discriminant_value, path_std, pathvec};`;
const ordering=`use rustc_expand::base::ExtCtxt;
use rustc_span::{Span, sym};
use thin_vec::thin_vec;
use crate::deriving::generic::*;
use crate::deriving::partial_ord::{OrdlikeDerive, cmp_body, discr_data_order};
use crate::deriving::path_std;`;
const equality=`use rustc_ast::{BinOpKind, BorrowKind, Expr, ExprKind, Mutability};
use rustc_expand::base::ExtCtxt;
use rustc_span::{Span, kw, sym};
use thin_vec::thin_vec;
use crate::deriving::generic::*;
use crate::deriving::{call_discriminant_value, path_std};`;

function pairCallback(value:Row,a:Capture,style:Comparison){
  const c=new MethodSyntax(value);
  let init="";
  if(style==="partial"){
    c.need("if",a.simple);
    requireShape(c.group("{"),"MethodBody::Directly(@direct(@cx,@span,@cx.expr_name(@span,sym::other)))",a);
    init=substitute("@simple ? MethodBody.Directly(@direct(@cx, @span, @cx.expr_name(@span, sym.other))) : ",a);
    c.need("else","{");
  }
  c.need("MethodBody","::","SubstructureFunc");
  const b=new MethodSyntax(c.group("{"));
  if(style==="partial")c.need("}");
  c.done();
  b.need("body_func",":","Box","::","new");
  const inner=b.group("(");
  let call:string;
  if(style==="equality"){
    requireShape(inner,"@helper",a);
    call=a.helper;
  }else{
    const p=new MethodSyntax(inner);
    p.need("|",a.cx,",",a.span,",");
    a.substr=p.take();p.need("|");
    const body=p.group("{");p.done();
    if(style==="partial"){
      requireShape(body,"@helper(@cx,@span,@substr,@order)",a);
      call=substitute("@helper(@order, OrdlikeDerive.PartialOrd)",a);
    }else{
      requireShape(body,`let @expr=cmp_body(@cx,@span,@substr,@order,OrdlikeDerive::Ord);
          BlockOrExpr::new_expr(@expr)`,a);
      call=substitute("@helper(@order, OrdlikeDerive.Ord)",a);
    }
  }
  requireShape(b.rest(),`,strategy:FieldlessVariantsStrategy::@strategy,has_other_selflike_arg:@other,`,a);
  need(["Unify","Default"].includes(a.strategy)&&["true","false"].includes(a.other),"pair flags");
  return init+`MethodBody.SubstructureFunc({
                ${style==="equality"?"eq_func":"body_func"}: ${call},
                strategy: FieldlessVariantsStrategy.${a.strategy},
                has_other_selflike_arg: ${a.other},
            })`;
}

function orderImport(d:DeriveInputs,a:Capture){
  const ctx=d.ctx,s=ctx.scope;
  const module=definition(s,"cmp_body","fn","rustc_builtin_macros::deriving::partial_ord");
  for(const [k,kind] of [["discr_data_order","fn"],["OrdlikeDerive","enum"],["cmp_body","fn"]]){
    definition(s,k,kind,module.id);
    const header=kind==="fn"?"export function "+k+"(":"export enum "+k+" {";
    need(ctx.recordExport?.(module,k,header),"missing order provider "+k);
  }
  const callbacks=[...module.source().items.entries()].filter(([,entry])=>
    entry.row[entry.start]==="fn"&&entry.row.includes("cmp_body")&&entry.row.includes("BlockOrExpr")&&
    entry.row.includes("new_expr")&&entry.row.includes("OrdlikeDerive"));
  need(callbacks.length===1,"ordering callback");
  a.helper=callbacks[0][0];
  need(ctx.recordExport?.(module,a.helper,"export function "+a.helper+"("),"ordering closure");
  return 'import { OrdlikeDerive, '+a.helper+', discr_data_order } from '+JSON.stringify(ctx.link(module))+';';
}

export function comparisonDerive(imports:Row,items:Item[],docs:Row,footer:Row,get:()=>RecordIndex,parameters:string,header:string){
  const found=sameImports(imports,ordering)?"ordering":sameImports(imports,equality)?"equality":sameImports(imports,partial)?"partial":undefined;
  if(!found)return;
  const style:Comparison=found;
  need(items.length===(style==="partial"?6:style==="ordering"?1:4),"comparison declarations");
  const main=items[0],a:Capture=Object.create(null),open=main.body.indexOf("{");
  requireShape(main.body.slice(0,open),parameters,a);
  const d=new DeriveInputs(get()),c=new MethodSyntax(main.body.slice(open+1,-1));
  const dependency=style==="ordering"?[orderImport(d,a)]:[];
  const all=["ExtCtxt","Span","ast","TraitDef","SmallVec","path_std","sym","bool","MethodBody","FieldlessVariantsStrategy"];
  if(style!=="ordering")all.push("BlockOrExpr","Expr","Box","Substructure","FieldInfo","kw","call_discriminant_value","Some","None");
  if(style==="equality")all.push("BinOpKind","BorrowKind","Mutability");
  const out:Row=[],locals:Row=[];
  let count=0;
  function pair(v:Row){
    count++;
    const rendered=method(d,v,a,body=>pairCallback(body,a,style));
    need(a.other_arg==="other","other argument binding");
    return rendered;
  }
  function expand(key:string,method:(value:Row)=>string){
    c.need("let");const name=c.take();a[key]=name;
    c.need("=","TraitDef");
    const init=parts(c.group("{"));
    if(style==="equality"&&key==="def")need(init.some(row=>shape(row,"methods")),"comparison method binding");
    const args=traitFields(d,init,a,method);
    c.need(";",name,".","expand","(",a.cx,",",a.item,",",a.push,")");
    c.accept(";");
    out.push(`    let ${name} = TraitDef(${a.cx}, {
${args}
    });
    ${name}.expand(${a.cx}, ${a.item}, ${a.push});`);
  }
  if(style==="ordering"){
    c.need("let");a.order=c.take();
    c.need("=","discr_data_order","(",a.item,")",";");
    out.push(substitute("    let @order = discr_data_order(@item);",a));
  }else if(style==="equality"){
    expand("first",()=>{throw SyntaxError("unexpected marker method");});
    c.need("let");a.methods=c.take();
    c.need("=","smallvec","!");
    const methods=d.vector(["smallvec","!","[",...c.group("["),"]"],pair,true);
    c.need(";");
    out.push("    let "+a.methods+" = "+methods+";");
  }else{
    out.push(partialInit(d,c,a));
    c.need("let");a.pair=c.take();
    c.need("=","MethodDef");
    out.push("    let "+a.pair+" = "+pair(["MethodDef","{",...c.group("{"),"}"])+";");
    c.need(";");
  }
  let refs=0;
  expand("def",style==="partial"?v=>{
    requireShape(v,"@pair",a);refs++;return a.pair;
  }:pair);
  c.done();
  need(count===1&&(style!=="partial"||refs===1),"single comparison callback");
  const extra=compareHelpers(d,items.slice(1),a,style);
  for(const [key,id] of Object.entries(a)){
    if(!["strategy","other","ret","other_arg"].includes(key))locals.push(id);
  }
  distinct([...locals,...all,...(style==="ordering"?["cmp_body","discr_data_order","OrdlikeDerive"]:[])]);
  const spec=deriveSupport(d,comparisonInputs(d,style));
  return [...docs,'import { '+all.join(", ")+' } from '+JSON.stringify(spec)+';',...dependency,"",
    ...main.docs,substitute(header,a),...main.comments.map(v=>"    "+v),out.join("\n\n"),"}",...extra,...footer,""].join("\n");
}
