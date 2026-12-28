// Opaque addresses supplied by a caller that has linked the C library.
// A number from Bun FFI must be lossless before conversion to bigint.
// The table models registration alone. It does not call these functions.
export interface LinkedSymbol {
  name:string;
  abi:string;
  signature:string;
  address:bigint;
}
export type Alias={name:string;target:string};

function canonical(source:string,aliases:readonly Alias[]){
  const text=source.trim(),middle=text.indexOf(")");
  if(!text.startsWith("(")||middle<1||text.slice(middle+1,middle+3)!=="->")throw Error("bad C signature "+source);
  const names=new Set<string>();
  const fields=text.slice(1,middle);
  const list:string[]=[];
  if(fields)for(const field of fields.split(",")){
    const colon=field.indexOf(":"),name=field.slice(0,colon).trim();
    if(colon<1||!/^[_A-Za-z]\w*$/.test(name)||names.has(name))throw Error("bad C argument "+field);
    names.add(name);
    list.push(abiType(field.slice(colon+1),aliases,false));
  }
  return "("+list.join(",")+")->"+abiType(text.slice(middle+3),aliases,true);
}

function abiType(source:string,aliases:readonly Alias[],output:boolean){
  const row=source.trim().split(/\s+/),leaf=row.pop();
  if(!leaf)throw Error("missing C type");
  if(leaf==="()"&&!row.length&&output)return "void";
  let name=leaf;
  for(const a of aliases)if(a.name===leaf){name=a.target;break;}
  if(!/^([iu](8|16|32|64|128|size)|f(16|32|64|128)|c_int|c_void)$/.test(name))throw Error("unknown C type "+name);
  if(!row.length&&name==="c_void")throw Error("bare c_void");
  for(const ptr of row)if(ptr!=="*mut"&&ptr!=="*const"&&ptr!=="&mut")throw Error("invalid pointer "+ptr);
  return row.join("")+name;
}

export class JITBuilder {
  private readonly symbols=new Map<string,bigint>();
  private readonly linked=new Map<string,LinkedSymbol>();
  constructor(input:readonly LinkedSymbol[]){
    for(const symbol of input){
      if(this.linked.has(symbol.name))throw Error("duplicate definition "+symbol.name);
      if(symbol.abi!=="C"||typeof symbol.address!=="bigint"||symbol.address<=0n||symbol.address>0xffff_ffff_ffff_ffffn)
        throw Error("invalid C symbol "+symbol.name);
      this.linked.set(symbol.name,{name:symbol.name,abi:symbol.abi,signature:symbol.signature,address:symbol.address});
    }
  }
  link(declarations:readonly string[],aliases:readonly Alias[]){
    const linked:LinkedSymbol[]=[],seen=new Set<string>();
    for(const decl of declarations){
      const start=decl.indexOf("("),name=decl.slice(0,start);
      if(start<1||seen.has(name))throw Error("invalid C declaration "+decl);
      seen.add(name);
      const sym=this.linked.get(name);
      if(!sym)throw Error("missing C symbol "+name);
      if(canonical(sym.signature,[])!==canonical(decl.slice(start),aliases))throw Error("C signature mismatch "+name);
      linked.push(sym);
    }
    return linked;
  }
  symbol(name:string,ptr:bigint){this.symbols.set(name,ptr);return this;}
  address(name:string){return this.symbols.get(name);}
  names(){return Array.from(this.symbols.keys());}
}
