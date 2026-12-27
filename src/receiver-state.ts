// Scalar fields used through &mut self need shared storage when a free
// helper borrows one of them. Passing a JS number by value loses the write.
import {parts,type Row} from "./item-syntax";
import {memberName,structure,typeName} from "./record-fields";
import {typedIntegerText} from "./package-constants";
import type {Declaration} from "./record-index";
import type {Calls,FunctionPlan} from "./receiver-calls";
import type {ReceiverGraph} from "./receiver-contract";
import {equal,resolve,ty,type Type} from "./receiver-types";
import {groupEnd,tsName} from "./rust";

type Field={type:Type;cell:boolean;name:string};
export function mutableWord(t:Type){return !t.binding&&["u32","u64"].includes(t.name)&&t.borrow==="mut";}

export class ReceiverState{
  readonly fields=new Map<string,Field>();
  readonly constants=new Map<string,{type:Type;text:string;exactValue?:bigint}>();
  scalarRecord(t:Type){
    const b=t.binding;
    return !!b&&b.kind==="struct"&&!t.args.length&&!!this.graph.classes.get(b.owner)?.has(b.name);
  }
  constructor(readonly graph:ReceiverGraph,d:Declaration,names:Set<string>,readonly checked:boolean){
    if(d.row[d.start+2]===";")return;
    const fields=structure(d);
    if(!fields?.size)throw SyntaxError("expected named receiver fields");
    for(const f of fields.values()){
      const name=typeName(f.name),type=resolve(graph.ctx.scope,f.type,new Map());
      const record=this.scalarRecord(type);
      if(names.has(name)||f.vis||f.initial||type.borrow||type.args.length||
         !type.binding&&!["bool","u32","u64"].includes(type.name)||type.binding&&!record&&type.binding.kind!=="enum")
        throw SyntaxError("unsupported receiver field "+name);
      this.fields.set(name,{type,cell:record||type.name!=="bool"&&!type.binding,name});
    }
  }
  type(t:Type):string{
    if(t.borrow==="mut"&&this.scalarRecord(t)){
      this.graph.caller.compat.add("Mut");
      return "Mut<"+this.type({...t,borrow:undefined})+">";
    }
    if(mutableWord(t)){
      const storage=t.name==="u32"?"MutU32":"MutU64";
      this.graph.caller.compat.add(storage);
      return storage;
    }
    if(t.name==="Option"&&!t.binding&&t.args.length===1){
      this.graph.caller.compat.add(t.name);
      return t.name+"<"+this.type(t.args[0])+">";
    }
    if(t.name==="u64"&&!t.binding&&!t.borrow){
      this.graph.caller.compat.add(t.name);
      return t.name;
    }
    return this.graph.text(this.graph.caller,t);
  }
  constant({start,row,vis}:Declaration){
    const name=typeName(row[start+1]),type=resolve(this.graph.ctx.scope,row.slice(start+3,start+4),new Map());
    if(vis||this.constants.has(name)||type.binding||row[start+2]!==":"||row[start+4]!=="="||row.at(-1)!==";")
      throw SyntaxError("unsupported receiver constant "+name);
    let literal:string|undefined,exactValue:bigint|undefined;
    if(row.length===start+7){
      literal=typedIntegerText(row[start+5],type.name);
      if(literal&&type.name==="u64")exactValue=BigInt(literal.replaceAll("_","").slice(0,-1));
    }else if(row.length===start+9&&row[start+6]==="*"&&type.name==="u64"){
      const lhs=this.constants.get(row[start+5]),rhs=typedIntegerText(row[start+7],"u64");
      if(lhs?.exactValue!==undefined&&rhs){
        exactValue=lhs.exactValue*BigInt(rhs.replaceAll("_","").slice(0,-1));
        if(exactValue>0xffff_ffff_ffff_ffffn)throw SyntaxError("constant multiplication overflow");
        literal=lhs.text+" * "+rhs;
      }
    }
    if(!literal)throw SyntaxError("unsupported receiver constant "+name);
    this.constants.set(name,{type,text:name,exactValue});
    return "const "+name+": "+this.type(type)+" = "+literal+";";
  }
  constructorText(){
    if(!this.fields.size)return;
    const params=[...this.fields.values()].map(({type,cell,name})=>{
      const storage=this.type(cell?{...type,borrow:"mut"}:type);
      return "private readonly "+name+": "+storage;
    });
    return "private constructor("+params.join(", ")+") { super(); }";
  }
  cell(type:Type,text:string){
    return "new "+this.type({...type,borrow:"mut"})+"("+text+(this.checked||type.binding?"":", false")+")";
  }
  initializer(plan:FunctionPlan,body:Row=plan.fn.body!,caller?:Calls){
    if(!this.fields.size){
      if(body.join(" ")!=="Self")throw SyntaxError("expected unit constructor");
      return "";
    }
    if(body[0]!=="Self"||body[1]!=="{"||groupEnd(body,1)!==body.length)throw SyntaxError("expected Self initializer");
    const values=new Map<string,string>();
    for(const row of parts(body.slice(2,-1),true)){
      const key=memberName(row[0]),field=this.fields.get(key);
      if(field?.cell&&field.type.binding&&row.length===5&&row[1]===":"&&row[3]==="::"){
        const b=field.type.binding,cls=this.graph.classes.get(b.owner)?.get(b.name);
        const ctor=this.graph.ctx.scope.find([row[2]]);
        if(values.has(key)||!ctor||ctor.owner!==b.owner||ctor.name!==b.name||
           !cls?.items.some(item=>item.code&&item.d.vis==="pub"&&item.d.row[item.d.start+1]===row[4]))
          throw SyntaxError("unknown receiver constant "+row[4]);
        values.set(key,this.cell(field.type,this.type(field.type)+"."+memberName(row[4])));
        continue;
      }
      if(!field||values.has(key)||row.length!==1&&(row[1]!==":"||row.length!==3))throw SyntaxError("invalid field "+key);
      const source=row.at(-1)!,i=plan.fn.params.findIndex(p=>p.name===source);
      const value=i>=0?{type:plan.params[i],text:tsName(source)}:this.constants.get(source);
      const local=caller?.locals.get(source);
      if(local&&i<0){
        if(row.length!==1||local.mutable||local.provider||!equal(local.type,field.type)||!caller!.copy(local.type))
          throw SyntaxError("invalid local initializer "+source);
        values.set(key,field.cell?this.cell(field.type,local.text):local.text);
        continue;
      }
      let text=value?.text;
      if(!value&&!field.type.binding)text=field.type.name==="bool"&&["true","false"].includes(source)?source:typedIntegerText(source,field.type.name);
      if(!text||value&&!equal(value.type,field.type))throw SyntaxError("invalid receiver initializer "+source);
      values.set(key,field.cell?this.cell(field.type,text):text);
    }
    if(values.size!==this.fields.size)throw SyntaxError("incomplete receiver initializer");
    return [...this.fields.keys()].map(name=>values.get(name)!).join(", ");
  }
  member(row:Row,plan:FunctionPlan){
    const borrow=row[0]==="&"&&row[1]==="mut";
    const place=borrow?row.slice(2):row;
    if(place[0]!=="self"||place[1]!=="."||place.length!==3)return;
    const name=memberName(place[2]),field=this.fields.get(name);
    if(!plan.fn.receiver||!field||borrow&&(!field.cell||plan.fn.receiver!=="mut"))
      throw SyntaxError("invalid access to self."+name);
    const text="this."+name;
    return borrow?{type:{...field.type,borrow:"mut" as const},text,place:"self."+name}:
      {type:field.type,text:field.cell?text+".v":text};
  }
}
