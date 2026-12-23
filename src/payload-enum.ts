import {groupEnd} from "./rust";
import {parts,type Row} from "./item-syntax";
import {recordInitializer} from "./record-syntax";

export function tupleArity(tokens:string[],open:number){
  return parts(tokens.slice(open+1,groupEnd(tokens,open)-1)).length;
}

export type Payload = {
  kind:"unit"|"tuple"|"record";
  fields:Map<string,string>;
};
export type PayloadInstance={name:string;members:Map<string,Payload>};

// Each variant has its own property. Preserve the original layout of a
// single field, including a field which itself has Rust tuple type.
export function payloadType(branch:Payload){
  const values=[...branch.fields.values()];
  if(branch.kind==="record")
    return "{ "+[...branch.fields].map(([key,type])=>key+": "+type).join(", ")+" }";
  return values.length===1?values[0]:"["+values.join(", ")+"]";
}

// A generic return type supplies the enum arguments. Resolve each field
// against that instance before emitting the original constructor call.
export function payloadCall(row:Row,instance:PayloadInstance,read:(row:Row,type:string)=>string){
  const {name,members}=instance;
  if(row[0]!==name||row[1]!=="::")throw SyntaxError("列舉建構型別不符 "+name);
  const variant=row[2],member=members.get(variant);
  if(!member)throw SyntaxError("未知列舉變體 "+name+"::"+variant);
  const path=name+"."+variant;
  if(member.kind==="unit"){
    if(row.length!==3)throw SyntaxError("無欄位變體不可呼叫 "+path);
    return path;
  }
  const open=member.kind==="tuple"?"(":"{";
  if(row[3]!==open||groupEnd(row,3)!==row.length)throw SyntaxError("列舉變體形狀不符 "+path);
  const body=row.slice(4,-1);
  if(member.kind==="tuple"){
    const args=parts(body,true);
    if(args.length!==member.fields.size)throw SyntaxError("列舉變體引數數量不符 "+path);
    return path+"("+args.map((arg,i)=>read(arg,member.fields.get(String(i))!)).join(", ")+")";
  }
  const {fields,base}=recordInitializer(body,member.fields.keys());
  if(base)throw SyntaxError("列舉變體不可使用結構更新");
  const args=fields.map(({key,value,shorthand})=>{
    const code=read(value,member.fields.get(key)!);
    return shorthand&&code===key?code:key+": "+code;
  });
  return path+"({ "+args.join(", ")+" })";
}
