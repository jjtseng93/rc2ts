// The test input supplies the bound, range endpoints and expected values.
// Compute layout from the actual pattern storage, never from an assertion.
import {implementationItems} from "./associated-impl-syntax";
import {collections} from "./collection-types";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {integerText} from "./package-constants";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

function number(token:string,kind="u32"){
  const n=integerText(token,kind);need(n,"unsigned integer");
  return n;
}
export function indexRangeTests(tokens:Row,scope:RecordScope){
  const plan=implementationItems(tokens,["fn","!"],false);
  need(plan&&plan.items.length>1,"index tests");
  const {groups,items,notes}=plan,[index,...tests]=items;
  const alias=groups.flat();
  need(alias.length===1&&alias[0].path.join("")==="crate"&&alias[0].local===scope.id.split("::")[0]&&
    scope.find([alias[0].local])?.owner.id===alias[0].local,"index crate");
  for(const id of ["test","Option","Some","Vec","size_of","assert_eq"])
    need(scope.prelude(id)&&!scope.macro([id]),"standard "+id);
  const {row,start,attrs,vis}=index.d,bang=row.indexOf("!");
  need(!start&&!attrs.length&&!vis&&bang>0&&row[bang+1]==="{"&&row.at(-1)==="}","private index");
  const descriptor=scope.privateIndex?.(row.slice(0,bang).filter(t=>t!=="::"),row.slice(bang+2,-1));
  need(descriptor,"ordered index");
  const {name,max,restricted}=descriptor,bound=Number(max.replaceAll("_",""));
  const imported=new Set(["newtype_index","checkIndexed as assert_eq"]);
  const output=[...notes(index.at+row.length),"const "+name+" = newtype_index("+max+");",""];
  const names=new Set([name,"newtype_index","assert_eq","Array","Range","Some","size_of","Option"]);
  const calls:Row=[];
  function key(c:MethodSyntax){
    c.need(name,"::","from_u32","(");const value=number(c.take());c.need(")");
    return name+".from_u32("+value+")";
  }
  function assertion(args:Row,locals:Set<string>){
    const pair=parts(args,true);
    need(pair.length===2,"binary assertion");
    const [left,right]=pair.map(a=>new MethodSyntax(a));
    let a:string,b:string;
    if(left.accept("size_of","::","<")){
      need(restricted,"unverified index layout");imported.add("size_of");
      let depth=0;
      while(left.accept("Option","<"))depth++;
      need(depth<=0x1_0000_0000-bound,"nested explicit tag");
      if(depth)imported.add("indexOption as Option");
      left.need(name,...Array<string>(depth+1).fill(">"),"(",")");
      a="size_of("+"Option(".repeat(depth)+name+")".repeat(depth+1);
      b=number(right.take());
    }else{
      const range=left.take();need(locals.delete(range),"consumed range");left.need(".");
      const reverse=left.accept("rev","(",")",".");
      if(left.accept("collect","::","<","Vec","<","_",">",">","(",")")){
        a=range+(reverse?".rev()":"")+".collect()";
        const array=parts(right.group("["),true).map(r=>{
          const value=new MethodSyntax(r),item=key(value);value.done();return item;
        });
        b="["+array.join(", ")+"]";
      }else{
        need(!reverse,"unsupported reversed operation");
        if(left.accept("count","(",")")){
          a=range+".count()";b=number(right.take());
        }else{
          left.need("size_hint","(",")");imported.add("Some");
          right.need("(");const low=number(right.take());
          right.need(",","Some","(");const high=number(right.take());right.need(")",")");
          a=range+".size_hint()";b="["+low+", Some("+high+")]";
        }
      }
    }
    left.done();right.done();
    return "assert_eq("+a+", "+b+");";
  }
  for(const {kind,d,at} of tests){
    const {row,start,vis,attrs}=d;
    need(kind==="fn"&&!vis&&attrs.length===1&&shape(attrs[0],"test"),"test method");
    const f=new MethodSyntax(row.slice(start));f.need("fn");
    const id=typeName(f.take());need(!names.has(id),"test name");
    names.add(id);f.need("(",")");const c=new MethodSyntax(f.group("{"));f.done();
    output.push(...notes(at+start+5),"function "+id+"() {");
    const locals=new Set<string>(),bound=new Set<string>();
    while(c.peek()){
      output.push(...notes(at+row.length-c.rest().length).map(indent));
      if(c.accept("let")){
        const name=typeName(c.take());
        need(!names.has(name)&&!bound.has(name),"unique binding");
        locals.add(name);bound.add(name);c.need("=");
        const lo=key(c);c.need("..");const hi=key(c);c.need(";");
        imported.add("Range");output.push("    let "+name+" = Range("+lo+", "+hi+");");
      }else{
        c.need("assert_eq","!");output.push(indent(assertion(c.group("("),locals)));c.need(";");
      }
    }
    output.push(...notes(at+row.length).map(indent),"}","");
    calls.push("    "+id+"();");
  }
  return ['import { '+[...imported].join(", ")+' } from '+JSON.stringify(collections)+';',"",...output,
    ...notes(Infinity),"if (import.meta.main) {",...calls,"}",""].join("\n");
}
