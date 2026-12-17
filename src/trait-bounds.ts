import { groupEnd, tsName } from "./rust";

type Lookup = (path:string[])=>{name:string;identity:string;lifetimes:number;arity:number};

// Compare resolved Rust paths before erasing shared references in TypeScript.
export class BoundReader {
  i=0;
  constructor(readonly tokens:string[],readonly region:string,readonly lookup:Lookup) {}
  take(word:string) {
    if (this.tokens[this.i]!==word) return false;
    this.i++;
    return true;
  }
  expect(...words:string[]) {
    for (const word of words) if (!this.take(word))
      throw new SyntaxError("trait 約束需要 "+word+"，遇到 "+this.tokens[this.i]);
  }
  id() {
    const name=this.tokens[this.i++];
    if (!name || !/^[a-zA-Z_]\w*$/.test(name) || tsName(name)!==name)
      throw new SyntaxError("無效的 trait 約束名稱 "+name);
    return name;
  }
  type():{ts:string;key:string} {
    const borrowed=this.take("&");
    if (borrowed) this.expect("'",this.region);
    const path=[this.id()];
    while (this.take("::")) path.push(this.id());
    const ref=this.lookup(path);
    const args:string[]=[],keys:string[]=[];
    if (ref.lifetimes || ref.arity) {
      this.expect("<");
      if (ref.lifetimes===1) {
        this.expect("'",this.region);
        args.push("$"+this.region);
      } else if (ref.lifetimes) throw new SyntaxError("多重生命週期 "+ref.name);
      for (let n=0;n<ref.arity;n++) {
        if (args.length) this.expect(",");
        const arg=this.type();
        args.push(arg.ts);
        keys.push(arg.key);
      }
      this.expect(">");
    }
    return {ts:ref.name+(args.length ? "<"+args.join(", ")+">" : ""),
      key:JSON.stringify([borrowed,ref.identity,keys])};
  }
  // Only accept the concrete default of a single-argument result bound.
  result(field:string,key:string) {
    this.expect("type",field,":");
    this.id();
    this.expect("<");
    const constraint=this.type();
    this.expect(">","=");
    const fallback=this.type();
    this.expect(";");
    if (constraint.key!==key || fallback.key!==key)
      throw new SyntaxError("關聯型別不符合父 trait "+field);
    return fallback.ts;
  }
  methods(field:string) {
    const methods=new Map<string,string>();
    while (this.i<this.tokens.length) {
      this.expect("fn");
      const name=this.id(),args=new Map<string,string>();
      this.expect("(","&","self");
      while (this.take(",") && this.tokens[this.i]!==")") {
        const arg=this.id();
        if (args.has(arg)) throw new SyntaxError("重複參數 "+arg);
        this.expect(":");
        args.set(arg,this.type().ts);
      }
      this.expect(")","->","Self","::",field);
      if (this.tokens[this.i]==="{") this.i=groupEnd(this.tokens,this.i);
      else this.expect(";");
      if (methods.has(name)) throw new SyntaxError("重複方法 "+name);
      const params=[...args].map(([id,type])=>id+": "+type);
      methods.set(name,"    "+name+"("+params.join(", ")+"): R["+JSON.stringify(field)+"];");
    }
    if (!methods.size) throw new SyntaxError("找不到關聯型別方法 "+field);
    return [...methods.values()].join("\n");
  }
}

// Parse a trait's leading associated type constrained by an imported
// alias. Self::X must refer to the same slot X on both backends.
export function contextBinding(tokens:string[],regions:string[]) {
  const brace=tokens.indexOf("{");
  if (brace<0) throw new SyntaxError("缺少 trait 本體");
  const reader=new BoundReader(tokens.slice(brace+1),"",()=>{throw new SyntaxError("預期 Self 關聯型別")});
  reader.expect("type");
  const slot=reader.id();
  reader.expect(":");
  const alias=reader.id();
  reader.expect("<","'");
  const region=reader.id();
  if (!regions.includes(region)) throw new SyntaxError("未宣告的生命週期 "+region);
  const fields=new Set<string>();
  while (reader.take(",") && reader.tokens[reader.i]!==">") {
    const field=reader.id();
    if (fields.has(field) || field===slot) throw new SyntaxError("重複關聯型別 "+field);
    reader.expect("=","Self","::",field);
    fields.add(field);
  }
  reader.expect(">",";");
  if (!fields.size || reader.i!==reader.tokens.length) throw new SyntaxError("無法確認關聯型別約束 "+alias);
  return {slot,alias,region,fields,parents:tokens.slice(0,brace)};
}

// Ignore local functions and methods inside default bodies.
export function methodOffset(body:string[],name:string) {
  let offset=-1;
  for (let i=0;i<body.length;i++) {
    if (["(","[","{"].includes(body[i])) { i=groupEnd(body,i)-1; continue; }
    if (body[i]!=="fn" || body[i+1]!==name) continue;
    if (offset>=0) throw new SyntaxError("重複的上下文方法 "+name);
    offset=i+2;
  }
  return offset;
}

export function contextResult(body:string[],offset:number,fields:Set<string>,ts:string,owner:string,name:string,args:string[],
    region?:{name:string;argument:(id:string,actual:string)=>boolean}) {
  const reader=new BoundReader(body,"",()=>{throw new SyntaxError("不支援的上下文型別");});
  reader.i=offset;
  function slot() {
    reader.expect("Self","::");
    const id=reader.id();
    if (!fields.has(id)) throw new SyntaxError("未知的關聯型別 "+id);
    return 'Self["'+id+'"]';
  }
  reader.expect("(","&","self");
  const params=["this: Self"];
  while (reader.take(",") && body[reader.i]!==")") {
    const param=reader.id();
    reader.expect(":");
    const actual=args[params.length-1];
    let type:string;
    if (region && body[reader.i]!=="Self" && body[reader.i+1]==="<") {
      const id=reader.id();
      reader.expect("<","'",region.name,">");
      if (!actual || !region.argument(id,actual)) throw new SyntaxError("上下文泛型引數不符 "+name);
      type=id+"<$"+region.name+">";
    } else {
      type=reader.take("bool") ? "bool" : reader.take("u128") ? "u128" : reader.take("i8") ? "i8" : slot();
      if (actual!==type) throw new SyntaxError("上下文引數型別不符 "+name);
    }
    params.push(param+": "+type);
  }
  reader.expect(")","->");
  const optional=reader.take("Option");
  if (optional) reader.expect("<");
  let result=optional && body[reader.i]!=="Self" ? reader.id() : slot();
  if (optional) {
    reader.expect(">");
    result="Option<"+result+">";
  }
  const provided=body[reader.i]==="{";
  if (!provided) reader.expect(";");
  else params[0]="this: Self & this";
  const lines=ts.split("\n");
  const start=lines.indexOf(region ? "export type "+owner+"<$"+region.name+", Self extends Types> = {" :
    "export abstract class "+owner+"<Self extends Types> {");
  const stop=lines.indexOf("}",start+1);
  if (args.length!==params.length-1 || start<0 || stop<0 || (region && provided) ||
      !lines.slice(start,stop).includes((provided || region ? "    " : "    abstract ")+name+"("+params.join(", ")+"): "+result+(provided ? " {" : ";")))
    throw new SyntaxError("上下文方法匯出不符 "+name);
  return result;
}
