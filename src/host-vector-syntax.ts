import {attributeComment,metadataAttribute} from "./item-attributes";
import {functionHeader,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {attributes,type RecordScope} from "./record-index";
import {groupEnd,itemEnd} from "./rust";
import {readDirective,type Directives,type Use} from "./use";

export type Item={row:Row;attrs:Row[];comments:Row};
export function vectorItems(tokens:Row){
  const d:Directives={uses:[],modules:[]},items:Item[]=[],header:Row=[];
  let comments:Row=[];
  for(let i=0;i<tokens.length;){
    if(tokens[i].startsWith("//")){comments.push(tokens[i++]);continue;}
    const {attrs,end}=attributes(tokens,i);
    for(const attr of attrs)comments.push(attributeComment(["#","[",...attr,"]"]));
    const kind=tokens[end],next=itemEnd(tokens,end);
    if(kind==="use"&&!attrs.length){
      if(readDirective(tokens,end,d)!==next)throw SyntaxError("invalid SIMD import");
      header.push(...comments);
    }else{
      if(!["fn","impl","struct"].includes(kind)||kind!=="struct"&&attrs.some(a=>!metadataAttribute(a)))
        throw SyntaxError("unsupported SIMD item");
      items.push({row:tokens.slice(end,next),attrs,comments});
    }
    i=next;comments=[];
  }
  return {items,header,footer:comments,uses:d.uses};
}

const globals=new Set(["Math","Array","BigInt64Array","BigUint64Array","undefined","static","yield"]);
export class VectorImports{
  readonly imports=new Map<string,string>();
  readonly functions=new Map<string,Row>();
  readonly bound=new Set<string>();
  private readonly direct=new Map<string,string>();
  private readonly usedDirect=new Set<string>();
  private readonly globs:Row[]=[];
  private readonly usedGlobs=new Set<Row>();
  constructor(readonly scope:RecordScope,uses:Use[]){
    for(const u of uses){
      const path=this.external(u.path);
      if(u.vis||u.selfImport||u.extern)throw SyntaxError("expected private standard import");
      if(u.glob){
        if(!["intrinsics::simd","simd::prelude","core_simd::simd::prelude"].includes(path))
          throw SyntaxError("unsupported SIMD glob");
        this.globs.push(u.path);
      }else{
        const key=typeName(u.local);
        if(globals.has(key)||this.direct.has(key)||path!==this.external([key]))
          throw SyntaxError("conflicting SIMD import");
        this.direct.set(key,path);
      }
    }
  }
  external(path:Row){
    const ext=this.scope.find(path)?.external;
    if(!ext||!/^(std|core)::/.test(ext))throw SyntaxError("unverified numeric path "+path.join("::"));
    return ext.slice(ext.indexOf("::")+2);
  }
  imported(key:string){
    const path=this.external([key]);
    // Unresolved globs must stay unresolved. With the library tree present
    // the resolver can verify the re-export and the actual local binding.
    if(this.direct.get(key)===path)this.usedDirect.add(key);
    else{
      const ext=this.scope.find([key])?.external;
      const targets=this.globs.filter(base=>ext&&this.scope.find([...base,key])?.external===ext);
      if(targets.length!==1)throw SyntaxError("missing or ambiguous SIMD import "+key);
      this.usedGlobs.add(targets[0]);
    }
    return path;
  }
  use(name:string,local=name){
    const prior=this.imports.get(local);
    if(this.bound.has(local)||prior&&prior!==name)throw SyntaxError("shadowed SIMD name "+local);
    this.imports.set(local,name);
    return local;
  }
  bind(name:string){
    const key=typeName(name);
    if(this.imports.has(key)||this.direct.has(key)||globals.has(key))
      throw SyntaxError("reserved SIMD identifier");
    this.bound.add(key);
    return key;
  }
  declare(row:Row){
    const fn=functionHeader(row,0);
    if(!fn||fn.generics.length||fn.predicates.length||fn.params.length||fn.result.length||
       row[fn.body]!=="{"||groupEnd(row,fn.body)!==row.length||this.functions.has(fn.name))
      throw SyntaxError("expected a parameterless vector function");
    const name=this.bind(fn.name);
    this.functions.set(name,row.slice(fn.body+1,-1));
    return name;
  }
  assertion(scalar=false){
    if(!this.scope.prelude("assert_eq")||this.scope.macro(["assert_eq"]))throw SyntaxError("unexpected assertion");
    return scalar?this.use("assert_eq","assert_scalar_eq"):this.use("assert_lanes_eq","assert_eq");
  }
  render(){
    if(!this.functions.has("main")||this.usedGlobs.size!==this.globs.length||this.usedDirect.size!==this.direct.size)
      throw SyntaxError("incomplete SIMD module");
    const names=[...this.imports].map(([local,name])=>(["Lanes","Raw","RawMut"].includes(name)?"type ":"")+name+(local===name?"":" as "+local));
    return 'import { '+names.join(", ")+' } from "@rc2ts/host";';
  }
}

// Keep narrowing at the source scalar boundary. Avoid accepting decimal
// inputs whose intermediate double falls exactly on an f32 midpoint.
export function floatLiteral(tokens:Row,kind:string,narrow=true){
  const neg=tokens[0]==="-",m=tokens.at(-1)?.match(/^((?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)(f32|f64)?$/);
  if(!m||tokens.length!==1+Number(neg)||m[2]&&m[2]!==kind||!m[2]&&!/[.eE]/.test(m[1]))
    throw SyntaxError("expected a typed floating lane");
  const code=(neg?"-":"")+m[1],n=Number(code);
  if(!Number.isFinite(n))throw SyntaxError("out-of-range float");
  if(kind==="f32"&&Math.fround(n)!==n){
    const other=2*n-Math.fround(n);
    if(Math.fround(other)===other)throw SyntaxError("ambiguous f32 midpoint");
    return narrow?"Math.fround("+code+")":code;
  }
  return code;
}

export function vectorBlock<T>(row:Row,locals:Map<string,T>,unsafe:boolean,
  statement:(stmt:Row,locals:Map<string,T>,unsafe:boolean)=>string):string{
  const lines:Row=[];
  for(let i=0;i<row.length;){
    if(row[i].startsWith("//")){lines.push(row[i++]);continue;}
    if(!unsafe&&row[i]==="unsafe"&&row[i+1]==="{"){
      const end=groupEnd(row,i+1);
      const body=vectorBlock(row.slice(i+2,end-1),new Map(locals),true,statement);
      lines.push("unsafe: {\n"+indent(body)+"\n}");
      i=end+Number(row[end]===";");
      continue;
    }
    let end=i;
    while(end<row.length&&row[end]!==";")end=["(","{","["].includes(row[end])?groupEnd(row,end):end+1;
    if(end===row.length&&row[i]==="let")throw SyntaxError("incomplete vector binding");
    const stmt=row.slice(i,end).filter(t=>{if(!t.startsWith("//"))return true;lines.push(t);return false;});
    lines.push(statement(stmt,locals,unsafe));
    i=end+1;
  }
  return lines.join("\n");
}
