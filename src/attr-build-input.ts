// Borrow the parts of input items used by item builders. The owning compiler
// supplies Clone and span on the input and keeps ownership of every node.
// New methods are AST values, not lowered functions or executed allocators.
import type {Ident,Span} from "./token-compat";
import type {FnHeader} from "../output/rustc_ast/src/ast.partial";
import {entry,ret} from "./ast";

export type Expr={span:Span};
export type Param={span:Span};
export type Ty={span:Span};
export type Block={span:Span};
export type Attribute={span:Span};
export type Path={span:Span};
export type FnRetTy={tag:"Ty";ret:Ty};
export const FnRetTy={Ty:ret<Ty>()("Ty")};
export interface FnDecl{inputs:Param[];output:FnRetTy}
export interface FnSig{decl:FnDecl;header:FnHeader;span:Span}
export type Fn={ident:Ident;sig:{span:Span}};
export type StaticItem={ident:Ident;ty:Ty};
export const ItemKind={Fn:entry<Fn>()("Fn")};
export type ItemKind=ReturnType<typeof ItemKind.Fn>|{tag:"Static";item:StaticItem}|{tag:"Other";node:unknown};
export type Item={span:Span;kind:ItemKind};
export type Stmt={span:Span;kind:{tag:"Item";data:Item}|{tag:"Other";node:unknown}};
export type Annotatable={tag:"Item";item:Item}|{tag:"Stmt";stmt:Stmt}|{tag:"Other";node:unknown};
export namespace Annotatable{
  type WithAttrs=Item&{attrs:readonly (Attribute&{has_name(name:string):boolean})[]};
  type WithStatement={tag:"Stmt";stmt:{kind:{tag:"Item";data:WithAttrs}|{tag:"Other";node:unknown}}};
  export type WithAttributes=Input&({tag:"Item";item:WithAttrs}|WithStatement|{tag:"Other"});
  export type Input=Annotatable&{clone():Annotatable;span():Span};
  export function Item(item:Item):Annotatable{return {tag:"Item",item};}
  export function Stmt(stmt:Stmt):Annotatable{return {tag:"Stmt",stmt};}
}
export function thin_vec<T>(...items:T[]){return items;}
