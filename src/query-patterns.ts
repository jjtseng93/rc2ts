// Split match arms at their actual Rust boundaries. Braced arms need no
// comma. A grouped alternative may not introduce different bindings.
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {typeName,type Variant} from "./record-fields";
import {need} from "./traversal-model";

export type Arms=ReturnType<typeof arms>;
export function until(c:MethodSyntax,end:string){
  const tokens:Row=[];
  while(c.peek()!==undefined&&c.peek()!==end){
    const open=c.peek(),close=open==="("?")":open==="{"?"}":open==="["?"]":null;
    if(close)tokens.push(open,...c.group(open),close);
    else tokens.push(c.take());
  }
  return tokens;
}
export function arms(body:Row){
  const c=new MethodSyntax(body),result:{patterns:Row[];body:Row}[]=[];
  while(c.peek()!==undefined){
    const lhs=new MethodSyntax(until(c,"=>")),patterns:Row[]=[];
    do{patterns.push(until(lhs,"|"));}while(lhs.accept("|"));
    c.need("=>");
    const block=c.peek()==="{",arm=block?c.group("{"):until(c,",");
    if(block)c.accept(",");
    else if(c.peek()!==undefined)c.need(",");
    result.push({patterns,body:arm});
  }
  return result;
}
export type Domain={path:string;variants:Map<string,Variant>;bare?:boolean};
export type Binding={name:string;source:string};

// A tuple constructor names its first payload field. Subsequent
// positions append the index. A field guard narrows both TS and Native
// without reading a heterogeneous positional array.
export function position(name:string,i:number){return name+(i===0?"":String(i));}

export function pattern(row:Row,domain:Domain){
  const c=new MethodSyntax(row);
  for(const component of domain.path.split("::"))c.need(component,"::");
  const name=c.take(),v=domain.variants.get(name);
  need(v,"undeclared match variant "+name);
  const names:Binding[]=[];
  if(c.peek()==="("){
    const args=parts(c.group("("));
    need(v.tuple,"expected tuple variant "+name);
    if(args.length!==1||args[0].join("")!==".."){
      need(v.tuple.length===args.length,"tuple variant arity");
      args.forEach((arg,i)=>{
        const a=new MethodSyntax(arg);
        if(a.accept("_")){a.done();return;}
        a.accept("ref");
        names.push({name:typeName(a.take()),source:"."+position(name,i)});
        a.done();
      });
    }
  }else if(c.peek()==="{"){
    const fields=parts(c.group("{"));
    need(v.fields&&fields.length===v.fields.size,"struct variant fields");
    for(const field of fields){
      need(field.length===1&&v.fields.has(field[0]),"unverified field");
      names.push({name:typeName(field[0]),source:"."+field[0]});
    }
  }else need(!v.tuple&&!v.fields,"expected unit variant "+name);
  c.done();
  return {name,names};
}

export function cases(rows:Arms,domain:Domain,value:string,special:Map<Row,string>,body:(arm:Row,names:Binding[])=>Row){
  const left=new Set(domain.variants.keys()),out:Row=[];
  for(const [i,arm] of rows.entries()){
    let fields:Binding[]=[];
    if(arm.patterns.length===1&&arm.patterns[0].join("")==="_"){
      need(i===rows.length-1,"non-final wildcard");
      left.clear();
      out.push("default:");
    }else{
      for(const row of arm.patterns){
        const {name,names}=pattern(row,domain);
        need(left.delete(name)&&(!names.length||arm.patterns.length===1),"overlapping or binding pattern");
        const key=special.get(arm.body)??(domain.variants.get(name)?.tuple?names[0]?.source.slice(1):undefined);
        const guard=domain.bare?JSON.stringify(name):key?JSON.stringify(key)+" in "+value:value+".tag === "+JSON.stringify(name);
        out.push("case "+guard+":");
        fields=names.map(b=>({...b,source:value+b.source}));
      }
    }
    const lines=body(arm.body,fields);
    if(lines.length){
      out[out.length-1]+=" {";
      out.push(...indent(lines),"    break;","}");
    }else out[out.length-1]+=" break;";
  }
  need(!left.size,"missing variants "+[...left].join());
  return out;
}

export function indent(rows:Row){
  return rows.map(row=>"    "+row);
}
