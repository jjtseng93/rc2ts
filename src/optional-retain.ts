// A borrowed membership set can filter an optional vector when each
// variant supplies the same key. Use the actual tuple positions, including
// ignored leading fields. Destructuring avoids computed array reads in AOT.
import {bitSetContract} from "./bit-set-contract";
import {collections,type CollectionTypes,type ElementType} from "./collection-types";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {decl,formals,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName,variants} from "./record-fields";
import {matchRows,requireShape,type Capture} from "./record-repetitions";
import {outside} from "./visitor-syntax";

export function retainMembers(env:CollectionTypes,fn:Method,elem:ElementType,items:string,
  inner:{body:Row;call:(body:string)=>string}){
  const [param]=fn.params,ref=elem.binding,a:Capture={param:param.name};
  if(!ref||ref.kind!=="enum"||fn.receiver!=="mut"||fn.result.length||fn.params.length!==1)
    throw SyntaxError("expected an enum collection filter");
  requireShape(param.type,"&@set<@index>",a);
  const set=binding(env.scope,a.set,"struct"),key=binding(env.scope,a.index,"struct");
  if(!key.indexType||!sameBinding(env.scope.find(["super",a.set]),set)||
     !sameBinding(env.scope.find(["super",a.index]),key))throw SyntaxError("unverified filter index");
  bitSetContract(set);
  const body=new MethodSyntax(inner.body),actions=new MethodSyntax(body.group("{"));
  body.done();
  actions.need(items,".","retain","(","|");
  const item=typeName(actions.take());
  actions.need("|","match",item);
  const rows=matchRows(["match","{",...actions.group("{"),"}"],1);
  actions.need(")");
  actions.accept(";");
  actions.done();
  if(rows?.length!==1)throw SyntaxError("expected one exhaustive membership arm");
  const [{pattern,expr}]=rows;
  requireShape(expr,"@param.contains(*@local)",a);
  if(new Set([a.local,item,items,a.param]).size!==4)throw SyntaxError("shadowed filter argument");
  const remaining=variants(decl(ref).row.slice(formals(ref).end+1,-1)),cases:Row=[];
  for(let i=0;i<pattern.length;){
    const end=outside(pattern,"|",i),c=new MethodSyntax(pattern.slice(i,end));
    c.need(ref.name,"::");
    const name=typeName(c.take()),variant=remaining.get(name);
    const slots=parts(c.group("(")),index=slots.findIndex(p=>p[0]===a.local);
    c.done();
    if(!variant?.tuple||slots.length!==variant.tuple.length||index<0||
       slots.some((p,j)=>p.length!==1||p[0]!== (j===index?a.local:"_"))||
       !sameBinding(ref.owner.find(variant.tuple[index]),key))
      throw SyntaxError("invalid membership field "+name);
    remaining.delete(name);
    const id=slots.length===1?a.local:"["+", ".repeat(index)+a.local+"]";
    cases.push("case "+JSON.stringify(name)+": "+id+" = "+item+".data;"+(remaining.size?" break;":""));
    i=end+1;
  }
  if(remaining.size)throw SyntaxError("missing filter case");
  const predicate=["let "+a.local+";","switch ("+item+".tag) {",indent(cases.join("\n")),"}",
    "return "+a.param+".contains("+a.local+");"].join("\n");
  const retain=items+".retain("+item+" => {\n"+indent(predicate)+"\n});";
  const callee=inner.call("{\n"+indent(retain)+"\n}");
  const setName=env.imports.add(a.set,collections,"DenseBitSet");
  return [fn.name+"("+a.param+": "+setName+"<"+a.index+">) {",
    "    "+env.host("match")+"(this.#_0, {","        None: () => {},",
    indent(indent("Some: "+items+" => "+callee+",")),"    });","}"].join("\n");
}
