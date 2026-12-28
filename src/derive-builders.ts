// Built-in derives are ordinary compiler functions. Resolve both path macros
// at their defining scopes, then build the actual path with the supplied AST
// builder. Only symbol references from the selected expansion are imported.
import {comparisonDerive} from "./derive-comparison";
import {method,prepareMethod,callback} from "./derive-callback";
import {methodInputs} from "./derive-api";
import {BuildMethods} from "./attr-build-model";
import {smallVectorInputs} from "./component-types";
import {definition,distinct,sections} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {sameImports} from "./use-groups";
import {substitute} from "./visitor-walker";

const common=`use rustc_expand::base::ExtCtxt;
use rustc_span::Span;
use crate::deriving::generic::*;
use crate::deriving::path_std;`;

const direct=`use rustc_ast::{self as ast};
use rustc_data_structures::fx::FxHashSet;
use rustc_expand::base::ExtCtxt;
use rustc_span::{Span, sym};
use thin_vec::{ThinVec, thin_vec};

use crate::deriving::generic::*;
use crate::deriving::path_std;`;
const fields=`use rustc_ast::Mutability;
use rustc_expand::base::ExtCtxt;
use rustc_span::{Ident, Span, kw, sym};
use thin_vec::{ThinVec, thin_vec};

use crate::deriving::generic::*;
use crate::deriving::{call_discriminant_value, path_std};`;

export class DeriveInputs {
  readonly symbols=new Map<string,string>();
  readonly paths:RecordScope;
  readonly generic:RecordScope;
  readonly base:RecordScope;
  readonly ast:RecordScope;
  readonly methods:BuildMethods;

  constructor(readonly ctx:RecordIndex,readonly style?:"direct"|"fields"){
    const s=ctx.scope;
    this.base=definition(s,"ExtCtxt","struct","rustc_expand::base");
    this.methods=new BuildMethods(this.base);
    definition(s,"Span","struct","rustc_span::span_encoding");
    this.ast=definition(s,"ast::Item","struct","rustc_ast::ast");
    this.generic=definition(s,"TraitDef","struct","rustc_builtin_macros::deriving::generic");
    this.paths=definition(s,"path_std","macro","rustc_builtin_macros::deriving");
    need(this.paths===this.generic.parent?.()&&s.macro(["path_std"])?.owner===this.paths,"derive macros");
    need(s.primitive("bool")&&s.prelude("FnMut")&&s.prelude("Box"),"built-in derive parameters");
    smallVectorInputs(s,["SmallVec"]);
    definition(this.generic,"Safety","enum",this.ast.id);
    signature(this.generic,`pub(crate) struct TraitDef<'a>{
        pub span:Span,pub path:ast::Path,pub skip_path_as_bound:bool=false,
        pub needs_copy_as_bound_if_packed:bool,pub additional_bounds:SmallVec<[ast::Path;1]>,
        pub supports_unions:bool,pub methods:SmallVec<[MethodDef<'a>;1]>,pub is_const:bool,
        pub safety:Safety=Safety::Default,pub document:bool=true,
    }`);
    signature(this.generic,`impl<'a> TraitDef<'a>{pub(crate) fn expand(self,cx:&ExtCtxt<'_>,
       item:&'a ast::Item,push:&mut dyn FnMut(Box<ast::Item>),)`);
  }

  symbol(owner:RecordScope,key:string){
    const ref=owner.find(["sym",key]),value=ref?.symbolValue;
    need(value!==undefined&&ref?.owner.id==="rustc_span::symbol::sym_generated"&&ref.name===key&&
      (!this.symbols.has(key)||this.symbols.get(key)===value),"derive symbol "+key);
    this.symbols.set(key,value);
    return "sym."+typeName(key);
  }

  path(row:Row,a:Capture){
    const c=new MethodSyntax(row);
    c.need("path_std","!");
    const [receiver,span,path,...rest]=parts(c.group("("));
    c.done();
    need(shape(receiver,"@cx",a)&&shape(span,"@span",a)&&path?.length&&!rest.length,"derive path");
    const ids=new MethodSyntax(path),names:Row=[];
    do{names.push(ids.take());}while(ids.accept("::"));
    ids.done();
    const s=this.ctx.scope,expanded=s.expand(["path_std"],row.slice(3,-1));
    const components=this.paths.expand(["pathvec"],path);
    need(expanded&&shape(expanded,"@cx.std_path(@span,pathvec!("+path.join(" ")+"))",a)&&
      components&&shape(components,"{&["+names.map(n=>"sym::"+n).join(",")+"]}"),"std_path expansion");
    this.methods.method("std_path");
    return "path_std("+[a.cx,a.span,...names.map(n=>this.symbol(this.paths,n))].join(", ")+")";
  }

  // Keep direct and field callbacks in separate slots. A shared methods
  // property makes both payloads opaque at a mixed Native AOT call site.
  methodSlot(){
    return this.style==="direct"?"direct_methods":this.style==="fields"?"field_methods":"methods";
  }

  // Both inline and allocated SmallVec branches must evaluate the same
  // initializers in the same order. Its inline capacity is unobservable here.
  vector(row:Row,render:(value:Row)=>string,callbacks=false){
    if(shape(row,"SmallVec::new()"))return callbacks?"[]":"SmallVec.new()";
    const c=new MethodSyntax(row);
    c.need("smallvec","!");
    const elements=parts(c.group("["));
    c.done();
    const s=this.ctx.scope,owner=s.macro(["smallvec"])?.owner;
    smallVectorInputs(s,["smallvec"]);
    need(owner&&owner===s.find(["SmallVec"])?.owner&&owner.registry,"smallvec provider");
    if(!elements.length){
      const empty=s.expand(["smallvec"],[]);
      need(empty?.join("")==="$crate:"+owner.registry+"::SmallVec::new()","empty smallvec");
      return callbacks?"[]":"SmallVec.new()";
    }
    const args=elements.map((_,i)=>"elem"+i);
    const expanded=s.expand(["smallvec"],args.flatMap((k,i)=>i?[",",k]:[k]));
    const one=s.expand(["smallvec"],["@","one","field"]);
    const count=args.map(k=>"+ provider::smallvec!(@@one "+k+")").join("");
    const pattern="{let count=0usize"+count+";let mut vec=provider::SmallVec::new();"+
      "if count<=vec.inline_size(){"+args.map(k=>"vec.push("+k+");").join("")+
      "vec}else{provider::SmallVec::from_vec(provider::alloc::vec!["+args.join(",")+",])}}";
    need(one&&shape(one,"1usize")&&expanded&&!expanded.includes("provider")&&
      shape(expanded.map(t=>t==="$crate:"+owner.registry?"provider":t),pattern),"smallvec initializers");
    if(callbacks)return "["+elements.map(render).join(", ")+"]";
    if(elements.length===1)return "SmallVec.from_one("+render(elements[0])+")";
    return "{ first: "+render(elements[0])+", rest: ["+elements.slice(1).map(render).join(", ")+"], length: "+elements.length+" }";
  }
}

export function traitFields(input:DeriveInputs,rows:Row[],a:Capture,renderMethod?:(v:Row)=>string){
  const rendered:Row=[],seen=new Set<string>();
  need(shape(rows.pop()??[],".."),"trait field defaults");
  for(const row of rows){
    const key=row[0],value=row.slice(2);
    need(!seen.has(key),"duplicate trait field");
    seen.add(key);
    if(row.length===1&&(key==="span"||key==="is_const"||key==="path"||key==="methods"&&renderMethod)){
      need(key===a[key],"shorthand trait field");
      rendered.push(key);
      continue;
    }
    need(row[1]===":"&&value.length>0,"trait initializer");
    let code:string;
    switch(key){
      case "is_const":if(value.length===1&&["true","false"].includes(value[0])){code=value[0];break;}
      case "span":requireShape(value,"@"+key,a);code=a[key];break;
      case "needs_copy_as_bound_if_packed":case "skip_path_as_bound":case "document":case "supports_unions":
        need(value.length===1&&["true","false"].includes(value[0]),"derive option");code=value[0];break;
      case "path":code=input.path(value,a);break;
      case "additional_bounds":code=input.vector(value,v=>input.path(v,a));break;
      case "methods":code=input.vector(value,renderMethod??(v=>{need(input.style,"unexpected method");return method(input,v,a);}),!!input.style||!!renderMethod);break;
      default:throw SyntaxError("unknown derive field "+key);
    }
    rendered.push((key==="methods"?input.methodSlot():key)+": "+code);
  }
  for(const name of ["span","path","needs_copy_as_bound_if_packed","additional_bounds","supports_unions","methods","is_const"]){
    need(seen.has(name),"missing trait field "+name);
  }
  return rendered.map(line=>"        "+line+",").join("\n");
}

const parameters=`pub(crate) fn @name(
    @cx:&ExtCtxt<'_>,@span:Span,@item:&ast::Item,
    @push:&mut dyn FnMut(Box<ast::Item>),@is_const:bool,
)`;
const header=`export function @name(
    @cx: ExtCtxt,
    @span: Span,
    @item: ast.Item,
    @push: (item: ast.Item) => void,
    @is_const: bool,
) {`;

export function deriveSupport(d:DeriveInputs,m=methodInputs(d,d.style)){
  const s=d.ctx.scope;
  d.ctx.provide(s,"inputs",`import { type Span, Safety } from "@rc2ts/expand/derive";
import type { bool, Symbol } from "@rc2ts/compat";
export type { Span, bool };
export namespace ast {
${m.items}
    export interface Path { readonly span: Span }
}
type Path = ast.Path;
export const sym = {
${[...d.symbols].map(([k,v])=>"    "+k+": "+JSON.stringify(v)+",").join("\n")}
};

export interface SmallVec<T> {
    readonly first: T | null;
    readonly rest: T[];
    readonly length: number;
}
export const SmallVec = {
    new<T>(): SmallVec<T> { return { first: null, rest: [], length: 0 }; },
    from_one<T>(first:T): SmallVec<T> { return { first, rest: [], length: 1 }; },
};
${m.support}
export interface TraitFields {
    span: Span;
    path: Path;
    skip_path_as_bound: bool;
    needs_copy_as_bound_if_packed: bool;
    additional_bounds: SmallVec<Path>;
    supports_unions: bool;
    ${d.methodSlot()}: ${m.fields};
    is_const: bool;
    safety: Safety;
    document: bool;
}
export interface TraitDef extends TraitFields {
    expand(cx: ExtCtxt, item: ast.Item, push: (item: ast.Item) => void): void;
}
export interface ExtCtxt {
    TraitDef(fields: TraitFields): TraitDef;
${m.api}
${d.methods.render().join("\n")}
}

type Defaults = Pick<TraitFields, "skip_path_as_bound"|"safety"|"document">;
export function TraitDef(cx: ExtCtxt, init: Omit<TraitFields, keyof Defaults> & Partial<Defaults>) {
    return cx.TraitDef({
        span: init.span,
        path: init.path,
        skip_path_as_bound: init.skip_path_as_bound ?? false,
        needs_copy_as_bound_if_packed: init.needs_copy_as_bound_if_packed,
        additional_bounds: init.additional_bounds,
        supports_unions: init.supports_unions,
        ${d.methodSlot()}: init.${d.methodSlot()},
        is_const: init.is_const,
        safety: init.safety ?? Safety.Default,
        document: init.document ?? true,
    });
}
export function path_std(cx: ExtCtxt, span: Span, ...components: Symbol[]) {
    return cx.std_path(span, components);
}
${m.helpers?m.helpers+"\n":""}`);
  return d.ctx.relative(s,"inputs");
}

function derive(tokens:Row,get:()=>RecordIndex){
  const {imports,items,header:docs,footer}=sections(tokens);
  if(imports.includes("thin_vec")&&!imports.includes("ThinVec"))return comparisonDerive(imports,items,docs,footer,get,parameters,header);
  const style=sameImports(imports,direct)?"direct":sameImports(imports,fields)?"fields":undefined;
  if(!style&&!sameImports(imports,common))return;
  need(items.length===(style?2:1),"extra derive declarations");
  const fn=items[0],a:Capture=Object.create(null),open=fn.body.indexOf("{");
  requireShape(fn.body.slice(0,open),parameters,a);
  const c=new MethodSyntax(fn.body.slice(open+1,-1));
  const d=new DeriveInputs(get(),style);
  const init=prepareMethod(d,c,a);
  c.need("let");
  a.def=c.take();
  c.need("=","TraitDef");
  const values=traitFields(d,parts(c.group("{")),a);
  c.need(";",a.def,".","expand","(",a.cx,",",a.item,",",a.push,")");
  c.accept(";");c.done();
  const aux=style?["",callback(d,items[1],a)]:[];
  const all=["ExtCtxt","Span","ast","TraitDef","SmallVec","path_std","sym","bool"];
  if(style)all.push("MethodBody","BlockOrExpr","ThinVec","None",...(style==="direct"?["assert_ty_bounds"]:
    ["Substructure","FieldlessVariantsStrategy","Ident","kw","Mutability","call_discriminant_value"]));
  const symbols=new Set(["other","strategy","type_param","state"]);
  distinct([...Object.entries(a).filter(([k])=>!symbols.has(k)).map(([,v])=>v),...all]);
  const spec=deriveSupport(d);
  return [...docs,'import { '+all.join(", ")+' } from '+JSON.stringify(spec)+';',"",
    ...fn.docs,substitute(header,a),...fn.comments.map(line=>"    "+line),...(init?[init,""]:[]),
    `    let ${a.def} = TraitDef(${a.cx}, {
${values}
    });

    ${a.def}.expand(${a.cx}, ${a.item}, ${a.push});
}`,...aux,...footer,""].join("\n");
}

export function deriveBuilders(tokens:Row,get:()=>RecordIndex,strict=false){
  if(!tokens.includes("TraitDef")||!tokens.includes("path_std")||!tokens.includes("ExtCtxt"))return;
  try{return derive(tokens,get);}
  catch(e){if(strict||!(e instanceof SyntaxError))throw e;}
}
