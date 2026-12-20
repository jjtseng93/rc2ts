import {integerText} from "./package-constants";
import {indent} from "./record-code";
import type {Catalog} from "./record-catalog";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import type {Row} from "./item-syntax";

// Derive ordinals from the declaration, never from a numeric suffix.
export class OrdinalMethods {
  readonly ordinals=new Map<string,number>();
  readonly methods:string[]=[];
  constructor(readonly scope:RecordScope,readonly catalogue:Catalog,readonly reserved:string[]){}

  add(id:string,row:Row){
    const at=row.lastIndexOf("*")+1;
    const factor=integerText(row[at],"u32");
    if(factor===undefined||!this.scope.primitive("u32")||!this.scope.prelude("Some")||
       this.reserved.includes(id)||["variant","classes","row","peers","constructor","__proto__"].includes(id))return false;
    const m=shape(row.toSpliced(at,1,"factor"),`fn @method(self) -> Option<u32> {
      if self >= Self::@first && self <= Self::@last {
        Some((self as u32 - Self::@first as u32) * factor)
      } else { None }
    }`,{method:id});
    if(!m)return false;
    const keys=this.catalogue.entries.map(e=>e.id);
    const low=keys.indexOf(m.first),high=keys.indexOf(m.last);
    if(low<0||high<low||(high-low)*Number(factor.replaceAll("_",""))>0xffffffff)
      throw SyntaxError("invalid ordinal range in "+id);
    this.ordinals.set(m.first,low);
    this.ordinals.set(m.last,high);
    this.methods.push(id+"(this: Reg): Option<u32> {\n"+indent(
      "const self = this.row.index;\n"+
      "if (self >= $Self."+m.first+" && self <= $Self."+m.last+") {\n"+
      "    return Some((self - $Self."+m.first+") * "+factor+");\n} else {\n    return None;\n}")+"\n},");
    return true;
  }
  tags(){
    return "const $Self = { "+[...this.ordinals].map(([key,val])=>key+": "+val).join(", ")+" } as const;";
  }
}
