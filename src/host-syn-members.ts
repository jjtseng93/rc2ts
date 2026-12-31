import {Attribute,Generics,Ident,Signature,SyntaxNode,join} from "./host-syn-signature";
import {Span,TokenStream} from "./host-syn-stream";

// An impl item quotes its original body. Constructing the corresponding
// trait item is independent and requires all fields of the selected variant.
export class Parts {
  sig?:Signature;
  block?:SyntaxNode;
  ident?:Ident;
  generics?:Generics;
  ty?:SyntaxNode;
  mac?:SyntaxNode;
  semi_token?:";"|null;
  stream?:TokenStream;
}
export const ImplItem={Fn:"Fn",Const:"Const",Type:"Type",Macro:"Macro",Verbatim:"Verbatim"} as const;
export type ImplItem=Implementation;
export class Implementation {
  toString(){return this.text;}
  span(){return this.site;}
  readonly const_token="const";
  readonly type_token="type";
  readonly colon_token=":";
  constructor(readonly tag:"Fn"|"Const"|"Type"|"Macro"|"Verbatim",readonly text:string,readonly site:Span,
    readonly attrs:Attribute[],private readonly parts:Parts){}
  private static payload(item:Implementation){
    if(!(item instanceof Implementation))throw TypeError("expected implementation");
    return item.parts;
  }
  get sig(){const p=Implementation.payload(this);if(!p.sig)throw TypeError("expected function");return p.sig;}
  get block(){const p=Implementation.payload(this);if(!p.block)throw TypeError("expected function");return p.block;}
  get ident(){const p=Implementation.payload(this);if(!p.ident)throw TypeError("expected named item");return p.ident;}
  get generics(){const p=Implementation.payload(this);if(!p.generics)throw TypeError("expected generics");return p.generics;}
  get ty(){const p=Implementation.payload(this);if(!p.ty)throw TypeError("expected constant");return p.ty;}
  get mac(){const p=Implementation.payload(this);if(!p.mac)throw TypeError("expected macro item");return p.mac;}
  get stream(){const p=Implementation.payload(this);if(!p.stream)throw TypeError("expected verbatim stream");return p.stream;}
  get semi_token(){const p=Implementation.payload(this);return p.semi_token===undefined?";":p.semi_token;}
}
export const Modifiers={default(){return "" as const;}};
export const Punctuated={new(){return [] as const;}};
export const Token={";"(span:Span){return new SyntaxNode(";",span);}};
type Member={attrs:Attribute[];modifiers:"";default:null};
type FunctionItem=Member&{sig:Signature;semi_token:SyntaxNode|null};
type Named=Member&{ident:Ident;generics:Generics;semi_token:";"|null};
type ConstItem=Named&{const_token:"const";colon_token:":";ty:SyntaxNode};
type TypeItem=Named&{type_token:"type";colon_token:null;bounds:readonly []};
type MacroItem={attrs:Attribute[];mac:SyntaxNode;semi_token:";"|null};

export class TraitItemFn {
  constructor(readonly fields:FunctionItem){}
  toString(){
    const f=this.fields;
    return [join(f.attrs," "),f.modifiers,f.sig.toString(),f.semi_token?.text??";"].join(" ");
  }
}
export class TraitItemConst {
  constructor(readonly fields:ConstItem){}
  toString(){
    const f=this.fields;
    return [join(f.attrs," "),f.modifiers,f.const_token,f.ident.text,f.generics.text,f.colon_token,f.ty.text,f.semi_token].join(" ");
  }
}
export class TraitItemType {
  constructor(readonly fields:TypeItem){}
  toString(){
    const f=this.fields;
    return [join(f.attrs," "),f.modifiers,f.type_token,f.ident.text,f.generics.text,f.colon_token,f.bounds.join(" + "),
      f.generics.where_clause,f.semi_token].join(" ");
  }
}
export class TraitItemMacro {
  constructor(readonly fields:MacroItem){}
  toString(){
    const f=this.fields;
    return [join(f.attrs," "),f.mac.text,f.semi_token].join(" ");
  }
}
type Header=TraitItemFn|TraitItemConst|TraitItemType|TraitItemMacro|TokenStream;
export class TraitItem {
  private constructor(readonly tag:keyof typeof ImplItem,readonly item:Header,readonly text:string){}
  static Fn(value:TraitItemFn){return new TraitItem("Fn",value,value.toString());}
  static Const(value:TraitItemConst){return new TraitItem("Const",value,value.toString());}
  static Type(value:TraitItemType){return new TraitItem("Type",value,value.toString());}
  static Macro(value:TraitItemMacro){return new TraitItem("Macro",value,value.toString());}
  static Verbatim(value:TokenStream){return new TraitItem("Verbatim",value,value.toString());}
  toString(){return this.text;}
}

export function map(items:readonly ImplItem[],f:(value:ImplItem)=>TraitItem){
  const out:TraitItem[]=[];
  for(const item of items){
    if(!(item instanceof Implementation))throw TypeError("expected implementation item");
    out.push(f(item));
  }
  return out;
}
