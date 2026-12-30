import {Groups} from "./source-groups";
import {readDirective,type Directives} from "./use";
import {metadataAttribute} from "./item-attributes";
import {functionHeader} from "./item-syntax";
import {orderedOperations} from "./ordered-slices";

const modules=new Set(["std::env","std::fs","std::process","std::io","std::path"]);
const functions=new Set(["std::env::args","std::env::var","std::fs::read_to_string","std::fs::read","std::fs::metadata","std::process::exit"]);
export function readerPath(path:string){
  return path==="std::fs::File"||path==="std::io::BufReader"||path==="std::io::BufRead"||path==="std::io::Read";
}
export function standardFilePath(path:string){
  return modules.has(path)||functions.has(path)||readerPath(path)||path==="std::collections::VecDeque"||
    path==="std::path::PathBuf"||path==="std::path::Path"||path==="std::fs::Metadata";
}

// Match tokens, not substrings of comments or string literals. Keep the
// scalar nth(..).and_then(..) / as_deref() path for numeric CLI options.
export function textOperations(row:string[]){
  if(orderedOperations(row))return true;
  for(let i=0;i<row.length;i++){
    const t=row[i];
    if(t==="chars"&&row[i-1]==="."&&row.includes("map"))return true;
    if(t==="#"&&row[i+1]==="["&&row[i+2]==="test"&&row[i+3]==="]")return true;
    if(t==="write"&&row[i+1]==="!"||t==="chunks"&&row[i-1]==="."||t==="extern"&&row[i+1]==="crate"&&row[i+2]==="alloc")return true;
    if(t==="Vec"&&(row[i+1]==="<"||row[i+1]==="::")||t==="vec"&&row[i+1]==="!")return true;
    if(t==="path"&&row[i-1]==="::"&&row[i-2]==="std"||
       (t==="Path"||t==="PathBuf")&&(row[i+1]==="as"||row[i+1]==="::")||
       t==="metadata"&&(row[i-1]==="::"||row[i-1]==="."||row[i+1]==="as"||row[i+1]?.startsWith("(")&&row[i-1]!=="fn"))return true;
    if((t==="iter"||t==="into_iter")&&row[i-1]==="."&&row[i+1]?.startsWith("(")){
      const next=i+(row[i+1]==="("?3:2);
      if(row[next]==="."&&row[next+1]==="map")return true;
    }
    if(t==="read_to_string"||t==="read"&&row[i-1]==="::"&&row[i-2]==="fs"||
       t==="BufReader"||t==="VecDeque"||t==="File"&&row[i+1]==="::"&&row[i+2]==="open")return true;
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

// In a tool using explicit alloc/core imports the supported operations
// are the same with either prelude. Only discard a conditional attribute
// when its sole possible effect is no_std. Never erase other attributes.
function optionalNoStd(g:Groups,group:string){
  const body=g.body(group);
  if(body.length===1)return body[0]==="no_std";
  if(body.length!==2||body[0]!=="cfg_attr"||!body[1].startsWith("("))return false;
  const args=g.body(body[1]),comma=args.indexOf(",");
  return comma>0&&args[comma+1]==="no_std"&&(args.length===comma+2||
    args.length===comma+3&&args[comma+2]===",");
}
export function standardType(path:string){
  if(path==="alloc::string::String"||path==="alloc::String"||path==="std::string::String")return "String";
  if(path==="alloc::vec::Vec"||path==="alloc::Vec"||path==="std::vec::Vec")return "Vec";
  if(path==="core::fmt::Write"||path==="std::fmt::Write")return "Write";
  return "";
}

function fileAttribute(g:Groups,group:string,item:string){
  const attr=g.flat(g.body(group));
  if(metadataAttribute(attr))return true;
  if(item!=="struct"||attr[0]!=="derive"||attr[1]!=="("||attr.at(-1)!==")")return false;
  for(const t of attr.slice(2,-1)){
    if(!["Clone","Copy","Debug","PartialEq","Eq",","].includes(t))throw SyntaxError("不支援的 derive");
  }
  return true;
}
// Normalize only type positions. An unrelated local with the same name
// as an import must keep its spelling.
export function fileType(row:string[],aliases:Map<string,string>){
  const head=row[0];
  const local=aliases.get(head);
  if(local==="Vec"||local==="String"){
    const resolved=row.slice(1);
    resolved.unshift(String(local));
    return resolved;
  }
  if((head==="alloc"||head==="std")&&row[1]==="::"){
    const length=row[3]==="::"?5:3;
    const type=standardType(row.slice(0,length).join(""));
    if(type){
      const resolved=row.slice(length);
      resolved.unshift(String(type));
      return resolved;
    }
  }
  return row;
}
export function standardCall(path:string){
  const i=path.lastIndexOf("::");
  if(i<0)return path;
  const key=standardType(path.slice(0,i));
  return key?key+path.slice(i):path;
}

// Both the source translator and the target compiler resolve grouped and
// aliased imports with the project's Rust use-tree parser.
export function fileImports(g:Groups,tests?:string[][]){
  if(!(g instanceof Groups))throw TypeError("expected file source");
  const directives:Directives={uses:[],modules:[]};
  const row=g.root;
  const root:string[]=[];
  for(let cursor=0;cursor<row.length;){
    const i=Number(cursor),item=row.at(i)!;
    // A free #[test] function is absent from the ordinary executable.
    // Preserve supported test bodies separately in source output, without
    // adding callable symbols or test dependencies to the main program.
    if(item==="#"&&row[i+1]?.startsWith("[")&&g.body(row[i+1]).join("")==="test"){
      let at=i+2;
      while(row[at]==="#"&&row[at+1]?.startsWith("["))at+=2;
      if(row[at]==="pub")at++;
      const fn=functionHeader(row,at,g);
      if(!fn||fn.name==="main"||fn.params.length||fn.generics.length||!row.at(fn.body)?.startsWith("{"))
        throw SyntaxError("expected #[test] on a separate parameterless function");
      if(!fn.result.length)tests?.push(row.slice(at,fn.body+1));
      cursor=fn.body+1;
      continue;
    }
    if(item==="#"&&row[i+1]==="!"&&row[i+2]?.startsWith("[")&&!root.length&&optionalNoStd(g,row[i+2])){
      cursor=i+3;continue;
    }
    if(item==="#"&&row[i+1]?.startsWith("[")&&fileAttribute(g,row[i+1],row[i+(row[i+2]==="pub"?3:2)])){
      cursor=i+2;continue;
    }
    if(item==="extern"&&row[i+1]==="crate"&&["alloc","core"].includes(row[i+2])&&row[i+3]===";"){
      cursor=i+4;continue;
    }
    if(item==="impl"&&row[i+1]==="Default"&&row[i+2]==="for"&&row[i+4]?.startsWith("{")){
      const methods=g.body(row[i+4]);
      if(methods.length!==6||methods[0]!=="fn"||methods[1]!=="default"||g.body(methods[2]).length||
         methods[3]!=="->"||methods[4]!=="Self"||!methods[5].startsWith("{"))
        throw SyntaxError("expected fn default() -> Self");
      methods.unshift("pub");
      root.push("impl",row[i+3],row[i+4]);
      cursor=i+5;continue;
    }
    if(item!=="use"){root.push(item);cursor=i+1;continue;}
    const end=row.indexOf(";",i);
    if(end<0)throw SyntaxError("expected ; after use");
    readDirective(g.flat(row.slice(i,end+1)),0,directives,(use,_leaf,alias)=>{
      if(alias!==undefined)use.renamed=true;
    });
    cursor=end+1;
  }
  g.root=root;
  return directives.uses;
}
