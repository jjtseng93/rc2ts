// Compile a tag/argument macro with an internal (@ ...) record constructor.
// The caller supplies evaluated fragments. Each matcher produces its own
// typed constructor, so the runtime never parses or interprets Rust tokens.
import {bind,inside,read} from "./choice-head";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {importRules,type Rule} from "./macro-imports";
import {memberName,typeName} from "./record-fields";
import {identifierToken} from "./rust";
import {need} from "./traversal-model";

type Param={id:string;kind:"expr"|"literal";many:boolean;type?:string};
type Slot={name:string;field:string;type:string};

function fields(rule:Rule,record:string,types:Map<string,string>){
  const args=parts(rule.pattern.slice(1)).map(row=>read(row,"$ @name : expr").name[0]);
  const b=read(rule.expansion,"$ crate :: @record @@fields",{record:[record]});
  const columns=new Map<string,string>(),unused=new Set(types.keys());
  for(const pair of parts(inside(b.fields))){
    const {field,name}=read(pair,"@field : $ @name");
    need(unused.delete(field[0])&&!columns.has(name[0]),"repeated record field");
    columns.set(name[0],field[0]);
  }
  need(!unused.size&&args.length===types.size&&new Set(args).size===types.size,"missing record fields");
  return args.map(name=>{
    const field=columns.get(name);
    need(field&&typeName(name),"missing constructor binding");
    return {name,field,type:types.get(field)!};
  });
}

function pattern(row:Row){
  const labels:Row=[],args:Param[]=[],keys=new Set<string>();
  for(const chunk of parts(row)){
    if(chunk.length===1){labels.push(typeName(chunk[0]));continue;}
    const tagged=chunk[0]!=="$";
    if(tagged){
      need(chunk[1]===":","invalid matcher tag");
      labels.push(typeName(chunk[0]));
    }
    const rest=chunk.slice(tagged?2:0),many=rest[0]==="[";
    const a=many?read(rest,"[ $ ( $ @arg : @kind ) , * $ ( , ) ? ]"):read(rest,"$ @arg : @kind");
    const id=typeName(a.arg[0]),kind=a.kind[0];
    need((kind==="expr"||kind==="literal")&&!keys.has(id),"ambiguous matcher");
    if(!tagged)labels.push(id);
    if(many)labels.push("list");
    keys.add(id);
    args.push({id,kind,many});
  }
  need(labels.length,"empty tagged matcher");
  return {args,key:memberName(labels.join("_"))};
}

// Infer each parameter's Rust type from its destination, including a
// singleton slice and a repeated literal both becoming Option<&[&str]>.
function value(row:Row,type:string,args:Param[]):string{
  if(type==="bool"&&["true","false"].includes(row[0])&&row.length===1)return row[0];
  if(type.startsWith("Option<")){
    if(row.length===1&&row[0]==="None")return "None";
    const some=bind(row,"Some@@inner");
    if(some)return "Some("+value(inside(some.inner,"("),type.slice(7,-1),args)+")";
  }
  let repeat=false;
  if(type.startsWith("readonly ")&&row[0]==="&"){
    const list=inside(row.slice(1),"[");
    if(!list.length)return "[]";
    const many=bind(list,"$ ( $ @id , ) *");
    if(!many)return "["+parts(list).map(x=>value(x,type.slice(9,-2),args)).join(", ")+"]";
    repeat=true;
    row=["$",many.id[0]];
  }
  const id=read(row,"$ @id").id[0],p=args.find(v=>v.id===id);
  need(p&&p.many===repeat&&!p.type,"incorrect use of "+id);
  need(p.kind!=="literal"||type===(repeat?"readonly str[]":"str"),"expected string literal");
  p.type=type;
  return repeat?"[...$"+id+"]":"$"+id;
}

export function recordMacro(name:string,record:string,body:Row,types:Map<string,string>){
  need(identifierToken(name)&&!body.includes("derive"),"unsupported constructor macro");
  const rules=importRules(body,true);
  need(rules.length>1&&rules.at(-1)!.pattern[0]==="@","missing record constructor");
  const slots:Slot[]=fields(rules.pop()!,record,types);
  const keys=new Set([name]),lines=["export const "+typeName(name)+" = {"];
  for(const r of rules){
    const {key,args}=pattern(r.pattern);
    need(!keys.has(key)&&key!=="then","repeated macro arm");
    keys.add(key);
    const call=read(r.expansion,"$ crate :: @name ! @@args",{name:[name]});
    const nested=inside(call.args,"("),values=parts(nested.slice(1));
    need(nested[0]==="@"&&values.length===slots.length,"unexpected recursive call");
    const forwarded=values.map((v,i)=>value(v,slots[i].type,args));
    const params=args.map(a=>{
      need(a.type,"unused parameter");
      return "$"+a.id+": "+(a.kind==="literal"?(a.many?"readonly literal[]":"literal"):a.type);
    });
    lines.push("    "+key+": ("+params.join(", ")+") => "+name+"."+name+"("+forwarded.join(", ")+"),");
  }
  const params=slots.map(s=>"$"+s.name+": "+s.type);
  lines.push("    "+name+": ("+params.join(", ")+"): "+record+" => ({",
    "        "+slots.map(s=>s.field+": $"+s.name).join(", ")+",","    }),","};");
  return lines.join("\n");
}
