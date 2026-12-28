import {expand} from "../output/rustc_builtin_macros/src/alloc_error_handler";
import {Context,handler,span,sigSpan,meta} from "./attr-builder-input";
const cx=new Context();
class Input<T extends "Item"|"Stmt"|"Other"> {
  constructor(readonly tag:T,readonly item:typeof original,readonly stmt:typeof statement,readonly node:number){}
  span(){return this.item.span;}
  clone(){return new Input(this.tag,this.item,this.stmt,this.node);}
}
class Sig {span=sigSpan;}
class Fn {ident=handler;sig=new Sig();}
class FnVariant {tag="Fn" as const;item=new Fn();}
class InputItem {span=span;kind=new FnVariant();}
class StmtVariant {tag="Item" as const;data=original;}
class InputStmt {span=span;kind=new StmtVariant();}
const original=new InputItem();
const statement=new InputStmt();
const top=new Input("Item",original,statement,5);
const nested=new Input("Stmt",original,statement,6);
const other=new Input("Other",original,statement,7);
const result=expand(cx,span,meta,top);
console.log(result.length,result[0]!==top,result[1].tag);
console.log(expand(cx,span,meta,nested)[1].tag);
console.log(expand(cx,span,meta,other).length);
