// Host-side source loading for one binary crate. Both translators consume
// the same dependency order. A target program never opens a source module.
import {existsSync,realpathSync,statSync} from "node:fs";
import {dirname,join,resolve,sep} from "node:path";
import {Groups} from "./source-groups";
import {decodeSource} from "./package-library";
import {mappedFile} from "./mapped-file";
import {fileImports} from "./file-imports";
import {identifierToken} from "./rust-tokens";
import {configuredItems,hostCfg} from "./rust";

export class ToolUnit {
  readonly imports=new Map<string,string>();
  constructor(readonly id:string,readonly file:string,readonly source:string){}
}
export type ModuleLoader=(file:string,source:string)=>ToolUnit[]|undefined;

function scope(id:string,path:string[]){
  if(path[0]==="")return "";
  const names=id.split("::");
  let i=0;
  if(path[0]==="self")i++;
  else if(path[0]==="super"){
    while(path[i]==="super"){
      if(names.length===1)throw SyntaxError("E0433 too many leading super keywords");
      names.pop();
      i++;
    }
  }else{
    names.length=1;
    if(path[0]==="crate")i++;
  }
  return names.concat(path.slice(i,-1)).join("::");
}

export function toolModules(input:string,source:string,cfg:ReadonlySet<string>=hostCfg()){
  if(!input||input==="-"||!source.includes("mod")||!source.includes("main"))return;
  const root=resolve(input),base=realpathSync(dirname(root));
  const units=new Map<string,ToolUnit>(),files=new Set<string>();
  function visit(file:string,id:string,dir:string,text:string){
    const real=realpathSync(file);
    if(!real.startsWith(base+sep))throw SyntaxError("source module outside crate: "+file);
    if(files.has(real))throw SyntaxError("duplicate source module "+file);
    files.add(real);
    const g=new Groups(text);
    if(g.root.includes("#")){
      const configured=configuredItems(g.flat(),cfg);
      if(configured.inactive)throw SyntaxError("inactive source module "+id);
      g.regroup(configured.tokens);
    }
    const body:string[]=[],children:string[]=[];
    for(let i=0;i<g.root.length;){
      const at=g.root[i]==="pub"?i+1:i;
      if(g.root[at]==="mod"&&g.root[at+2]===";"){
        const name=g.root[at+1];
        if(!identifierToken(name)||children.includes(name))throw SyntaxError("invalid or duplicate module "+name);
        children.push(name);
        i=at+3;
      }else body.push(g.root[i++]);
    }
    if(id==="crate"&&(!children.length||!body.some((t,i)=>t==="main"&&body[i-1]==="fn")))return;
    g.root=body;
    const unit=new ToolUnit(id,file,g.render(body));
    units.set(id,unit);
    for(const use of fileImports(g)){
      const path=use.path;
      if(path.length<2||["","std","alloc","core"].includes(path[0]))continue;
      unit.imports.set(use.local,scope(id,path));
    }
    // A qualified call needs the same visibility and signature checks as
    // a named import. Keep its full Rust spelling as the lookup key.
    for(const row of g.nodes.values()){
      for(let i=0;i<row.length;i++){
        if(row[i-1]==="::"||row[i+1]!=="::")continue;
        const child=children.includes(row[i]);
        if(!child&&!["crate","self","super"].includes(row[i]))continue;
        const path=[row[i]];
        while(row[i+1]==="::"&&identifierToken(row[i+2])){path.push(row[i+2]);i+=2;}
        if(row[i+1]?.startsWith("(")&&path.length>1){
          const target=child?scope(id,["self",...path]):scope(id,path);
          if(target!==id)unit.imports.set(path.join("::"),target);
        }
      }
    }
    for(const child of children){
      const next=join(dir,child);
      const candidates=[next+".rs",join(next,"mod.rs")].filter(p=>existsSync(p)&&statSync(p).isFile());
      if(!candidates.length)throw SyntaxError("E0583 file not found for module "+child);
      if(candidates.length>1)throw SyntaxError("E0761 module "+child+" found at both "+candidates.join(" and "));
      const path=candidates[0];
      if(!realpathSync(path).startsWith(base+sep))throw SyntaxError("source module outside crate: "+path);
      visit(path,id+"::"+child,next,decodeSource(mappedFile(path)));
    }
  }
  visit(root,"crate",dirname(root),source);
  if(!units.size)return;
  const sorted:ToolUnit[]=[],done=new Set<string>(),stack=new Set<string>();
  function add(id:string){
    if(done.has(id))return;
    if(stack.has(id))throw SyntaxError("cyclic tool module import "+id);
    const unit=units.get(id);
    if(!unit)throw SyntaxError("E0432 unresolved module "+id);
    stack.add(id);
    for(const dependency of unit.imports.values())add(dependency);
    stack.delete(id);
    done.add(id);
    sorted.push(unit);
  }
  for(const id of units.keys())if(id!=="crate")add(id);
  add("crate");
  return sorted;
}
