import type {Groups} from "./source-groups";
import {readDirective,type Directives} from "./use";

const modules=new Set(["std::env","std::fs","std::process","std::io"]);
const functions=new Set(["std::env::args","std::env::var","std::fs::read_to_string","std::process::exit"]);
export function readerPath(path:string){
  return path==="std::fs::File"||path==="std::io::BufReader"||path==="std::io::BufRead"||path==="std::io::Read";
}
export function standardFilePath(path:string){
  return modules.has(path)||functions.has(path)||readerPath(path)||path==="std::collections::VecDeque"||path==="std::path::PathBuf";
}

// Match tokens, not substrings of comments or string literals. Keep the
// scalar nth(..).and_then(..) / as_deref() path for numeric CLI options.
export function textOperations(row:string[]){
  for(let i=0;i<row.length;i++){
    const t=row[i];
    if(t==="Vec"&&(row[i+1]==="<"||row[i+1]==="::")||t==="vec"&&row[i+1]==="!")return true;
    if(t==="read_to_string"||t==="BufReader"||t==="VecDeque"||t==="File"&&row[i+1]==="::"&&row[i+2]==="open")return true;
    if(t==="main"&&row[i-1]==="fn"&&row[i+1]?.startsWith("(")){
      const at=i+(row[i+1]==="("?3:2);
      if(row[at]==="->"&&row[at+1]==="Result")return true;
    }
    if((t==="exit"||t==="args")&&row[i+1]==="as")return true;
    if(t==="exit"&&row[i+1]?.startsWith("(")&&row[i-1]!=="fn")return true;
    if(t==="args"&&row[i+1]?.startsWith("(")&&row[i-1]!=="fn"){
      const at=i+(row[i+1]==="("?3:2);
      if(row[at]!=="."||row[at+1]!=="nth")return true;
    }
  }
  return false;
}

// Both the source translator and the target compiler resolve grouped and
// aliased imports with the project's Rust use-tree parser.
export function fileImports(g:Groups){
  const directives:Directives={uses:[],modules:[]};
  const root:string[]=[];
  for(let i=0;i<g.root.length;){
    if(g.root[i]!=="use"){root.push(g.root[i++]);continue;}
    const end=g.root.indexOf(";",i);
    if(end<0)throw SyntaxError("expected ; after use");
    readDirective(g.flat(g.root.slice(i,end+1)),0,directives,(use,_leaf,alias)=>{
      if(alias!==undefined)use.renamed=true;
    });
    i=end+1;
  }
  g.root=root;
  return directives.uses;
}
