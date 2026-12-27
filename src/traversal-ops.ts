// Named access to graph operations is constrained by each method's actual
// trait bounds. Local records remain records, including stack entries.
import {outside,parts,type Row} from "./item-syntax";
import type {Method} from "./receiver-types";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {recordInitializer} from "./record-syntax";
import {groupEnd} from "./rust";
import {fieldName,itemType,need,type Context,type Model} from "./traversal-model";

export type Scope=Map<string,string>;
const native=new Map([
  ["push",1],["pop",0],["last_mut",0],["reverse",0],["insert",1],["contains",1],
  ["iter",0],["by_ref",0],["extend",1],["filter",1],["debug_set",0],["entry",1],["finish",0],
]);
export class Ops {
  readonly locals=new Map<string,string[]>();
  readonly uses=new Map<string,string>();
  readonly slots=new Set<string>();
  readonly visitor=new Map<string,number>();
  constructor(readonly ctx:Context,readonly m:Model|undefined,readonly fn:Method,readonly vars:Row,
    readonly traits:Row,readonly notes:(end:number)=>Row){
    for(const p of fn.params)if(p.type[0]==="&"&&p.type[1]==="mut")this.slots.add(p.name);
  }
  type(row:Row){return itemType(row,this.ctx,this.vars,this.m);}
  name(id:string,vars:Scope){
    need(vars.has(id),"unknown traversal variable "+id);
    return id;
  }
  bind(id:string,vars:Scope,ty="",mutable=false){
    need(!["self","None","Some","Vec","Stack","Lifo","ControlFlow","IndexVec","DenseBitSet","assert","undefined"].includes(id)&&
      !this.ctx.types.has(id)&&!this.ctx.functions.has(id),"shadowed traversal value "+id);
    if(mutable)this.slots.add(id);
    vars.set(typeName(id),ty);
    return id;
  }
  private call(method:string,n:number,owner:string){
    const api=this.ctx.contract.methods.get(method);
    if(api){
      need(this.traits.includes(api.owner)&&api.params===n,"method outside traversal bounds");
      return;
    }
    const own=this.m?.impl.flatMap(i=>i.methods).find(f=>f.name===method);
    if(owner==="self"&&own){need(own.params.length===n&&own.receiver,"incorrect self call");return;}
    if(this.visitor.has(method)){need(this.visitor.get(method)===n,"wrong visitor arity");return;}
    need(native.get(method)===n,"unsupported traversal operation "+method);
    if(["push","pop","last_mut","reverse","insert","extend","entry","finish"].includes(method))
      need(owner==="self"||this.slots.has(owner),"mutation through shared input "+owner);
  }
  private construct(owner:string,row:Row,vars:Scope){
    const m=owner==="Self"?this.m:this.ctx.types.get(owner);
    const fields=m?.fields??this.locals.get(owner);
    need(fields&&(!m||m.kind==="struct"),"unknown record "+owner);
    const init=recordInitializer(row,Array.isArray(fields)?fields:fields.keys());
    need(!init.base,"unexpected record update");
    const items=init.fields.map(({key,value,shorthand})=>{
      const empty=shape(value,"vec![]");
      const ty=m?.fields.get(key)?.type;
      if(empty)need(ty?.[0]==="Vec"&&this.ctx.contract.scope.prelude("vec"),"unexpected empty vector");
      const expression=empty?(this.type(ty!).startsWith("Lifo<")?"Lifo.new()":"Vec.new()"):this.expr(value,vars);
      return {key,expression,entry:shorthand?key:key+": "+expression};
    });
    const data="{ "+items.map(k=>k.entry).join(", ")+" }";
    if(!m?.impl.length)return data;
    need(m===this.m&&!this.fn.receiver,"unsupported record allocation");
    if(m.data)return "new "+m.name+"<"+m.params.join(", ")+">("+data+")";
    // The constructor cannot reorder any observable operation. Only plain
    // reads may move across expressions with effects.
    const keyed=new Map(items.map(i=>[i.key,i.expression]));
    need(items.filter(i=>!vars.has(i.expression)).map(i=>i.key).join()===
      [...m.fields.keys()].filter(k=>!vars.has(keyed.get(k)!)).join(),"effectful initializer order");
    return "new "+m.name+"("+[...m.fields.keys()].map(k=>keyed.get(k)).join(", ")+")";
  }
  expr(row:Row,vars:Scope):string{
    need(row.length,"missing traversal expression");
    const first=row[0];
    if(first==="if"){
      const open=outside(row,"{"),end=groupEnd(row,open);
      need(row[end]==="else","incomplete conditional");
      const left=this.expr(row.slice(1,open),vars),yes=this.expr(row.slice(open+1,end-1),vars);
      const rhs=row.slice(end+1);
      if(rhs[0]==="{")need(groupEnd(rhs,0)===rhs.length,"invalid block expression");
      return left+" ? "+yes+" : "+this.expr(rhs[0]==="{"?rhs.slice(1,-1):rhs,vars);
    }
    if(first==="!"){
      const x=row.slice(1);need(!x.includes("is_some"),"unsupported negated Option");return "!"+this.expr(x,vars);
    }
    if(first==="&"){
      const mutable=row[1]==="mut",rest=row.slice(mutable?2:1);
      need((rest.length===1&&(!mutable||this.slots.has(rest[0])))||(!mutable&&rest.length===3&&rest[0]==="self"),"invalid traversal borrow");
      return this.expr(rest,vars);
    }
    if(first==="|"){
      need(row[1]==="&"&&row[3]==="|"&&!vars.has(row[2]),"expected a Copy iterator item");
      const child=new Map(vars),id=this.bind(row[2],child);
      return id+" => "+this.expr(row.slice(4),child);
    }
    if(row.length===1){
      if(["true","false","None"].includes(first))return first;
      if(first==="self"){need(this.fn.receiver,"unexpected self");return "this";}
      if(first.startsWith('"')||first.startsWith('r"')){
        const value=stringToken(first);need(value!==undefined,"expected literal");return JSON.stringify(value);
      }
      return this.name(first,vars);
    }
    if(row[1]==="{"&&groupEnd(row,1)===row.length)
      return this.construct(first,row.slice(2,-1),vars);
    if(row[1]==="!"&&first==="assert"&&row[2]==="("&&groupEnd(row,2)===row.length){
      const args=parts(row.slice(3,-1),true);
      need(args.length===2&&args[1].length===1&&stringToken(args[1][0])!==undefined&&!/[{}]/.test(args[1][0]),"unsupported assertion");
      return "assert("+args.map(a=>this.expr(a,vars)).join(", ")+")";
    }
    if(first==="ControlFlow"&&row[1]==="::"&&["Break","Continue"].includes(row[2])&&shape(row.slice(3),"(())"))
      return "ControlFlow."+row[2]+(row[2]==="Break"?"<[]>([])":"()");
    const args=(tokens:Row)=>parts(tokens,true).map(a=>this.expr(a,vars));
    let value="",i=1;
    if(row[1]==="::"){
      const operation=first+"::"+row[2];
      const arity=new Map([["Vec::with_capacity",1],["IndexVec::from_elem_n",2],["DenseBitSet::new_empty",1]]);
      need(row[3]==="(","expected a collection constructor");
      i=groupEnd(row,3);
      const values=args(row.slice(4,i-1));
      need(arity.get(operation)===values.length,"invalid collection constructor "+operation);
      value=first+"."+row[2]+"("+values.join(", ")+")";
    }else if(row[1]==="("){
      i=groupEnd(row,1);
      const values=args(row.slice(2,i-1)),arity=first==="Some"?1:this.ctx.functions.get(first)?.params.length;
      need(values.length===arity,"unknown function or argument count "+first);
      value=first+"("+values.join(", ")+")";
    }else value=this.expr([first],vars);
    while(i<row.length){
      if(row[i]==="["){
        const end=groupEnd(row,i);
        need(/^Index(?:Vec|Slice)</.test(vars.get(first)??""),"unverified traversal index");
        value+=".at("+this.expr(row.slice(i+1,end-1),vars)+")";i=end;continue;
      }
      need(row[i]==="."&&i+1<row.length,"invalid expression suffix "+row.slice(i).join(" "));
      const key=row[i+1],initial=i===1;
      i+=2;
      if(row[i]==="("){
        const end=groupEnd(row,i),values=args(row.slice(i+1,end-1));
        if(key==="is_some"){
          need(!values.length&&end===row.length,"invalid Option operation");
          return value+" !== None";
        }
        this.call(key,values.length,first);
        value+="."+key+"("+values.join(", ")+")";i=end;
      }else if(first==="self"&&initial){
        need(this.m&&this.m.fields.has(key),"undeclared self field "+key);
        value+=this.m.data?".self."+key:"."+fieldName(this.m,key);
      }else{
        need([...this.locals.values()].some(fields=>fields.includes(key)),"unknown record field");
        value+="."+key;
      }
    }
    return value;
  }
}
