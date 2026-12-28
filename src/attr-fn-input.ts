// Borrowed AST views for transformations which split a function into
// multiple items. Clone is supplied by the input owner, retaining fields
// not traversed by the transformation.
import type {Ident,Span} from "./token-compat";
import type {Attribute,FnHeader} from "../output/rustc_ast/src/ast.partial";

export {AttrKind,AttrStyle,AttrArgs,DelimArgs,Extern,NormalAttr,Path,Safety,StrStyle,
  type Attribute,type AttrItem,type StrLit} from "../output/rustc_ast/src/ast.partial";
export {type AttrId} from "./ast";
export interface MetaItem{span:Span}
export interface Visibility{span:Span;clone():Visibility}
export interface Generics{span:Span;clone():Generics}
export interface Block{span:Span;clone():Block}
export interface Pat{span:Span}
export interface FnSig{
  header:FnHeader;
  decl:{inputs:{pat:Pat}[]};
  clone():FnSig;
}
export interface Fn{sig:FnSig;ident:Ident;generics:Generics;body:Block|null}
class FunctionItem{
  readonly tag="Fn";
  constructor(readonly item:Fn){}
}
export const ItemKind={Fn:(fn:Fn)=>new FunctionItem(fn)};
export type ItemKind=ReturnType<typeof ItemKind.Fn>|{tag:"Other";node:unknown};
export interface Item{span:Span;kind:ItemKind;vis:Visibility;attrs:Attribute[]}
export interface Stmt{span:Span;kind:{tag:"Item";data:Item}|{tag:"Other";node:unknown}}
export type Annotatable={tag:"Item";item:Item}|{tag:"Stmt";stmt:Stmt}|{tag:"Other";node:unknown};
export namespace Annotatable{
  export type Input=Annotatable&{span():Span};
  class Top{readonly tag="Item";constructor(readonly item:Item){}}
  class Nested{readonly tag="Stmt";constructor(readonly stmt:Stmt){}}
  export function Item(item:Item):Annotatable{return new Top(item);}
  export function Stmt(stmt:Stmt):Annotatable{return new Nested(stmt);}
}
export class FunctionParts<V,S,G,B>{
  constructor(readonly vis:V,readonly sig:S,readonly ident:Ident,readonly generics:G,readonly body:B){}
}
