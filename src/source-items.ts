import {Groups,RecordLayouts} from "./source-groups";
import {identifierToken,identifierName,tsName} from "./rust";

export type Row=string[];
export function ident(token:string){
  if(!identifierToken(token))throw SyntaxError("expected identifier, got "+token);
  return tsName(identifierName(token));
}
export function parts(row:Row):Row[]{
  const result:Row[]=[];
  let start=0,depth=0;
  for(let i=0;i<row.length;i++){
    if(row[i]==="<")depth++;
    if(row[i]===">")depth--;
    if(row[i]===","&&!depth){result.push(row.slice(start,i));start=i+1;}
  }
  if(start<row.length)result.push(row.slice(start));
  return result;
}
export function close(row:Row,i:number){
  let depth=0;
  for(;i<row.length;i++){
    if(row[i]==="<")depth++;
    if(row[i]===">"&&!--depth)return i;
  }
  throw SyntaxError("missing >");
}
export class Item {
  params:Row[]=[];
  generics:Row[]=[];
  result:Row=[];
  methods:Item[]=[];
  traits:Row=[];
  args:Row=[];
  assoc=new Map<string,Row>();
  constructor(readonly kind:string,readonly name:string,readonly body:Row){}
}

// Keep declarations and impls in the lexical order of the Rust source.
// Layout queries share definitions with the compiler, but never its MIR.
export class SourceItems extends RecordLayouts {
  records=new Map<string,Item>();
  traits=new Map<string,Item>();
  functions=new Map<string,Item>();
  impls:Item[]=[];
  items:Item[];
  constructor(g:Groups){
    super(g);
    this.items=this.read(g.root);
    for(const item of this.impls){
      const owner=this.records.get(item.name);
      if(owner){
        owner.methods.push(...item.methods);
        owner.traits.push(...item.traits);
      }
    }
  }
  read(row:Row,parent?:Item){
    const out:Item[]=[];
    let attrs:Row=[];
    for(let i=0;i<row.length;){
      const kind=row[i++];
      if(kind===";"||kind==="pub")continue;
      if(kind==="#"){attrs.push(row[i++]);continue;}
      if(kind==="use"){
        if(!["std","core"].includes(row[i])||row[i+2]!=="mem")throw SyntaxError("unsupported import");
        i+=5;
        continue;
      }
      if(kind==="type"&&parent){
        const end=row.indexOf(";",i);
        if(end<0)throw SyntaxError("associated type");
        parent.assoc.set(row[i],row.slice(i+2,end));
        i=end+1;
        continue;
      }
      if(!["struct","enum","trait","impl","fn"].includes(kind))throw SyntaxError("unsupported item "+kind);
      let name=kind==="impl"?"":ident(row[i++]);
      let gen:Row[]=[];
      if(row[i]==="<"){
        const end=close(row,i);
        gen=parts(row.slice(i+1,end)).filter(p=>!p[0].startsWith("'"));
        i=end+1;
      }
      let args:Row=[],trait="";
      if(kind==="impl"){
        if(row[i+1]==="for"){trait=ident(row[i]);i+=2;}
        name=ident(row[i++]);
        if(row[i]==="<"){
          const end=close(row,i);
          args=row.slice(i+1,end);
          i=end+1;
        }
      }
      const params=kind==="fn"?parts(this.g.body(row[i++])):[];
      const start=i;
      if(kind==="fn")while(i<row.length&&row[i]!==";"&&!row[i].startsWith("{"))i++;
      const body=row[i++];
      const item=new Item(kind,name,body===";"?[]:this.g.body(body));
      item.generics=gen;
      item.args=args;
      item.params=params;
      if(kind==="fn"){
        const where=row.indexOf("where",start);
        const hasWhere=where>=start&&where<i;
        if(row[start]==="->")item.result=row.slice(start+1,hasWhere?where:i-1);
        if(hasWhere)for(const bound of parts(row.slice(where+1,i-1))){
          const p=gen.find(p=>p[0]===bound[0]);
          if(p)p.push(...bound.slice(1));
        }
        if(!parent)this.functions.set(name,item);
      }else if(kind==="impl"||kind==="trait"){
        if(trait)item.traits.push(trait);
        item.methods=this.read(item.body,item);
        if(kind==="trait")this.traits.set(name,item);
        else this.impls.push(item);
      }else{
        this.records.set(name,item);
        if(kind==="struct"||!gen.length)this.declare(name,body,attrs,kind==="enum");
      }
      attrs=[];
      out.push(item);
    }
    return out;
  }
}

export function structuredProgram(g:Groups){
  if(g.root.some((t,i)=>["struct","enum","trait","impl"].includes(t)||t==="fn"&&g.root[i+2]==="<"))return true;
  for(const row of g.nodes.values()){
    for(let i=0;i<row.length;i++){
      const t=row[i];
      if((t.startsWith("[")&&row[i-1]!=="#"&&row[i-1]!=="!")||t==="is_char_boundary"||t==="<"&&row[i-2]==="fn")return true;
      if((row[i-1]==="="||row[i-1]==="move")&&["&","|","||"].includes(t))return true;
      if(t.startsWith("(")&&["let","="].includes(row[i-1])&&g.body(t).includes(","))return true;
    }
  }
  return false;
}
