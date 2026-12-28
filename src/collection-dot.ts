// gsgdt 0.1.2 DOT writer. The caller supplies std::io::Write; propagate the
// first failure immediately, including errors while writing a node table.
import type {Graph,Node} from "./collection-drawing";
import type {fmt,Result} from "./compat";

export namespace io {
  export type Result<T>=import("./compat").Result<T,Error>;
  export function other(message:string):Result<void>{return {ok:false,error:new Error(message)};}
}
export interface Write{write_str(data:string):io.Result<void>;}
export function Ok():Result<void,Error>{return {ok:true,value:undefined};}
export interface GraphvizSettings {
  graph_attrs:string|null;
  node_attrs:string|null;
  edge_attrs:string|null;
  graph_label:string|null;
}
function emit(w:Write,text:string){return w.write_str(text);}
export function writeln(w:Write,text:string){return emit(w,text+"\n");}
export function write(w:fmt.Write,text:string){return w.write_str(text);}

function escape(text:string){
  return text.replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;").replaceAll(">","&gt;");
}
function table(w:Write,n:Node){
  let result=emit(w,'<table border="0" cellborder="1" cellspacing="0">');
  if(!result.ok)return result;
  const color=n.style.title_bg===null?"":'bgcolor="'+n.style.title_bg+'"';
  result=emit(w,'<tr><td '+color+' align="center" colspan="1">'+n.title+"</td></tr>");
  if(!result.ok)return result;
  const last=n.stmts.length-1;
  const row='<tr><td align="left" balign="left">';
  if(last>0){
    result=emit(w,row);
    if(!result.ok)return result;
    for(let i=0;i<last;i++){
      result=emit(w,escape(n.stmts[i])+"<br/>");
      if(!result.ok)return result;
    }
    result=emit(w,"</td></tr>");
    if(!result.ok)return result;
  }
  if(last>=0){
    result=emit(w,n.style.last_stmt_sep?row:'<tr><td align="left">');
    if(!result.ok)return result;
    result=emit(w,escape(n.stmts[last]));
    if(!result.ok)return result;
    result=emit(w,"</td></tr>");
    if(!result.ok)return result;
  }
  return emit(w,"</table>");
}

export function write_graph(g:Graph,w:Write,settings:GraphvizSettings,subgraph:boolean){
  let result=emit(w,(subgraph?"subgraph cluster_":"digraph ")+g.name);
  if(!result.ok)return result;
  result=writeln(w," {");
  if(!result.ok)return result;
  const attrs=[settings.graph_attrs,settings.node_attrs,settings.edge_attrs];
  const names=["graph","node","edge"];
  for(let i=0;i<attrs.length;i++){
    const value=attrs[i];
    if(value===null)continue;
    result=writeln(w,"    "+names[i]+" ["+value+"];");
    if(!result.ok)return result;
  }
  if(settings.graph_label!==null){
    result=writeln(w,"    label=<"+settings.graph_label+">;");
    if(!result.ok)return result;
  }
  for(const node of g.nodes){
    result=emit(w,'    '+node.label+' [shape="none", label=<');
    if(!result.ok)return result;
    result=table(w,node);
    if(!result.ok)return result;
    result=writeln(w,">];");
    if(!result.ok)return result;
  }
  for(const edge of g.edges){
    result=writeln(w,'    '+edge.from+' -> '+edge.to+' [label="'+edge.label+'"];');
    if(!result.ok)return result;
  }
  return writeln(w,"}");
}

export function iterator<T>(items:readonly T[]){
  return {filter(test:(v:T)=>boolean){
    return {flat_map<U>(visit:(v:T)=>readonly U[]){
      return {collect(){
        const result:U[]=[];
        for(const item of items)if(test(item))for(const value of visit(item))result.push(value);
        return result;
      }};
    }};
  }};
}
