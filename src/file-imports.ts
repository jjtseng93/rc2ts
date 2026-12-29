import type {Groups} from "./source-groups";
import {readDirective,type Directives} from "./use";

const modules=new Set(["std::env","std::fs","std::process","std::io"]);
const functions=new Set(["std::env::args","std::env::var","std::fs::read_to_string","std::process::exit"]);
export function standardFilePath(path:string){
  return modules.has(path)||functions.has(path);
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
    readDirective(g.flat(g.root.slice(i,end+1)),0,directives);
    i=end+1;
  }
  g.root=root;
  return directives.uses;
}
