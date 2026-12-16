import { integerText } from "./package-constants";
import { groupEnd, tsName } from "./rust";
import { checkSimilarity, similarity } from "./similarity";

type UnitVariant={name:string; docs:string[]; value?:string};

export function unitEnum(name:string,variants:UnitVariant[],trailingDocs:string[]=[]) {
  const lines=["export enum "+name+" {"];
  const names=new Set<string>(),values=new Set<number>();
  let next=0;
  for (const variant of variants) {
    if (variant.value!==undefined) {
      const literal=variant.value.replaceAll("_","");
      next=literal.startsWith("-") ? -Number(literal.slice(1)) : Number(literal);
    }
    if (names.has(variant.name) || variant.name==="__proto__" || !Number.isSafeInteger(next) || values.has(next))
      throw new SyntaxError("無效的列舉成員或數值 "+name+"::"+variant.name);
    names.add(variant.name);
    values.add(next++);
    const suffix=variant.value===undefined ? "" : " = "+variant.value;
    lines.push(...variant.docs,"    "+variant.name+suffix+",");
  }
  return [...lines,...trailingDocs,"}"].join("\n");
}

// Only the declaration travels across the package boundary. Never infer
// discriminants from the list used for name lookup: that list omits fields,
// initializers and attributes.
export function packageEnum(name:string,body:string[],identity:string) {
  try {
    return "// External Rust enum declaration only. Methods and traits are not translated.\n"+
      numericEnum(name,body,identity).ts;
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new SyntaxError("外部列舉 "+identity+" "+error.message);
  }
}

export function numericEnum(name:string,body:string[],identity:string,deriveDefault=false) {
  let selected:string|undefined;
  const variants:UnitVariant[]=[];
  if (tsName(name)!==name || !/^[A-Za-z_]\w*$/.test(name)) throw new SyntaxError("不支援的外部列舉名稱 "+name);
  for (let i=0;i<body.length;) {
    const docs:string[]=[];
    // cfg has already been evaluated. Only skip attributes known to
    // leave the numeric value and the Rust identifier unchanged.
    while (body[i]==="#") {
      const end=groupEnd(body,i+1);
      const attr=body.slice(i,end).join(" ");
      if (attr==="# [ default ]" && deriveDefault) {
        if (selected!==undefined) throw new SyntaxError("重複的預設變體 "+identity);
        selected="";
      }
      if (attr==="# [ deprecated ]") docs.push("    /** @deprecated */");
      else if (end===i+6 && body[i+2]==="deprecated" && body[i+3]==="=" && /^"[\s\S]*"$/.test(body[i+4])) {
        const message=body[i+4].slice(1,-1).replaceAll("*/","* /");
        docs.push("    /** @deprecated "+message+" */");
      } else if (attr!=="# [ default ]" && attr!=="# [ doc ( hidden ) ]" && !/^# \[ (allow|expect) \( dead_code \) \]$/.test(attr) &&
          !/^# \[ serde \( rename = ".*" \) \]$/.test(attr))
        throw new SyntaxError("不支援的外部列舉屬性 "+identity);
      i=end;
    }
    const member=body[i++];
    if (!member || !/^[A-Za-z_]\w*$/.test(member))
      throw new SyntaxError("不支援的外部列舉成員 "+identity+"::"+member);
    if (selected==="") selected=member;
    let value:string|undefined;
    if (body[i]==="=") {
      i++;
      const negative=body[i]==="-";
      if (negative) i++;
      const literal=integerText(body[i++]);
      if (literal===undefined) throw new SyntaxError("外部列舉需要安全整數 "+identity);
      value=(negative ? "-" : "")+literal;
    }
    if (i<body.length && body[i++]!==",") throw new SyntaxError("需要無資料的外部列舉 "+identity);
    variants.push({name:member,docs,value});
  }
  const ts=unitEnum(name,variants);
  const source="pub enum "+name+" { "+body.join(" ")+" }";
  checkSimilarity(identity,source,ts);
  // Each projection contains exactly one enum. Its default export is
  // private to explicit method imports and never forwarded by export *.
  if (selected) {
    const extended=ts+"\nexport default () => "+name+"."+selected+";";
    if (similarity(source,extended)>=0.6) return {ts:extended+"\n",hasDefault:true,selected};
  }
  return {ts:ts+"\n",hasDefault:false,selected};
}
