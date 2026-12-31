// Additional, versioned syn surfaces used by item-level proc macros. Payload
// and field types drive both Rust argument checks and TypeScript constructors.
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {generic,SyntaxModel} from "./syn-model-types";
import type {SyntaxRoutes} from "./syn-parser-api";
import {need} from "./traversal-model";

export const cases=new Map([
  ["ImplItem",new Map([["Fn","ImplItemFn"],["Const","ImplItemConst"],["Type","ImplItemType"],
    ["Macro","ImplItemMacro"],["Verbatim","proc_macro2::TokenStream"]])],
  ["TraitItem",new Map([["Fn","TraitItemFn"],["Const","TraitItemConst"],["Type","TraitItemType"],
    ["Macro","TraitItemMacro"],["Verbatim","proc_macro2::TokenStream"]])],
  ["FnArg",new Map([["Receiver","Receiver"],["Typed","PatType"]])],
  ["Pat",new Map([["Ident","PatIdent"]])],
]);
const attrs="Vec<Attribute>",semi="Token![;]",semiOpt="Option<Token![;]>";
const named={attrs,ident:"Ident",generics:"Generics",semi_token:semi};
const constant={...named,const_token:"Token![const]",colon_token:"Token![:]",ty:"Type"};
const alias={...named,type_token:"Token![type]"};
const macro={attrs,mac:"Macro",semi_token:semiOpt};
export const members=new Map<string,Map<string,string>>();
const routes:SyntaxRoutes=new Map([
  ["Ident",["proc_macro2","struct","pub fn new(string:&str,span:Span)->Self"]],
  ["Spanned",["syn::spanned","trait","fn span(&self)->Span;"]],
  ["ReceiverKind",["syn","enum","Reference(Token![&],Option<Lifetime>,Option<Token![mut]>)"]],
  ["Generics",["syn","struct","impl Parse for Generics"]],
  ["Type",["syn","enum","impl Parse for Type"]],
  ["WhereClause",["syn","struct","impl Parse for WhereClause"]],
  ["Path",["syn","struct","impl Parse for Path","pub segments: Punctuated<PathSegment, Token![::]>"]],
  ["Visibility",["syn","enum","impl Parse for Visibility"]],
  ["Punctuated",["syn::punctuated","struct","pub const fn new()->Self"]],
]);
for(const [name,variants] of cases){
  const rows=[...variants].map(([tag,t])=>tag+"("+(tag==="Verbatim"?"TokenStream":t)+")");
  if(name==="ImplItem")rows.push("impl Parse for ImplItem");
  routes.set(name,["syn","enum",...rows]);
}
function fields(name:string,props:Record<string,string>){
  const entries=Object.entries(props);
  members.set(name,new Map(entries));
  routes.set(name,["syn","struct",...entries.map(([id,k])=>"pub "+id+":"+k+",")]);
}
fields("ImplItemFn",{attrs,sig:"Signature",block:"Block"});
fields("ImplItemConst",constant);
fields("ImplItemType",alias);
fields("ImplItemMacro",macro);
fields("TraitItemFn",{attrs,modifiers:"FnModifiers",sig:"Signature",default:"Option<Block>",semi_token:semiOpt});
fields("TraitItemConst",{...constant,modifiers:"ConstModifiers",default:"Option<(Token![=],Expr)>"});
fields("TraitItemType",{...alias,modifiers:"TypeModifiers",colon_token:"Option<Token![:]>",
  bounds:"Punctuated<TypeParamBound,Token![+]>",default:"Option<(Token![=],Type)>"});
fields("TraitItemMacro",macro);
fields("Signature",{inputs:"Punctuated<FnArg,Token![,]>"});
fields("Receiver",{mutability:"Option<Token![mut]>",kind:"ReceiverKind"});
fields("PatType",{pat:"Box<Pat>"});
fields("PatIdent",{attrs,by_ref:"Option<Token![ref]>",mutability:"Option<Token![mut]>",ident:"Ident",subpat:"Option<(Token![@],Box<Pat>)>"});

export class ItemModel extends SyntaxModel {
  constructor(ctx:RecordIndex,source:string,tokens:Row){
    super(ctx,source,tokens,routes);
    for(const d of this.items){
      need(d.kind==="fn"||d.kind==="use"||d.kind==="struct"&&!d.attrs.length||d.kind==="impl"&&d.trait,
        "unsupported item syntax data");
    }
    for(const h of this.methods.values())for(const v of h.args){
      need(!v.borrow||v.borrow==="shared"&&v.kind==="[Attribute]","unsupported item borrow");
    }
  }
  protected override mutableParameter(kind:string){return kind==="Signature";}
  override type(kind:string):string{
    if(kind==="proc_macro::TokenStream"){
      this.api.stream(["proc_macro","TokenStream"]);
      return "TokenStream";
    }
    if(kind==="[Attribute]")return "readonly "+this.type("Attribute")+"[]";
    const inner=generic(kind,"Vec");
    if(inner){this.standard("Vec");return this.type(inner)+"[]";}
    if(kind==="Option<WhereClause>"){
      this.standard("Option");
      return this.type("WhereClause")+" | null";
    }
    if(kind==="ParseStream"||kind==="Attribute"||routes.has(kind)){
      this.api.check(kind);
      return this.use(kind);
    }
    if(this.records.has(kind))return kind;
    if(kind==="()")return "void";
    throw SyntaxError("unsupported item syntax type "+kind);
  }
}
