// Upstream tests construct expected enum values using the parent module's
// actual variants. Validate the whole test provider, including cfg-sensitive
// methods, before binding a constructor or an iterator.
import {parts,top} from "./fragment";
import {functionHeader,parameter,type Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {memberName,recordFields,typeName,variants} from "./record-fields";
import {attributes,type RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd,itemEnd} from "./rust";
import {indent} from "./scalar-blocks";
import {need} from "./traversal-model";

export function scannerTests(tokens:Row,ctx:RecordIndex){
  const row:Row=[],notes=new Map<number,Row>();
  for(const t of tokens){
    if(t.startsWith("//"))notes.set(row.length,[...notes.get(row.length)??[],t.replace(/\r$/,"").replace(/[\r\u2028\u2029]/g,"$&//")]);
    else row.push(t);
  }
  const scope=ctx.scope,parent=scope.parent?.();
  const cl=shape(row.slice(0,10),"use @piece::*;use super::*;");
  need(cl&&parent?.local&&scope.local&&["None","Some","Box","Vec","assert","assert_eq","panic","test","Default"].every(k=>scope.prelude(k)),"scanner test prelude");
  const item=typeName(cl.piece),open=row.findIndex((k,i)=>k==="::"&&row[i+1]==="new"&&row[i-1]!=="Box");
  need(open>0,"scanner constructor");
  const scanner=typeName(row[open-1]),provider=ctx.load(parent);
  need(provider&&ctx.testExport(parent,scanner,"export class "+scanner+" extends Iterator<"+item+"> {")&&
    ctx.testExport(parent,item,"export const "+item+" = {"),"same scanner API in test configuration");
  const exported=new Set(new Bun.Transpiler({loader:"ts"}).scan(provider).exports);
  const imports=new Set<string>(),members=new Set<string>(),helpers=new Map<string,number>(),tests:Row=[],output:Row=[];
  function bind(name:string,kind:string){
    const b=scope.find([name]),decl=parent!.source().items.get(name);
    need(decl&&decl.row[decl.start]===kind&&b?.name===name&&b.owner===parent,"scanner test type "+name);
    return decl;
  }
  bind(scanner,"struct");
  imports.add(scanner);imports.add(item);
  const piece=bind(item,"enum"),ctors=variants(piece.row.slice(top(piece.row,"{")+1,-1));
  const args=[...ctors.values()].filter(v=>v.tuple?.length===1&&v.tuple[0][0]==="Box");
  need(ctors.size===2&&args.length===1,"borrowed text and boxed argument");
  const argument=typeName(args[0].tuple![0][2]);
  function record(name:string){
    const d=bind(name,"struct");imports.add(name);
    return recordFields(d.row.slice(top(d.row,"{")+1,-1));
  }
  function variant(name:string,qualified?:string){
    const tag=scope.variant(qualified?[qualified,name]:[name]);
    need(tag&&tag.owner===parent&&tag.variant===name&&(!qualified||tag.name===qualified),"expected variant "+name);
    const d=bind(tag.name,"enum");
    const v=variants(d.row.slice(top(d.row,"{")+1,-1)).get(name);
    need(v&&!v.fields,"scalar test variant "+name);
    if(qualified)imports.add(qualified);
    else{
      if(tag.name===item)members.add(name);
      else{
        need(exported.has(name),"exported constructor "+name);
        imports.add(name);
      }
    }
    return v.tuple?.length??0;
  }
  const functions:{fn:Row;docs:Row}[]=[];
  for(let i=10;i<row.length;){
    const {end,attrs}=attributes(row,i),next=itemEnd(row,end),v=row.slice(end,next),h=functionHeader(v,0);
    need(h&&v[h.body]==="{"&&groupEnd(v,h.body)===v.length&&!h.generics.length&&!h.predicates.length&&!helpers.has(h.name),"free scanner test function");
    const name=typeName(h.name);
    if(attrs.some(a=>a.join("")==="test")){
      need(attrs.length===1&&!h.params.length&&!h.result.length,"unit test signature");
      tests.push(name);
    }else need(attrs.every(a=>a.join("")==="track_caller"),"test helper attributes");
    helpers.set(name,h.params.length);
    const docs:Row=[];
    for(let j=i;j<next;j++)docs.push(...notes.get(j)??[]);
    functions.push({fn:v,docs});
    i=next;
  }
  need(tests.length,"scanner test cases");
  for(const {fn,docs} of functions){
    const h=functionHeader(fn,0)!,locals=new Set<string>(),lines:Row=[];
    const params=h.params.map(p=>{
      const v=parameter(p);need(v&&!v.mutable&&!locals.has(v.name),"test parameter");
      const name=typeName(v.name),ty=v.type.join("");
      locals.add(name);
      if(ty==="&str"||ty==="&'staticstr")return name+": str";
      need(ty==="&["+item+"<'static>]","expected piece slice");
      return name+": "+item+"[]";
    });
    let result="";
    if(h.result.length){
      need(h.result.slice(1).join("")==="<'static>","borrowed test result");
      const name=typeName(h.result[0]);record(name);result=": "+name;
    }
    function value(t:Row):string{
      if(["&","*"].includes(t[0]))return value(t.slice(1));
      const key=t[0],literal=stringToken(key??"");
      if(t.slice(-4).join("")===".into()"){
        need(t.length===5&&(locals.has(key)||literal!==undefined),"string conversion");
        return value([key]);
      }
      if(t.length===1){
        if(literal!==undefined)return JSON.stringify(literal);
        if(/^'.'$/u.test(key)||locals.has(key)||["None","true","false"].includes(key)||/^\d+$/.test(key))return key;
      }
      if(key==="["&&groupEnd(t,0)===t.length)return "["+parts(t.slice(1,-1)).map(value).join(", ")+"]";
      const split=top(t,"..");
      if(split<t.length)return "{start: "+value(t.slice(0,split))+", end: "+value(t.slice(split+1))+"}";
      if(key==="!"&&t.length>1)return "!"+value(t.slice(1));
      if(t[1]==="{"&&groupEnd(t,1)===t.length){
        const d=record(key),fields=[...d.keys()],values:Row=[],input=parts(t.slice(2,-1));
        const fill=input.at(-1)?.join("")==="..Default::default()";
        if(fill)input.pop();
        for(const [i,f] of input.entries()){
          const field=typeName(f[0]);
          need(f[1]===":"&&d.delete(field),"typed record field");
          if(key===argument)need(fields[i]===field,"argument constructor order");
          values.push((key===argument?"":field+": ")+value(f.slice(2)));
        }
        if(key===argument){
          need(!d.size&&!fill,"all argument fields");
          return "new "+key+"("+values.join(", ")+")";
        }
        const decl=parent!.source().items.get(key)!;
        need((!d.size||fill)&&decl.attrs.some(v=>v[0]==="derive"&&v.includes("Default")),"complete default value");
        return "Object.assign("+key+".default(), {\n"+indent(values.join(",\n"))+"\n})";
      }
      if(locals.has(key)){
        const method=t.slice(1).join("");
        if(method===".next()")return key+method;
        const collect=".collect::<Vec<"+item+"<'static>>>()";
        if(method===collect||method===".by_ref()"+collect)return key+(method===collect?"":".by_ref()")+".collect()";
        if(t.slice(-4).join("")===".is_empty()")return "("+value(t.slice(0,-4))+".length === 0)";
        const contains=top(t,"contains");
        if(contains<t.length){
          need(t[contains-1]==="."&&t[contains+1]==="("&&groupEnd(t,contains+1)===t.length,"contains call");
          return value(t.slice(0,contains-1))+".includes("+value(t.slice(contains+2,-1))+")";
        }
        need(shape(t,"@v.@field")||shape(t,"@v.@field[0].@prop"),"scanner observation");
        return t.join("");
      }
      const qualified=t[1]==="::",name=qualified?memberName(t[2]):typeName(key),pos=qualified?3:1;
      const call=t[pos]==="(";
      need(call?groupEnd(t,pos)===t.length:t.length===pos,"scanner call "+name);
      const args=call?parts(t.slice(pos+1,-1)).map(value):[];
      if(qualified&&key===scanner&&name==="new"){
        need(call&&args.length===5,"scanner constructor parameters");
        return key+".new("+args.join(", ")+")";
      }
      if(key==="Box"&&qualified&&name==="new"){need(args.length===1,"Box arity");return args[0];}
      if(!qualified&&(name==="Some"||helpers.has(name)))need(call&&args.length===(name==="Some"?1:helpers.get(name)),"function arity");
      else need(variant(name,qualified?key:undefined)===args.length,"variant arity");
      return (qualified?key+".":"")+name+(call?"("+args.join(", ")+")":"");
    }
    for(const st of parts(fn.slice(h.body+1,-1),";")){
      if(st[0]==="let"){
        const eq=top(st,"="),lhs=st.slice(st[1]==="mut"?2:1,eq),rhs=st.slice(eq+1);
        if(lhs[0]==="["){
          const alt=top(rhs,"else"),p=shape(lhs,"[@tag(@name)]");
          need(p&&ctors.get(p.tag)?.tuple?.[0][0]==="Box"&&rhs.slice(alt).join("")==="else{panic!()}","one boxed item or panic");
          variant(p.tag);
          lines.push("let $pieces = "+value(rhs.slice(0,alt))+";",
            'if (!$pieces[0] || typeof $pieces[0] !== "object" || !("data" in $pieces[0])) throw Error("expected a piece");',
            'if ($pieces.length !== 1 || typeof $pieces[0].data === "string") throw Error("expected one argument");',
            "let "+typeName(p.name)+" = $pieces[0].data;");
          locals.add(p.name);
        }else{
          need(lhs.length===1&&!locals.has(lhs[0]),"scanner test local");
          const exp=value(rhs);
          if(lhs[0]==="_")lines.push(exp+";");
          else{locals.add(lhs[0]);lines.push("let "+typeName(lhs[0])+" = "+exp+";");}
        }
      }else if(st[1]==="!"){
        const operands=parts(st.slice(3,-1)),args=operands.map(value);
        need(st[2]==="("&&groupEnd(st,2)===st.length,"test macro input");
        if(st[0]==="assert_eq"&&args.length===2){
          const field=shape(operands[0],"@input.@field");
          if(field&&record(scanner).get(field.field)?.type[0]==="Vec")args[0]+=".slice()";
          lines.push("assert_eq("+args.join(", ")+");");
        }
        else{
          need(st[0]==="assert"&&args.length===1,"supported assertion");
          lines.push("assert("+args[0]+");");
        }
      }else if(st[0]==="return")lines.push("return "+value(st.slice(1))+";");
      else lines.push(value(st)+";");
    }
    output.push(docs.map(t=>t+"\n").join("")+(tests.includes(h.name)?"export ":"")+"function "+h.name+"("+params.join(", ")+")"+result+" {\n"+indent(lines.join("\n"))+"\n}");
  }
  return [
    ...Array.from({length:10},(_,i)=>notes.get(i)??[]).flat(),
    "import { "+[...imports].join(", ")+" } from "+JSON.stringify(ctx.link(parent))+";",
    'import { str, Some, None, assert } from "@rc2ts/compat";',
    "const { "+[...members].join(", ")+" } = "+item+";","",
    // Compare snapshots of the same data records, excluding the JS
    // prototypes. Passing the live parser records directly to deepEquals
    // exposes their methods as unknown external calls in Native AOT.
    "function assert_eq(a: object, b: object) {",
    "    assert(Bun.deepEquals(structuredClone(a), structuredClone(b)));",
    "}","",output.join("\n\n"),"",
    "if (import.meta.main) {",indent(tests.map(t=>t+"();").join("\n")),"}","",
  ].join("\n");
}
