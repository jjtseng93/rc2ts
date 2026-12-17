import {groupEnd,tsName} from "./rust";

// A public tuple field maps to the same named slot as a one-value variant.
// Validate record literals against the definition, including forward references.
export function vectorMethods(tokens:string[],start:number,name:string,element:string,
    variants:Map<string,string[]>,bindings:Set<string>,standard:(names:string[])=>boolean,construct=false) {
  let pos=start;
  function take(t:string) {
    if (tokens[pos]!==t) return false;
    pos++;
    return true;
  }
  function expect(...parts:string[]) {
    for (const t of parts) if (!take(t)) throw new SyntaxError("向量建構式預期 "+t+"，讀到 "+tokens[pos]);
  }
  function id() {
    const s=tokens[pos++];
    if (!s || !/^[A-Za-z_]\w*$/.test(s) || tsName(s)!==s || ["__proto__","prototype","constructor"].includes(s))
      throw new SyntaxError("不支援的向量建構識別字 "+s);
    return s;
  }
  function local() {
    const s=id();
    if (bindings.has(s) || ["self","Self","Vec","usize","isize","_"].includes(s))
      throw new SyntaxError("向量區域名稱衝突 "+s);
    return s;
  }
  function schema() {
    for (let i=0;i<tokens.length;i++) {
      if (["(","[","{"].includes(tokens[i])) { i=groupEnd(tokens,i)-1; continue; }
      if (tokens[i]!=="struct" || tokens[i+1]!==element || tokens[i+2]!=="{") continue;
      const fields=new Map<string,string>();
      const saved=pos;
      pos=i+3;
      while (!take("}")) {
        expect("pub");
        const key=id();
        expect(":");
        if (fields.has(key)) throw new SyntaxError("重複的向量元素欄位 "+key);
        fields.set(key,id());
        if (!take(",")) { expect("}"); break; }
      }
      pos=saved;
      return fields;
    }
    throw new SyntaxError("找不到向量元素結構 "+element);
  }
  let elementFields:Map<string,string>|undefined;
  function record(receiver:boolean,index?:string) {
    const fields=new Map(elementFields ??=schema()),values:string[]=[];
    expect(element,"{");
    while (!take("}")) {
      const key=id(),type=fields.get(key);
      if (!type) throw new SyntaxError("未知或重複的向量欄位 "+key);
      fields.delete(key);
      expect(":");
      let value:string;
      if (type==="isize" || type==="usize") {
        if (index && type==="isize" && take(index)) {
          expect("as",type);
          value=index+" as "+type;
        } else {
          const negative=type==="isize" && take("-");
          const n=tokens[pos++];
          if (!/^(0|[1-9]\d*)$/.test(n) || !Number.isSafeInteger(Number(n)))
            throw new SyntaxError("無法確認向量欄位整數 "+key);
          value=(negative ? "-" : "")+n;
        }
      } else if (type===name) {
        if (receiver && take("self")) value="this";
        else { expect(name,"::","new","(",")"); value=name+".new()"; }
      } else {
        expect(type,"::");
        const member=id();
        if (!variants.get(type)?.includes(member)) throw new SyntaxError("未知的向量列舉值 "+member);
        value=type+"."+member;
      }
      values.push(key+": "+value);
      if (!take(",")) {expect("}");break;}
    }
    if (fields.size) throw new SyntaxError("向量元素缺少欄位");
    const literal="{ "+values.join(", ")+" }";
    return construct ? "new "+element+"("+literal+")" : literal;
  }
  const methods=new Set<string>(),lines:string[]=[];
  let usesSize=false;
  expect("impl",name,"{");
  while (!take("}")) {
    expect("pub","fn");
    const method=take("new") ? "new" : id();
    if (methods.has(method)) throw new SyntaxError("重複的向量方法 "+method);
    if (method==="v") throw new SyntaxError("向量欄位與方法名稱衝突");
    methods.add(method);
    expect("(");
    const receiver=take("self"),size=!receiver && tokens[pos]!==")" ? local() : undefined;
    if (size) { expect(":","usize"); usesSize=true; }
    expect(")","->","Self","{");
    lines.push("    "+(receiver ? "" : "static ")+method+"("+(size ? size+": usize" : "")+") {");
    let value:string;
    if (size) {
      expect("let","mut");
      const list=local();
      expect("=","Vec","::","with_capacity","(",size,")",";","for");
      const index=local();
      if (new Set([list,index,size]).size!==3) throw new SyntaxError("不支援向量變數遮蔽");
      expect("in","0","..",size,"{",list,".","push","(");
      const item=record(false,index);
      expect(")",";","}","Self","(",list,")");
      lines.push("        let "+list+" = Vec.with_capacity<"+element+">("+size+");",
        "        for (let "+index+" = 0; "+index+" < "+size+"; "+index+"++) {",
        "            "+list+".push("+item+");","        }");
      value=list;
    } else {
      expect("Self","(");
      if (take("Vec")) {
        expect("::","new","(",")");
        value="Vec.new()";
      } else {
        if (!standard(["vec"])) throw new SyntaxError("無法確認標準 vec 巨集");
        expect("vec","!","[");
        value="["+record(receiver)+"]";
        expect("]");
      }
      expect(")");
    }
    expect("}");
    if (method==="new" && (receiver || size || value!=="Vec.new()"))
      throw new SyntaxError("向量 new 必須建立空集合");
    lines.push("        return new "+name+"("+value+");","    }");
  }
  if (!methods.has("new")) throw new SyntaxError("缺少空向量建構式");
  return {lines,end:pos,usesSize,elementFields,methods};
}

// A record factory replacing one scalar can also implement the derived
// recursive clone when passed the original scalar. Prove the entire body
// before reusing it, including the identity of every copied field.
export function vectorCopy(tokens:string[],start:number,wrapper:string,fields:Map<string,string>,
    copyEnums:Set<string>) {
  const record=tokens[start],method=tokens[start+4],key=tokens[start+6],other=tokens[start+10];
  const scalar=fields.get(key);
  if (!scalar || !["isize","usize"].includes(scalar) || key===other ||
      ![key,method,other].every(s=>s && /^[a-zA-Z_]\w*$/.test(s) && tsName(s)===s &&
        !["__proto__","constructor","_","Self"].includes(s))) return;
  const args=key+" : "+scalar+" , "+other+" : & "+record;
  const values=[key],parts=[key];
  let recursive=false;
  for (const [field,type] of fields) {
    if (field===key) continue;
    const clone=type===wrapper;
    if (!clone && !copyEnums.has(type) && !["isize","usize"].includes(type)) return;
    recursive ||= clone;
    parts.push(field+" : "+other+" . "+field+(clone ? " . clone ( )" : ""));
    values.push(field+": "+other+"."+field+(clone ? ".clone()" : ""));
  }
  const end=groupEnd(tokens,start+1);
  const item=record==="t" ? "entry" : "t";
  const expected=record+" { pub fn "+method+" ( "+args+" ) -> Self { Self { "+parts.join(" , ")+" } } }";
  if (!recursive || tokens.slice(start,end).join(" ")!==expected) return;
  const signature=method+"("+key+": "+scalar+", "+other+": "+record+"): "+record;
  return {
    end,key,method,signature,values,
    clone:"    clone() { return this.map("+wrapper+", "+item+" => "+record+"."+method+"("+item+"."+key+", "+item+")); }",
    factory:[
      "export const "+record+" = {",
      "    "+signature+" {",
      "        return { "+values.join(", ")+" };",
      "    }",
      "};",
    ].join("\n"),
  };
}
