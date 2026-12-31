import { integerText } from "./package-constants";
import { groupEnd, rustTokens, tsName } from "./rust";
import { checkSimilarity, similarity } from "./similarity";
import type {Visibility} from "./use";

type UnitVariant={name:string; docs:string[]; value?:string};

// The standard library's comparison lang item is also the i8 result
// of MIR's three-way comparison. An ordinary enum named Ordering is
// insufficient evidence for binding the native comparison API.
export function comparisonOrdering(attrs:string[],body:string[]){
  const lang:string[]=[],repr:string[]=[];
  for(let i=0;i<attrs.length;){
    if(attrs[i]!=="#"||attrs[i+1]!=="[")return false;
    const end=groupEnd(attrs,i+1);
    if(attrs[i+2]==="lang")lang.push(attrs.slice(i+3,end-1).join(""));
    if(attrs[i+2]==="repr")repr.push(attrs.slice(i+3,end-1).join(""));
    i=end;
  }
  if(!lang.includes('="Ordering"'))return false;
  const {discriminants:d}=numericEnum("Ordering",body,"core::cmp::Ordering");
  if(lang.length!==1||repr.length!==1||repr[0]!=="(i8)"||d.size!==3||
      d.get("Less")!==-1||d.get("Equal")!==0||d.get("Greater")!==1)
    throw SyntaxError("incompatible Ordering lang item");
  return true;
}

export function unitEnum(name:string,variants:UnitVariant[],trailingDocs:string[]=[]) {
  return renderUnit(name,variants,trailingDocs).ts;
}

function renderUnit(name:string,variants:UnitVariant[],trailingDocs:string[]=[]) {
  const lines=["export enum "+name+" {"];
  const discriminants=new Map<string,number>(),values=new Set<number>();
  let next=0;
  for (const variant of variants) {
    if (variant.value!==undefined) {
      const literal=variant.value.replaceAll("_","");
      next=literal.startsWith("-") ? -Number(literal.slice(1)) : Number(literal);
    }
    if (discriminants.has(variant.name) || variant.name==="__proto__" || !Number.isSafeInteger(next) || values.has(next))
      throw new SyntaxError("無效的列舉成員或數值 "+name+"::"+variant.name);
    discriminants.set(variant.name,next);
    values.add(next++);
    const suffix=variant.value===undefined ? "" : " = "+variant.value;
    lines.push(...variant.docs,"    "+variant.name+suffix+",");
  }
  return {ts:[...lines,...trailingDocs,"}"].join("\n"),discriminants};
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

export function numericEnum(name:string,body:string[],identity:string,deriveDefault=false,vis:Visibility="pub") {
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
      if (/^# \[ stable \( feature = "\w+" , since = "[0-9.]+" \) \]$/.test(attr)) {
        i=end;
        continue;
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
  const {ts,discriminants}=renderUnit(name,variants);
  const visibility=vis==="pub"?"pub ":vis?"pub("+vis+") ":"";
  const source=visibility+"enum "+name+" { "+body.join(" ")+" }";
  checkSimilarity(identity,source,ts);
  // Each projection contains exactly one enum. Its default export is
  // private to explicit method imports and never forwarded by export *.
  if (selected) {
    const extended=ts+"\nexport default () => "+name+"."+selected+";";
    if (similarity(source,extended)>=0.6) return {ts:extended+"\n",hasDefault:true,selected,discriminants};
  }
  return {ts:ts+"\n",hasDefault:false,selected,discriminants,variants:[...discriminants.keys()]};
}

// Compare only a top-level, exported numeric enum. Documentation and
// formatting can differ between a complete module and its projection.
export function matchesNumericEnum(source:string,projected:string){
  const expected=rustTokens(projected),tokens=rustTokens(source);
  if(tokens.includes("`")||expected[0]!=="export"||expected[1]!=="enum"||expected[3]!=="{")return false;
  const end=groupEnd(expected,3);
  for(let i=0;i<tokens.length;i++){
    if(["(","[","{"].includes(tokens[i]))i=groupEnd(tokens,i)-1;
    else if(tokens[i]==="export"&&tokens[i+1]==="enum"&&tokens[i+2]===expected[2])
      return expected.slice(0,end).every((t,j)=>tokens[i+j]===t);
  }
  return false;
}

export type LiteralMatch={id:string;source:string;qualified?:boolean;arms:{names:string[];value:string}[]};

// Only inherent, consuming methods with an exhaustive literal match. A pattern
// must name the receiver enum or use its block-local variant glob.
export function literalMatch(tokens:string[],start:number,name:string):LiteralMatch|undefined {
  const id=tokens[start+2];
  if (tokens.slice(start+3,start+7).join(" ")!=="( self ) ->" ||
      !/^[a-zA-Z_]\w*$/.test(id) || tsName(id)!==id || [name,"cases","__proto__"].includes(id)) return;
  let i=start+7;
  const bool=tokens[i]==="bool";
  if (bool) i++;
  else if (tokens.slice(i,i+4).join(" ")==="& ' static str") i+=4;
  else return;
  const glob=tokens.slice(i,i+9).join(" ")==="{ use "+name+" :: * ; match self {";
  if (!glob && tokens.slice(i,i+4).join(" ")!=="{ match self {") return;
  const parsed=literalArms(tokens,i+(glob ? 9 : 4),bool,glob ? undefined : name);
  if (!parsed) return;
  return {id,qualified:!glob,source:tokens.slice(start,parsed.end).join(" "),arms:parsed.arms};
}

// Read a complete match followed by the closing brace of its function.
export function literalArms(tokens:string[],i:number,bool:boolean,owner?:string) {
  const arms:LiteralMatch["arms"]=[];
  while (tokens[i]!=="}") {
    const names:string[]=[];
    for (;;) {
      if (owner) {
        if ((tokens[i]!==owner && tokens[i]!=="Self") || tokens[i+1]!=="::") return;
        i+=2;
      }
      names.push(tokens[i++]);
      if (tokens[i]!=="|") break;
      i++;
    }
    if (tokens[i++]!=="=>") return;
    const block=tokens[i]==="{";
    if (block) i++;
    const value=tokens[i++];
    if (bool ? !["true","false"].includes(value) : !/^"[^"\\\r\n]*"$/.test(value)) return;
    if (block && tokens[i++]!=="}") return;
    arms.push({names,value});
    if (!block && tokens[i]!=="," && tokens[i]!=="}") return;
    if (tokens[i]===",") i++;
  }
  if (tokens[i+1]!=="}" || !arms.length) return;
  return {arms,end:i+2};
}

export function enumWithMatches(name:string,body:string[],ts:string,variants:string[],methods:LiteralMatch[],compat:string) {
  const qualified=methods.some(m=>m.qualified);
  const helper=qualified ? "arms" : "cases";
  if (name===helper || !methods.length) return ts;
  const lines=[ts,'import { '+helper+' } from '+JSON.stringify(compat)+';'];
  const source=["pub enum "+name+" { "+body.join(" ")+" }","impl "+name+" {"];
  const seen=new Set<string>();
  for (const {id,arms,source:method} of methods) {
    const remaining=new Set(variants);
    if (id===helper || seen.has(id) || !arms.every(arm=>arm.names.every(n=>remaining.delete(n))) || remaining.size) return ts;
    seen.add(id);
    source.push(method);
    if (qualified) {
      const rows=arms.map(({names,value})=>"    [["+names.map(n=>name+"."+n).join(", ")+"], "+value+"]");
      lines.push("export const "+id+" = arms([",rows.join(",\n"),"]);");
      continue;
    }
    const entries=arms.map(({names,value})=>"    "+(names.length===1 ? names[0] : JSON.stringify(names.join("|")))+": "+value);
    lines.push("export const "+id+" = cases("+name+", {",entries.join(",\n"),"});");
  }
  const candidate=lines.join("\n")+"\n";
  return similarity([...source,"}"].join("\n"),candidate)>=0.6 ? candidate : ts;
}
