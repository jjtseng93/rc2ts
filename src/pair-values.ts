import {parts,top} from "./fragment";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

type Kind="element"|"index"|"flag"|"vector"|"set"|"pair";
type Value={code:string;kind:Kind;mutable?:boolean};
const operators=new Map([["==","eq"],["<","lt"],["<=","le"],[">","gt"],[">=","ge"],["+","add"],["-","sub"]]);
const comparisons=new Set(["==","<",">"]);

// A typed subset for Copy pairs. The scalar arithmetic calls the Rust
// operator implementations. Native arithmetic is restricted to indices.
export class PairValues{
  readonly vars=new Map<string,Value>();
  constructor(readonly param:string,readonly set:string,readonly writable:boolean){}
  fork(){
    const env=new PairValues(this.param,this.set,this.writable);
    for(const [name,value] of this.vars)env.vars.set(name,value);
    return env;
  }
  bind(name:string,kind:Kind,mutable=false){
    need(!this.vars.has(name)&&!["self","this","Vec","Ord",this.set,this.param].includes(name),"shadowed pair variable");
    this.vars.set(typeName(name),{code:name,kind,mutable});
    return name;
  }
  pair(row:Row,kind:"element"|"set"="element"){
    const m=shape(row,"(@x,@y)");
    need(m,"expected a pair");
    return "["+this.bind(m.x,kind)+", "+this.bind(m.y,kind)+"]";
  }
  require(row:Row,kind:Kind){
    const v=this.read(row);
    need(v.kind===kind,"expected "+kind+", got "+v.kind);
    return v.code;
  }
  read(row:Row):Value{
    need(row.length,"missing expression");
    if(row.length===1){
      if(row[0]==="self")return {kind:"set",code:"this",mutable:this.writable};
      if(row[0]==="0"||row[0]==="1")return {kind:"index",code:row[0]};
      const v=this.vars.get(row[0]);
      need(v,"unbound pair variable "+row[0]);return v;
    }
    if(row[0]==="("&&groupEnd(row,0)===row.length){
      const args=parts(row.slice(1,-1));
      if(args.length===1)return this.read(args[0]);
      need(args.length===2,"expected pair literal");
      return {kind:"pair",code:"["+args.map(r=>this.require(r,"element")).join(", ")+"]"};
    }
    let split=-1;
    for(let i=0;i<row.length;){
      const op=row[i];
      if(comparisons.has(op)){split=i;break;}
      if(op==="+"||op==="-")split=i;
      i=["(","["].includes(op)?groupEnd(row,i):i+1;
    }
    if(split>=0){
      const left=this.read(row.slice(0,split)),cmp=comparisons.has(row[split]);
      const end=split+(row[split+1]==="="?2:1),op=row.slice(split,end).join("");
      const rhs=row.slice(end),method=operators.get(op);
      need(method&&(left.kind==="element"||left.kind==="index"),"unexpected arithmetic operator");
      const kind=cmp?"flag":left.kind;
      if(left.kind==="index"){
        need(op===">"||op==="+","unsupported index arithmetic");
        return {kind,code:left.code+" "+op+" "+this.require(rhs,"index")};
      }
      const right=shape(rhs,`${this.param}::default()`)?`this.${this.param}.default()`:this.require(rhs,"element");
      return {kind,code:`${left.code}.${method}(${right})`};
    }
    if(shape(row,"Vec::new()"))return {kind:"vector",code:`Vec.new<[${this.param}, ${this.param}]>()`};
    if(row[0]==="Ord"&&row[1]==="::"&&row[2]==="max"&&row[3]==="("&&groupEnd(row,3)===row.length){
      const args=parts(row.slice(4,-1));
      need(args.length===2,"expected two maximum operands");
      return {kind:"element",code:"Ord.max("+args.map(r=>this.require(r,"element")).join(", ")+")"};
    }
    if(row.at(-1)==="0"&&row.at(-2)==="."){
      const base=this.read(row.slice(0,-2));
      need(base.kind==="set","expected pair set");
      return {kind:"vector",code:base.code+"._0",mutable:base.mutable};
    }
    const dot=top(row,".");
    need(dot<row.length&&row[dot+2]==="("&&groupEnd(row,dot+2)===row.length,"unsupported pair expression");
    const receiver=this.read(row.slice(0,dot)),method=row[dot+1],args=row.slice(dot+3,-1);
    if(receiver.kind==="vector"&&method==="partition_point"){
      need(shape(args.slice(0,8),"|&(@a,@b)|"),"unverified partition callback");
      const inner=this.fork(),pair=inner.pair(args.slice(2,7));
      const predicate=inner.require(args.slice(8),"flag");
      return {kind:"index",code:`${receiver.code}.partition_point((${pair}) => ${predicate})`};
    }
    need(receiver.kind==="element"&&["min","max"].includes(method),"unsupported pair method");
    return {kind:"element",code:`${receiver.code}.${method}(${this.require(args,"element")})`};
  }
}
