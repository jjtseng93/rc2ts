import {expand} from "../output/rustc_builtin_macros/src/global_allocator";
import {Ident,Mutability} from "../output/rustc_builtin_macros/src/global_allocator.imports";
import type {Span} from "../src/token-compat";
import type {Path,Expr,Ty} from "../src/attr-build-input";
import {Context,Named,handler,span,sigSpan,meta} from "./attr-builder-input";

class Methods extends Context {
  ty_unit(span:Span){return new Named(span,"()");}
  ty_path(path:Path){return path;}
  ty_ptr(span:Span,ty:Ty,mutbl:Mutability){
    if(mutbl!==Mutability.Mut)throw Error("mutability");
    return {span,ty,mutbl};
  }
  path_ident(span:Span,id:Ident){
    if(id.name!==handler.name)throw Error("missing allocator");
    return new Named(span,id.name);
  }
  expr_ref(span:Span,e:Expr){return {span,e};}
  expr_call(span:Span,expr:Expr,args:Expr[]){
    console.log("arguments",args.length);
    return super.expr_call(span,expr,args);
  }
}
class Attribute {
  span=sigSpan;
  constructor(readonly name:string){}
  has_name(name:string){return this.name===name;}
}
class Static {ident=handler;ty=new Named(sigSpan,"A");}
class StaticKind {tag="Static" as const;item=new Static();}
class Node {span=span;kind=new StaticKind();constructor(readonly attrs:Attribute[]){}}
class Nested {tag="Item" as const;constructor(readonly data:Node){}}
class Statement {span=span;constructor(readonly kind:Nested){}}
class Input<T extends "Item"|"Stmt"|"Other"> {
  node=0;
  stmt:Statement;
  constructor(readonly tag:T,readonly item:Node){this.stmt=new Statement(new Nested(item));}
  span(){return this.item.span;}
  clone(){return new Input(this.tag,this.item);}
}
const cx=new Methods();
const nested=new Input("Stmt",new Node([new Attribute("used")]));
const bad=new Input("Item",new Node([new Attribute("thread_local")]));
const other=new Input("Other",new Node([]));
console.log(expand(cx,span,meta,bad).length);
console.log(expand(cx,span,meta,other).length);
const result=expand(cx,span,meta,nested);
console.log(result[0]!==nested,result[1].tag);
