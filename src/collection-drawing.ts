// gsgdt 0.1.2 data records and rendering entry point.
import {write_graph,type GraphvizSettings,type Write} from "./collection-dot";
import type {debug_fmt} from "./debug-format";
export class NodeStyle {
  title_bg:string|null=null;
  last_stmt_sep=false;
  static default(){return new NodeStyle();}
  with_title_bg(color:string){this.title_bg=color;return this;}
}
export class Node {
  private constructor(readonly stmts:string[],readonly label:string,readonly title:string,readonly style:NodeStyle){}
  static new(stmts:string[],label:string,title:string,style:NodeStyle){return new Node(stmts,label,title,style);}
}
export class Edge {
  private constructor(readonly from:string,readonly to:string,readonly label:string){}
  static new(from:string,to:string,label:string){return new Edge(from,to,label);}
}
export class Graph{
  private constructor(readonly name:string,readonly nodes:Node[],readonly edges:Edge[]){}
  static new(name:string,nodes:Node[],edges:Edge[]){return new Graph(name,nodes,edges);}
  to_dot(w:Write,settings:GraphvizSettings,subgraph:boolean){return write_graph(this,w,settings,subgraph);}
}

// String implements fmt::Write. Only take the text after fmt has succeeded.
export class FmtBuf implements debug_fmt.Formatter {
  private text="";
  static new(){return new FmtBuf();}
  write_str(value:string):debug_fmt.Result{
    this.text+=value;
    return {ok:true,value:undefined};
  }
  unwrap(result:debug_fmt.Result){
    if(!result.ok)throw result.error;
    return this.text;
  }
  finish(){return this.text;}
  static list(values:readonly debug_fmt.Debug[],f:(value:debug_fmt.Debug)=>string){
    const items:string[]=[];
    for(const v of values)items.push(f(v));
    return items;
  }
  static debug(v:debug_fmt.Debug){const out=new FmtBuf();return out.unwrap(v.debug(out));}
}

// Advancing the first iterator before checking the second is observable.
export function* zip_labels<T extends number>(items:Iterable<T>,labels:readonly string[]):Generator<{target:T;label:string}>{
  let i=0;
  for(const item of items){
    if(i===labels.length)return;
    yield {target:item,label:labels[i++]};
  }
}

export function enumerated_rows(rows:{len():number}){
  const n=rows.len();
  return {
    map<T>(f:(i:number)=>T){const data:T[]=[];for(let i=0;i<n;i++)data.push(f(i));return data;},
    *[Symbol.iterator](){for(let i=0;i<n;i++)yield i;}
  };
}
