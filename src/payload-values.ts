import type {Calls} from "./receiver-calls";
import {parts,type Row} from "./item-syntax";
import {id} from "./receiver-inputs";
import {ty,type Type} from "./receiver-types";
import {valueType} from "./receiver-enum";
import {recordInitializer} from "./record-syntax";
import {groupEnd} from "./rust";

// Record expressions and paths in a call must refer to the exact types
// projected for the callee's Into bound, including through reexports.
export function receiverValue(c:Calls,row:Row):{type:Type;text:string}|undefined{
  const [name,sep,key]=row;
  if(!["{","::"].includes(sep)||c.locals.has(name))return;
  const g=c.graph,b=g.ctx.scope.find([name]);
  if(!b)return;
  const type=ty(name,[],b),target=()=>g.text(g.caller,type);
  if(sep==="{"){
    const model=g.factories.models.get(id(b));
    if(!model||groupEnd(row,1)!==row.length)throw SyntaxError("unknown receiver initializer "+name);
    const {fields,base}=recordInitializer(row.slice(2,-1),model.fields.keys());
    if(base)throw SyntaxError("unsupported factory update");
    const values=fields.map(({key,value,shorthand})=>{
      const t=model.fields.get(key)!,v=c.expr(value,t);
      c.match(v.type,t);
      return shorthand&&v.text===key?key:key+": "+v.text;
    });
    target();
    return {type,text:"{ "+values.join(", ")+" }"};
  }
  const arg=g.conversions.get(id(b)+"::"+key);
  if(arg&&row[3]==="("&&groupEnd(row,3)===row.length){
    const value=c.expr(row.slice(4,-1),arg);
    c.match(value.type,arg);
    return {type,text:target()+"."+key+"("+value.text+")"};
  }
  if(row[3]==="{"&&groupEnd(row,3)===row.length){
    const info=g.factories.enums.tables.get(id(b)),choice=info?.cases.get(key);
    if(info?.mode!=="named"||!choice?.fields)throw SyntaxError("unverified named variant "+key);
    const {fields,base}=recordInitializer(row.slice(4,-1),choice.fields.keys());
    if(base)throw SyntaxError("unsupported variant update");
    const data=fields.map(item=>{
      const field=choice.fields!.get(item.key)!,type=valueType(b,field.type),value=c.expr(item.value,type);
      c.match(value.type,type);
      return item.shorthand&&item.key===value.text?item.key:item.key+": "+value.text;
    });
    return {type,text:"{ "+key+": { "+data.join(", ")+" } } satisfies "+target()};
  }
  if(row.length===3){
    if(g.constants.get(id(b))?.has(key))return {type,text:target()+"."+key};
    const cls=g.classes.get(b.owner)?.get(b.name);
    if(cls?.items.some(item=>item.code&&item.d.vis==="pub"&&item.d.row[item.d.start+1]===key))
      return {type,text:target()+"."+key};
    const info=g.factories.enums.tables.get(id(b));
    const choice=info?.cases.get(key);
    if(!choice||!info||choice.fields||choice.tuple)throw SyntaxError("unknown unit constructor "+key);
    const text=info.mode==="named"&&!info.unitValues?JSON.stringify(key)+" satisfies "+target():target()+"."+key;
    return {type,text};
  }
  const cls=g.classes.get(b.owner)?.get(b.name),fn=cls?.methods.get(key);
  if(!fn||fn.instance||fn.type!==b.name||fn.params.join("")!=="TryInto<u64>")return;
  if(row[3]!=="("||groupEnd(row,3)!==row.length)throw SyntaxError("invalid scalar constructor");
  const args=parts(row.slice(4,-1),true);
  if(args.length!==1)throw SyntaxError("wrong scalar arity");
  const n=ty("u64"),v=c.expr(args[0],n);
  c.match(v.type,n);
  return {type,text:target()+"."+key+"("+v.text+")"};
}
