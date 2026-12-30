// A caller can depend on a small, executable part of an otherwise
// untranslated Rust module. Compile its real definitions, in declaration
// order, in the provider's own configured scope. Never replace an existing
// output or make missing complete modules appear to have compiled.
import {attributes,declaration,type RecordIndex,type RecordScope,type RecordBinding} from "./record-index";
import {groupEnd,itemEnd,identifierName} from "./rust";
import {visibility,type Use} from "./use";
import {bodyDeclaration,type FnItem} from "./body-declarations";
import {ensure} from "./body-inputs";
import {exportsValue,freeFunction} from "./body-providers";
import {ident} from "./body-values";
import {sameBinding} from "./input-shapes";
import {similarity} from "./similarity";
import type {Row} from "./item-syntax";

type Compile=(source:Row,index:RecordIndex,active:ReadonlySet<RecordScope>)=>string;
type Member={row:Row;fn?:string;imports?:Use[]};
function declarations(scope:RecordScope){
  const {tokens,items}=scope.source();
  const members:Member[]=[],functions=new Map<string,Row>();
  for(let i=0;i<tokens.length;){
    if(tokens[i]==="#"&&tokens[i+1]==="!"&&tokens[i+2]==="["){i=groupEnd(tokens,i+2);continue;}
    const k=visibility(tokens,attributes(tokens,i).end).end;
    const end=itemEnd(tokens,k);
    ensure(end>i,"invalid function provider boundary");
    const row=tokens.slice(i,end),member:Member={row};
    members.push(member);
    const fn=k+Number(tokens[k]==="const");
    if(tokens[fn]==="fn"){
      const name=identifierName(tokens[fn+1]),decl=items.get(name);
      ensure(!functions.has(name)&&decl&&decl.row.length===row.length&&row.every((v,j)=>v===decl.row[j]),
        "ambiguous function source "+name);
      functions.set(name,row);
      member.fn=name;
    }else if(tokens[k]==="use"){
      const d=bodyDeclaration(declaration(row));
      ensure(d.kind==="use"&&!d.uses.some(u=>u.glob),"unsupported glob in function provider");
      member.imports=d.uses;
    }
    i=end;
  }
  return {members,functions};
}
function direct(u:Use){
  const row=["use"];
  for(const part of u.path){
    if(row.length>1)row.push("::");
    row.push(part);
  }
  if(u.local!==u.path.at(-1))row.push("as",u.local);
  return [...row,";"];
}
function selected(scope:RecordScope,root:string){
  const {members,functions}=declarations(scope);
  const uses=new Set<string>(),active=new Set<string>(),done=new Set<string>();
  function collect(name:string){
    ensure(!active.has(name),"cyclic function projection "+name);
    if(done.has(name))return;
    const row=functions.get(name);
    ensure(row,"missing function source "+name);
    active.add(name);
    // Include references passed as function values as well as direct
    // calls. A qualified path or field does not use a bare item name.
    const start=declaration(row).start;
    const header=start+Number(row[start]==="const")+1;
    for(let i=header+1;i<row.length;i++){
      const ref=identifierName(row[i]);
      if(row[i-1]==="."||row[i-1]==="::")continue;
      uses.add(ref);
      if(functions.has(ref))collect(ref);
    }
    active.delete(name);
    done.add(name);
  }
  collect(root);
  ensure([...scope.source().items.keys()].some(name=>!done.has(name)),"missing complete function provider "+scope.id);
  const output:Row=[];
  for(const member of members){
    if(member.fn&&done.has(member.fn))output.push(...member.row);
    if(!member.imports)continue;
    const included=member.imports.filter(u=>uses.has(u.local));
    if(!included.length)continue;
    ensure(!included.some(u=>u.vis||u.extern||u.local==="_"),"unsupported function provider import");
    if(included.length===member.imports.length)output.push(...member.row);
    else{
      ensure(!declaration(member.row).attrs.length,"unverified partial import attributes");
      for(const u of included)output.push(...direct(u));
    }
  }
  return output;
}
function context(ctx:RecordIndex,scope:RecordScope):RecordIndex{
  // Link nested value dependencies for the actual consumer. Inputs,
  // includes and inline modules need their own output path and resolver.
  function unsupported():never{throw SyntaxError("unverified function provider dependency");}
  return {scope,env:ctx.env,load:ctx.load,provide:ctx.provide,link:ctx.link,
    verifyValueExport(path,b){
      const def=scope.find(path);
      ensure(def&&sameBinding(def,b)&&def.owner===def.via,"unverified projected value "+path.join("::"));
    },
    testExport:unsupported,inputs:unsupported,contractType:unsupported,contractExport:unsupported,
    typeImport:unsupported,includeText:unsupported,relative:unsupported};
}
export function functionProvider(ctx:RecordIndex,active:ReadonlySet<RecordScope>,compile:Compile){
  return (b:RecordBinding,fn:FnItem)=>{
    const {owner,name}=b;
    ensure(ctx.verifyValueExport&&b.kind==="fn"&&owner.local&&owner===b.via&&
      owner.id.split("::")[0]===ctx.scope.id.split("::")[0]&&owner!==ctx.scope&&
      owner.file!==ctx.scope.file&&!active.has(owner),"missing executable provider "+owner.id+"::"+name);
    const source=selected(owner,name);
    const code=compile(source,context(ctx,owner),new Set([...active,owner]));
    ensure(exportsValue(code,ident(name)),"unexported projected function "+name);
    freeFunction(code,fn);
    ensure(similarity(source.join(" "),code)>=.6,"function provider below similarity threshold "+owner.id+"::"+name);
    return ctx.provide(owner,"fn."+name,code);
  };
}
