// A macro can define a static borrowed record rather than a function.
// Expand it with the ordinary Rust rule matcher. Only consume the actual
// initializer, including the definition-site paths and block-local imports.
import {StaticProvider,innerOption,staticText} from "./host-static-provider";
import {attributeComment,metadataAttribute} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {pathAt,typeName} from "./record-fields";
import {attributes,type RecordIndex,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {recordInitializer} from "./record-syntax";
import {groupEnd} from "./rust";
import {readDirective,type Directives} from "./use";

function standard(scope:RecordScope,name:string){
  if(!scope.prelude(name)||scope.macro([name]))throw SyntaxError("shadowed "+name);
}
function plain(data:Row,notes:Row){
  return data.filter(t=>{
    if(!t.startsWith("//"))return true;
    notes.push(t);
    return false;
  });
}

export class Initializer {
  private helpers=new Set<string>();
  private globs:Row[]=[];
  constructor(private table:StaticProvider,private id:string,private native:Set<string>){}
  private value(row:Row,expected:Row):string{
    const scope=this.table.index.scope;
    if(!row.length)throw SyntaxError("empty initializer");
    if(staticText(expected)){
      // Tool lints form their static name from two identifiers. Resolve
      // only standard macros and keep the source's tool prefix verbatim.
      const concat=shape(row,'&concat!(stringify!(@tool),"::",stringify!(@item))',{item:this.id});
      if(concat){
        standard(scope,"concat");standard(scope,"stringify");
        return JSON.stringify(concat.tool+"::"+this.id);
      }
      if(shape(row,"stringify!(@item)",{item:this.id})){
        standard(scope,"stringify");
        return JSON.stringify(this.id);
      }
      const value=row.length===1?stringToken(row[0]):undefined;
      if(value===undefined||!value.isWellFormed())throw SyntaxError("expected a UTF-8 string");
      return JSON.stringify(value);
    }
    if(expected.join(" ")==="bool"&&row.length===1&&["true","false"].includes(row[0]))return row[0];
    if(expected.join(" ")==="usize"&&row.length===1&&/^[0-9][0-9_]*$/.test(row[0])){
      const n=Number(row[0].replaceAll("_",""));
      if(!Number.isSafeInteger(n))throw SyntaxError("unsafe static integer");
      return String(n);
    }
    const inner=innerOption(expected);
    if(inner&&row[0]==="Some"&&row[1]==="("&&groupEnd(row,1)===row.length){
      standard(scope,"Some");
      this.native.add("Some");
      return "Some("+this.value(row.slice(2,-1),inner)+")";
    }
    if(expected[0]==="("&&row[0]==="("&&groupEnd(row,0)===row.length){
      const types=parts(expected.slice(1,-1)),args=parts(row.slice(1,-1),true);
      if(types.length!==args.length)throw SyntaxError("wrong tuple arity");
      return "Object.freeze(["+types.map((t,i)=>this.value(args[i],t)).join(", ")+"] as const)";
    }
    if(row[1]==="("&&this.helpers.has(row[0])){
      const end=groupEnd(row,1),args=parts(row.slice(2,end-1),true);
      const suffix=end<row.length?shape(row.slice(end),".@method()"):undefined;
      if(end!==row.length&&!suffix)throw SyntaxError("unsupported factory result update");
      return this.table.call(row[0],args,expected,suffix?.method,(r,t)=>this.value(r,t));
    }
    const {path,end}=pathAt(row);
    if(end!==row.length)throw SyntaxError("expected a static path");
    if(this.table.symbol(expected)){
      const text=scope.find(path)?.symbolValue;
      if(text===undefined)throw SyntaxError("unknown interned symbol");
      return JSON.stringify(text);
    }
    const matches=[scope.variant(path)];
    if(path.length===1){
      if(scope.find(path)||this.helpers.has(path[0]))throw SyntaxError("shadowed variant");
      for(const glob of this.globs)matches.push(scope.variant([...glob,...path]));
    }
    const targets=matches.filter(b=>!!b);
    if(targets.length!==1)throw SyntaxError("ambiguous variant "+path.join("::"));
    return this.table.variant(expected,targets[0]);
  }

  render(row:Row,origin="crate",exported=true){
    const {owner,index:{scope},fields,defaults,required,name}=this.table;
    const a=attributes(row),uses:Directives={uses:[],modules:[]};
    if(a.attrs.length&&(a.attrs.some(attr=>!metadataAttribute(attr))||row[a.end]!=="use"))
      throw SyntaxError("unsupported block-local import");
    const end=row[a.end]==="use"?readDirective(row,a.end,uses):a.end;
    for(const u of uses.uses){
      const b=scope.find(u.path);
      if(!b||u.vis||u.selfImport||u.extern)throw SyntaxError("unresolved static helper");
      if(u.glob&&b.kind==="enum")this.globs.push(u.path);
      else if(!u.glob&&b.owner===owner&&b.kind==="fn"&&u.local===b.name&&!this.helpers.has(b.name))
        this.helpers.add(b.name);
      else throw SyntaxError("invalid static import "+u.local);
    }
    if(row[end]!=="&"||row[end+1]!==origin||row[end+2]!=="::"||row[end+3]!==name||row[end+4]!=="{"||groupEnd(row,end+4)!==row.length)
      throw SyntaxError("expected a borrowed record initializer");
    const data=recordInitializer(row.slice(end+5,-1),fields.keys(),defaults);
    if(!data.base||data.base.length)throw SyntaxError("expected trailing field defaults");
    const args:Row=[],options:Row=[];
    for(const f of data.fields){
      const code=this.value(f.value,fields.get(f.key)!.type);
      if(args.length<required.length){
        if(f.key!==required[args.length])throw SyntaxError("unexpected positional field");
        args.push(code);
      }else options.push(f.key+": "+code);
    }
    if(options.length)args.push("{ "+options.join(", ")+" }");
    return (exported?"export ":"")+"const "+this.id+" = new "+name+"("+args.join(", ")+");";
  }
}

function vector(block:Row,table:StaticProvider,names:Set<string>){
  const scope=table.index.scope,head:Row=[],tail:Row=[],open=block.indexOf("[");
  if(open<0)throw SyntaxError("expected a vector literal");
  const end=groupEnd(block,open);
  const c=shape(plain(block.slice(0,open+1),head),"pub mod @module { use super::*; pub fn @fn() -> crate::@alias { vec![");
  if(!c||plain(block.slice(end),tail).join("")!=="}}")throw SyntaxError("expected a public static vector");
  standard(scope,"vec");
  const b=scope.find(["crate",c.alias]);
  if(!b||b.owner!==table.owner||b.name!==c.alias||b.kind!=="type")throw SyntaxError("invalid vector alias");
  const mod=typeName(c.module),fn=typeName(c.fn);
  if(names.has(mod)||names.has(fn))throw SyntaxError("shadowed vector member");
  const values:Row=[];
  let comma=false,count=0;
  for(const t of block.slice(open+1,end-1)){
    if(t.startsWith("//"))values.push(t);
    else if(comma&&t===",")comma=false;
    else if(!comma&&names.has(t)){
      values.push(t+",");
      comma=true;
      count++;
    }else throw SyntaxError("unresolved static or missing comma "+t);
  }
  if(!count)throw SyntaxError("empty static vector");
  table.vector(c.alias);
  const body="export function "+fn+"(): "+c.alias+" {\n"+indent("return [\n"+indent(values.join("\n"))+"\n];")+"\n}";
  names.add(mod);
  return [...head,"export namespace "+mod+" {\n"+indent(body)+"\n}",...tail].join("\n");
}

function render(tokens:Row,index:RecordIndex,compat:string){
  const {scope}=index,d:Directives={uses:[],modules:[]};
  let i=0,block:Row|undefined,table:StaticProvider|undefined;
  const header:Row=[],output:Row=[],names=new Set<string>(),native=new Set<string>();
  while(i<tokens.length){
    if(tokens[i].startsWith("//")){header.push(tokens[i++]);continue;}
    if(tokens[i]!=="use")break;
    i=readDirective(tokens,i,d);
  }
  if(tokens[i]==="pub"&&tokens[i+1]==="mod"&&tokens[i+3]==="{"){
    const end=groupEnd(tokens,i+3);
    block=tokens.slice(i,end);
    i=end;
  }
  if(tokens[i+1]!=="!"||tokens[i+2]!=="{")return;
  const local=tokens[i],macro=scope.macro([local]);
  if(!macro||!macro.owner.local||macro.owner===scope)return;
  const aliases=new Map<string,string>();
  let imported=false;
  for(const u of d.uses){
    if(u.glob||u.vis||u.selfImport||u.extern)return;
    if(u.local===local){
      const m=scope.macro(u.path);
      if(imported||m?.owner!==macro.owner||m.name!==macro.name)return;
      imported=true;
    }else{
      const b=scope.find(u.path),resolved=scope.find([u.local]);
      if(!b||b.kind!=="enum"||resolved?.name!==b.name||resolved.owner!==b.owner||aliases.has(b.name))return;
      aliases.set(b.name,typeName(u.local));
    }
  }
  if(!imported)return;
  while(i<tokens.length){
    if(tokens[i].startsWith("//")){output.push(tokens[i++]);continue;}
    if(tokens[i]!==local||tokens[i+1]!=="!"||tokens[i+2]!=="{")return;
    const end=groupEnd(tokens,i+2),source=tokens.slice(i+3,end-1);
    const input=source.filter(t=>!t.startsWith("//")),expanded=scope.expand([local],input);
    if(!expanded)return;
    const a=attributes(expanded);
    if(!a.attrs.every(attr=>metadataAttribute(attr)))return;
    // Preserve the position of forwarded #[doc] between line comments.
    let forwarded=0;
    for(let j=0;j<source.length;j++){
      if(source[j].startsWith("//"))output.push(source[j]);
      if(source[j]==="#"&&source[j+1]==="["){
        const limit=groupEnd(source,j+1),attr=source.slice(j+2,limit-1);
        if(a.attrs[forwarded++]?.join(" ")!==attr.join(" "))return;
        output.push(attributeComment(source.slice(j,limit)));
        j=limit-1;
      }
    }
    if(forwarded!==a.attrs.length)return;
    const row=expanded.slice(a.end),c=shape(row.slice(0,10),"pub static @key:&crate::@record={");
    if(!c||groupEnd(row,9)!==row.length-1||row.at(-1)!==";")return;
    const key=typeName(c.key),binding=scope.find(["crate",c.record]);
    const item=scope.find([key]);
    if(names.has(key)||binding?.owner!==macro.owner||binding.name!==c.record||binding.kind!=="struct"||
       item&&(item.kind!=="static"||item.owner!==scope||item.name!==key))return;
    table??=new StaticProvider(index,macro.owner,c.record,compat,aliases);
    if(table.name!==c.record)return;
    names.add(key);
    output.push(new Initializer(table,key,native).render(row.slice(10,-2)),"");
    i=end;
  }
  if(!table)return;
  if(block)header.push(vector(block,table,names),"");
  for(const name of aliases.keys())if(!table.used.has(name))return;
  for(const name of [...table.used,...native]){
    const id=aliases.get(name)??name;
    if(names.has(id))return;
    names.add(id);
  }
  if(names.has("Object")||table.freezes&&names.has("Readonly"))return;
  const importedName=(name:string)=>name+(aliases.has(name)&&aliases.get(name)!==name?" as "+aliases.get(name):"");
  const {spec,outside}=table.publish();
  const imports:Row=[];
  const projected=[...new Set([...aliases.keys(),...table.used])].filter(name=>!outside.has(name));
  imports.push('import { '+projected.map(importedName).join(", ")+' } from '+JSON.stringify(spec)+';');
  for(const [name,path] of outside)if(table.used.has(name))imports.push('import { '+importedName(name)+' } from '+JSON.stringify(path)+';');
  if(native.size)imports.push('import { '+[...native].join(", ")+' } from '+JSON.stringify(compat)+';');
  // Some(Object.freeze(record)) leaves the builtin result unknown in
  // native Bun. Freeze before sharing and return the original typed value.
  if(table.freezes)imports.push("", "function $freeze<T extends object>(record: T): Readonly<T> {",
    "    Object.freeze(record);", "    return record;", "}");
  return [...imports,"",...header,...output].join("\n");
}

export function staticRecords(tokens:Row,index:()=>RecordIndex,compat:string){
  if(!tokens.includes("!")||!tokens.includes("use")||!tokens.some((t,i)=>t==="!"&&tokens[i+1]==="{"))return;
  try{return render(tokens,index(),compat);}
  catch(error){
    if(!(error instanceof SyntaxError))throw error;
  }
}
