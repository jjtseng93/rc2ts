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
