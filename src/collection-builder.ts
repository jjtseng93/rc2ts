// Construct a local integer-keyed record, then populate its vectors through
// the standard entry API. Keep each loop and each update in source order.
import {outside,parts,type Row} from "./item-syntax";
import type {Method} from "./receiver-types";
import {indent} from "./record-code";
import {memberName,typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {recordInitializer} from "./record-syntax";
import {groupEnd} from "./rust";

export class CollectionBuilder {
  readonly buckets=new Set<string>();
  readonly indices=new Set<string>();
  readonly used=new Set<string>();
  private table="";
  constructor(readonly name:string,readonly map:string,readonly max:string){}
  field(key:string,type:Row){
    if(type.join(" ")==="usize"){this.indices.add(key);return "usize";}
    if(!shape(type,"@map<usize,Vec<usize>>",{map:this.map}))throw SyntaxError("unsupported vector map field");
    this.buckets.add(key);
    return this.map+"<usize, Vec<usize>>";
  }
  private expr(row:Row,vars:Set<string>,checked=false):string{
    if(row.length===1&&vars.has(row[0]))return row[0];
    if(row.length===1&&/^\d+$/.test(row[0])&&Number.isSafeInteger(Number(row[0])))return String(Number(row[0]));
    if(this.table&&row.length===3&&row[0]===this.table&&row[1]==="."&&this.indices.has(row[2]))return row.join("");
    const add=outside(row,"+");
    if(add<row.length){
      const sum=this.expr(row.slice(0,add),vars)+" + "+this.expr(row.slice(add+1),vars);
      return checked?sum:"usize("+sum+")";
    }
    if(row[0]===this.max&&row[1]==="("&&groupEnd(row,1)===row.length){
      const args=parts(row.slice(2,-1),true);
      if(args.length===2){
        this.used.add(this.max);
        return row[0]+"("+args.map(a=>this.expr(a,vars,true)).join(", ")+")";
      }
    }
    throw SyntaxError("unknown index expression "+row.join(" "));
  }
  private sequence(tokens:Row,vars:Set<string>,inputs:Set<string>,frozen=new Set<string>()):string{
    const result:Row=[];
    for(let i=0;i<tokens.length;){
      if(tokens[i]==="for"){
        const open=outside(tokens,"{",i),head=tokens.slice(i,open);
        if(open===tokens.length)throw SyntaxError("missing loop body");
        const end=groupEnd(tokens,open),inner=new Set(vars),immutable=new Set(frozen);
        function bind(id:string){
          if(inner.has(id)||inputs.has(id))throw SyntaxError("duplicate loop binding");
          inner.add(typeName(id));
          return id;
        }
        const pair=shape(head,"for &(@a,@b) in @source");
        const range=shape(head,"for @i in 0..@var.@key",{var:this.table});
        let header="";
        if(pair&&inputs.has(pair.source)){
          header="for (const ["+bind(pair.a)+", "+bind(pair.b)+"] of "+pair.source+")";
        }else if(range&&this.indices.has(range.key)){
          const v=bind(range.i);
          immutable.add(range.key);
          header="for (let "+v+" = 0; "+v+" < "+range.var+"."+range.key+"; "+v+"++)";
        }else throw SyntaxError("unsupported collection loop");
        if(inner.has(this.table)||inner.has(this.max))throw SyntaxError("shadowed table or operation");
        result.push(header+" {\n"+indent(this.sequence(tokens.slice(open+1,end-1),inner,inputs,immutable))+"\n}");
        i=end;
        continue;
      }
      const end=outside(tokens,";",i),stmt=tokens.slice(i,end);
      if(end===tokens.length||stmt[0]!==this.table||stmt[1]!==".")throw SyntaxError("expected table update");
      const key=stmt[2],place=this.table+"."+key;
      if(stmt[3]==="="&&this.indices.has(key)&&!frozen.has(key)){
        result.push(place+" = "+this.expr(stmt.slice(4),vars)+";");
      }else if(stmt[3]==="."&&stmt[4]==="entry"&&stmt[5]==="("&&this.buckets.has(key)){
        const next=groupEnd(stmt,5),arg=this.expr(stmt.slice(6,next-1),vars);
        if(stmt.slice(next,next+4).join("")!==".or_default()")throw SyntaxError("unsupported map entry");
        const tail=stmt.slice(next+4);
        if(tail.length&&(tail[0]!=="."||tail[1]!=="push"||tail[2]!=="("||groupEnd(tail,2)!==tail.length))
          throw SyntaxError("unsupported map vector update");
        const push=tail.length?".push("+this.expr(tail.slice(3,-1),vars)+")":"";
        result.push(place+".entry("+arg+").or_default()"+push+";");
      }else throw SyntaxError("invalid collection update");
      i=end+1;
    }
    return result.join("\n");
  }
  factory(f:Method){
    this.table="";
    const vars=new Set<string>(),inputs=new Set<string>(),row=f.body!;
    const params=f.params.map(p=>{
      const key=typeName(p.name);
      if([this.map,this.max,this.name,"usize","Vec"].includes(key)||vars.has(key)||inputs.has(key))
        throw SyntaxError("shadowed index argument");
      if(p.type.join("")==="usize"){vars.add(key);return key+": usize";}
      if(shape(p.type,"&[(usize,usize)]")){inputs.add(key);return key+": readonly [usize, usize][]";}
      throw SyntaxError("unsupported collection input");
    });
    if(row[0]!=="let"||row[1]!=="mut"||row[3]!=="="||![this.name,"Self"].includes(row[4])||row[5]!=="{")
      throw SyntaxError("expected mutable record initializer");
    const key=typeName(row[2]),next=groupEnd(row,5);
    if(row[next]!==";"||row.at(-1)!==key||vars.has(key)||inputs.has(key)||[this.name,this.max,this.map,"usize"].includes(key))
      throw SyntaxError("invalid table binding");
    const init=recordInitializer(row.slice(6,next-1),[...this.indices,...this.buckets]);
    if(init.base)throw SyntaxError("record update in collection constructor");
    const fields=init.fields.map(({key,value,shorthand})=>{
      if(this.buckets.has(key)){
        if(!shape(value,"@map::default()",{map:this.map}))throw SyntaxError("unsupported map initializer");
        return key+": "+this.map+".default(),";
      }
      const code=this.expr(value,vars);
      return (shorthand?key:key+": "+code)+",";
    });
    this.table=key;
    const loop=this.sequence(row.slice(next+1,-1),vars,inputs);
    const body=["let "+key+": "+this.name+"Data = {",indent(fields.join("\n")),"};",loop,"return new "+this.name+"("+key+");"];
    return "static "+memberName(f.name)+"("+params.join(", ")+"): "+this.name+" {\n"+indent(body.join("\n"))+"\n}";
  }
  accessor(m:Method,result:string){
    const read=shape(m.body!,"self.@key");
    if(read&&this.indices.has(read.key)&&result==="usize")return "this.self."+read.key;
    const lookup=shape(m.body!,"self.@key[&@arg].iter().cloned()");
    if(lookup&&this.buckets.has(lookup.key)&&m.params.some(p=>p.name===lookup.arg)&&result==="Iterator<usize>")
      return "this.self."+lookup.key+".index("+lookup.arg+").iter().cloned()";
    throw SyntaxError("unsupported collection read");
  }
}
