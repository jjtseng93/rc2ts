// Project a borrowed string conversion from the actual macro expansion.
// A unit variant is a literal. A bool field selects between two literals.
// This view is only usable where the converted enum is consumed immediately.
import {ensure} from "./body-inputs";
import type {Row} from "./item-syntax";
import {expandImports,importRules} from "./macro-imports";
import {stringToken} from "./record-code";
import {memberName,typeName,variants} from "./record-fields";
import type {RecordBinding} from "./record-index";
import {matchRows,metadata,shape} from "./record-repetitions";
import {groupEnd,itemEnd} from "./rust";
import {checkSimilarity} from "./similarity";

function conversion(expansion:Row,name:string,method:string){
  for(let i=0;i<expansion.length;){
    const end=itemEnd(expansion,i);
    ensure(end>i,"enum macro expansion");
    if(shape(expansion.slice(i,i+3),"impl @name {",{name})){
      for(let j=i+3;j<end-1;){
        const stop=itemEnd(expansion,j);
        ensure(stop>j,"enum macro member");
        if(shape(expansion.slice(j,j+14),"pub const fn @method(&self) -> &'static str {",{method})){
          const body=expansion.slice(j+14,stop-1);
          ensure(body[1]==="self","enum conversion receiver");
          return matchRows(body,2);
        }
        j=stop;
      }
    }
    i=end;
  }
}

export function enumStringRows(binding:RecordBinding,method:string){
  const {owner,name}=binding,d=owner.source().items.get(name);
  ensure(d&&binding.kind==="enum"&&metadata(d.attrs)&&d.vis==="pub"&&
    shape(d.row.slice(d.start,d.start+3),"enum @name {",{name})&&owner.primitive("str")&&owner.primitive("bool"),
    "expected a visible enum");
  const cases=variants(d.row.slice(d.start+3,-1));
  const calls=owner.source().calls.filter(c=>c.row[3]===name);
  ensure(calls.length===1,"expected a unique local enum table");
  const [{row,definition}]=calls;
  ensure(row[2]==="{"&&groupEnd(row,2)===row.length,"enum table call");
  const rules=importRules(definition.slice(4,-1),true),expanded=expandImports(rules,row.slice(3,-1));
  const arms=expanded&&conversion(expanded,name,method);
  ensure(arms,"expected a match converting the enum to a string");
  const data=new Map<string,Map<string,string>>();
  let field:string|undefined;
  for(const {pattern,expr} of arms){
    const m=shape(pattern,"@name::@key { @field: @value }",{name})??shape(pattern,"@name::@key",{name});
    const v=m&&cases.get(m.key),value=expr.length===1?stringToken(expr[0]):undefined;
    ensure(m&&v&&!v.tuple&&value!==undefined,"invalid enum string row");
    if(v.fields){
      const f=v.fields.get(m.field);
      ensure(v.fields.size===1&&f&&!f.initial&&f.type.join(" ")==="bool"&&["true","false"].includes(m.value)&&
        (!field||field===m.field),"expected a single bool field");
      field=typeName(m.field);
    }else ensure(!m.field,"unexpected payload");
    const entries=data.get(v.name)??new Map<string,string>();
    ensure(!entries.has(m.value??""),"duplicate enum string row");
    entries.set(m.value??"",JSON.stringify(value));
    data.set(v.name,entries);
  }
  ensure(data.size===cases.size&&field&&name!=="Fields","incomplete enum string table");
  return {arms,data,field,cases,row,rules};
}

export function enumStringTable(binding:RecordBinding,method:string){
  const {owner,name}=binding,{data,field,cases,row}=enumStringRows(binding,method);
  const lines=["type Fields = { "+field+": boolean };","export const "+name+" = {"];
  for(const [key,entries] of data){
    const unit=entries.get("");
    ensure(unit||entries.size===2,"incomplete enum string alternatives");
    const rhs=unit??"({ "+field+" }: Fields) => !"+field+" ? "+entries.get("false")+" : "+entries.get("true");
    lines.push("    "+memberName(key)+": "+rhs+",");
  }
  const ts=lines.concat("} as const;","").join("\n");
  checkSimilarity(owner.id+"::"+method,row.join(" "),ts);
  return {ts,cases};
}
