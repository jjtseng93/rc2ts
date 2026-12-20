import {memberName} from "./record-fields";
import {integerText} from "./package-constants";
import {indent} from "./record-code";
import type {Catalog} from "./record-catalog";
import type {RecordScope} from "./record-index";
import {matchRows,shape} from "./record-repetitions";
import type {Row} from "./item-syntax";

// Derive ordinals from the declaration, never from a numeric suffix.
export class OrdinalMethods {
  readonly ordinals=new Map<string,number>();
  readonly methods:string[]=[];
  readonly tables:string[]=[];
  readonly names=new Set<string>();
  constructor(readonly scope:RecordScope,readonly catalogue:Catalog,readonly reserved:string[]){}

  add(id:string,row:Row){
    if(!this.scope.primitive("u32")||!this.scope.prelude("Some")||!this.scope.prelude("None")||
       this.reserved.includes(id)||["variant","classes","row","peers","constructor","__proto__"].includes(id))return false;
    const keys=this.catalogue.entries.map(e=>e.id);
    const head="fn @method(self) -> Option<u32> { use @type::*;";
    const captures={method:id,type:this.catalogue.item};
    if(shape(row.slice(0,16),head,{...captures})){
      if(keys.includes("Some")||keys.includes("None"))throw SyntaxError("shadowed optional result");
      const tail=row.slice(16,-1);
      if(shape(tail.slice(0,4),"Some(match self")&&tail.at(-1)===")"){
        const arms=matchRows(tail.slice(2,-1),2);
        if(!arms?.length)throw SyntaxError("expected ordinal table");
        const last=arms.pop(),remaining=new Set(keys);
        if(last?.pattern.join("")!=="_"||!shape(last.expr,"return None"))
          throw SyntaxError("missing ordinal fallback");
        const rows=arms.map(({pattern,expr})=>{
          const value=expr.length===1&&integerText(expr[0],"u32");
          if(pattern.length!==1||!remaining.delete(pattern[0])||!value)throw SyntaxError("invalid ordinal choice");
          return memberName(pattern[0])+": "+value;
        });
        if(!remaining.size)throw SyntaxError("unreachable ordinal fallback");
        const table="$"+id;
        if(table==="$Self"||table==="$impl")throw SyntaxError("conflicting ordinal table");
        this.names.add(id);
        this.tables.push("const "+table+" = new Map(Object.entries({\n"+indent(rows.join(",\n"))+"\n}));");
        this.methods.push(id+"(this: Reg): Option<u32> {\n    return "+table+".get(this.row.$reg) ?? None;\n},");
        return true;
      }
      const range=shape(tail,`if self as u32 >= @first as u32 && self as u32 <= @last as u32 {
        return Some(self as u32 - @first as u32);
      } None`);
      if(!range)return false;
      return this.range(id,keys,range.first,range.last);
    }
    const at=row.lastIndexOf("*")+1;
    const factor=integerText(row[at],"u32");
    if(!factor)return false;
    const m=shape(row.toSpliced(at,1,"factor"),`fn @method(self) -> Option<u32> {
      if self >= Self::@first && self <= Self::@last {
        Some((self as u32 - Self::@first as u32) * factor)
      } else { None }
    }`,{method:id});
    if(!m)return false;
    return this.range(id,keys,m.first,m.last,factor);
  }
  private range(id:string,keys:string[],first:string,last:string,factor?:string){
    const low=keys.indexOf(first),high=keys.indexOf(last);
    if(low<0||high<low||factor&&(high-low)*Number(factor.replaceAll("_",""))>0xffffffff)
      throw SyntaxError("invalid ordinal range in "+id);
    this.names.add(id);
    this.ordinals.set(first,low);
    this.ordinals.set(last,high);
    this.methods.push(id+"(this: Reg): Option<u32> {\n"+indent(
      "const self = this.row.index;\n"+
      "if (self >= $Self."+first+" && self <= $Self."+last+") {\n"+
      (factor?"    return Some((self - $Self."+first+") * "+factor+");\n} else {\n    return None;\n}":
        "    return Some(self - $Self."+first+");\n}\nreturn None;"))+"\n},");
    return true;
  }
  tags(){
    return "const $Self = { "+[...this.ordinals].map(([key,val])=>key+": "+val).join(", ")+" } as const;";
  }
}
