// Expose an actual Display implementation for a private struct used by
// its child tests. The sole sink is String, which has no fmt::Error path.
import {ident} from "./byte-scans";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {recordFields,typeName} from "./record-fields";
import {indent,stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import type {Suite} from "./test-module";
import type {Use} from "./use";

type Vars=Map<string,string>;
type Atom=(row:Row,type:string)=>string;
const keywords=["self","str","f64","Option","usize","implDisplay","std","write","match","Ok","assert_eq","Some","None"];
function check(x:unknown):asserts x{
  if(!x)throw SyntaxError("unsupported Display test or provider");
}
function local(id:string){
  check(typeName(id)===id&&!keywords.includes(id)&&id!=="_");
  return id;
}

// Resolve named captures before emitting a template. No format specifier,
// expression or unmatched brace may leak from Rust text into JavaScript.
function template(token:string,vars:Vars){
  const text=stringToken(token);check(text!==undefined);
  let value="",i=0;
  while(i<text.length){
    const ch=String.fromCodePoint(text.codePointAt(i)!);i+=ch.length;
    if(ch==="{"||ch==="}"){
      if(text[i]===ch){value+=ch;i++;continue;}
      const end=text.indexOf("}",i);
      check(ch==="{"&&end>i);
      const id=text.slice(i,end),type=vars.get(id);
      check(type==="str"||type==="usize"||type==="f64");
      value+="$"+"{"+(type==="f64"?"f64("+id+")":id)+"}";
      i=end+1;
    }else if(ch==="`"||ch==="$"||ch==="\\")value+="\\"+ch;
    else if(ch==="\n"||ch==="\r")value+=ch==="\n"?"\\n":"\\r";
    else value+=ch;
  }
  return "`"+value+"`";
}

function write(c:MethodSyntax,f:string,vars:Vars){
  c.need("write","!","(",f,",");
  const arg=template(c.take(),vars);
  c.need(")");
  const code="write("+f+", "+arg+")";
  if(c.accept("?"))return code;
  c.need(".","unwrap","(",")");
  return code+".unwrap()";
}

function body(row:Row,fields:Vars,f:string){
  const c=new MethodSyntax(row),vars:Vars=new Map(),aliases:Row=[],seen=new Set<string>();
  c.need("let","Self");
  for(const item of parts(c.group("{"))){
    const [field,colon,id]=item;
    check(fields.has(field)&&!seen.has(field)&&(item.length===1||item.length===3&&colon===":"));
    const name=local(id??field);
    check(name!==f&&!vars.has(name));
    seen.add(field);vars.set(name,fields.get(field)!);
    aliases.push(id?field+": "+id:field);
  }
  check(seen.size===fields.size);
  c.need("=","self",";");
  const output=["let { "+aliases.join(", ")+" } = self;"];
  while(c.peek()!=="Ok"){
    if(!c.accept("match")){
      output.push(write(c,f,vars)+";");
      c.need(";");
      continue;
    }
    const value=ident(c);
    check(vars.get(value)==="Option<usize>");
    const arms=parts(c.group("{")),tags=new Set<string>(),lines:Row=[];
    for(const arm of arms){
      const branch=new MethodSyntax(arm),tag=branch.take(),scope=new Map(vars);
      check(!tags.has(tag));
      tags.add(tag);
      let arg="()";
      if(tag==="Some"){
        branch.need("(");arg=local(ident(branch));check(arg!==f);branch.need(")");
        scope.set(arg,"usize");
      }else check(tag==="None");
      branch.need("=>");
      lines.push(tag+": "+arg+" => "+write(branch,f,scope)+",");
      branch.done();
    }
    check(tags.size===2);
    output.push("match("+value+", {\n"+indent(lines.join("\n"))+"\n});");
  }
  c.need("Ok","(","(",")",")");c.done();
  output.push("return Ok();");
  return output.join("\n");
}

function record(scope:RecordScope,name:string){
  const {items,implementations}=scope.source(),d=items.get(name);
  check(d&&!d.start&&scope.find(["Display"])?.external==="core::fmt::Display"&&
    scope.find(["std","fmt","Formatter"])?.external==="core::fmt::Formatter"&&
    scope.find(["std","fmt","Result"])?.external==="core::fmt::Result"&&
    ["str","f64","usize"].every(k=>scope.primitive(k))&&
    ["Option","Some","None","Ok","write"].every(k=>scope.prelude(k)));
  const row=d.row,open=row.indexOf("{"),h=shape(row.slice(0,open),"struct @name<'@region>",{name});
  check(h&&groupEnd(row,open)===row.length);
  const fields:Vars=new Map(),types=new Set<string>(),declarations:Row=[];
  for(const [id,field] of recordFields(row.slice(open+1,-1))){
    check(!field.vis&&!field.initial);
    const t=field.type.join("");
    const type=t==="&'"+h.region+"str"?"str":t;
    check(["str","f64","Option<usize>","usize"].includes(type)&&t!=="str");
    fields.set(id,type);
    if(type==="Option<usize>"){types.add("Option");types.add("usize");}
    else types.add(type);
    declarations.push(id+": "+type+",");
  }
  const impls=implementations.filter(x=>x.row[x.start+1]==="Display"&&x.row[x.start+3]===name);
  check(impls.length===1&&!impls[0].start);
  const impl=impls[0].row,start=impl.indexOf("{",impl.indexOf("{")+1);
  const header=shape(impl.slice(0,start),"impl Display for @name<'_>{ fn fmt(&self,@f:&mut std::fmt::Formatter<'_>)->std::fmt::Result",{name});
  check(header&&groupEnd(impl,start)===impl.length-1&&impl.at(-1)==="}");
  const f=local(header.f),content=body(impl.slice(start+1,-2),fields,f);
  const imports=[...types,"implDisplay","std","write"];
  if(types.has("Option"))imports.push("matchOption as match");
  imports.push("Ok");
  const ts=[
    'import { '+imports.join(", ")+' } from "@rc2ts/flow";',"",
    "export interface "+name+" {",indent(declarations.join("\n")),"}","",
    "export const "+name+" = implDisplay<"+name+">({",
    "    fmt(self, "+f+": std.fmt.Formatter): std.fmt.Result {",
    indent(indent(content)),
    "    }","});","",
  ].join("\n");
  checkSimilarity(scope.id+" Display",row.join(" ")+"\n"+impl.join(" "),ts);
  return {fields,ts};
}

function literal(row:Row,type:string,atom:Atom,helpers:Set<string>):string{
  if(type!=="Option<usize>")return atom(row,type==="str"?"&str":type);
  if(row.join("")==="None"){helpers.add("None");return "None";}
  check(row[0]==="Some"&&row[1]==="("&&groupEnd(row,1)===row.length);
  helpers.add("Some");return "Some("+atom(row.slice(2,-1),"usize")+")";
}

export function displayRecordCases(ctx:RecordIndex,p:{uses:Use[];tests:Suite[];header:Row;footer:Row},compat:string,atom:Atom){
  const [u]=p.uses;
  check(p.uses.length===1&&!u.glob&&["Some","None"].every(id=>ctx.scope.prelude(id)));
  const id=local(u.local),b=ctx.scope.find([id]),source=ctx.scope.find(u.path);
  check(b?.kind==="struct"&&b.owner.local&&b.owner!==ctx.scope&&b.owner===source?.owner&&b.name===source.name);
  const name=local(b.name),{fields,ts}=record(b.owner,name),helpers=new Set(["assert_eq"]);
  const tests=p.tests.map(test=>{
    const entries=new Set<string>(),lines:Row=[];
    check(![id,"assert_eq","Some","None"].includes(test.name));
    for(const {comments,binding,name:macro,args} of test.checks){
      lines.push(...comments);
      if(binding){
        const row=args[0];
        check(!entries.has(binding)&&![id,"assert_eq","Some","None"].includes(binding)&&row[0]===id&&
          row[1]==="{"&&groupEnd(row,1)===row.length);
        entries.add(local(binding));
        const initialized=new Set<string>(),init:Row=[];
        for(const [k,colon,...value] of parts(row.slice(2,-1))){
          const type=fields.get(k);
          check(type&&colon===":"&&!initialized.has(k));
          initialized.add(k);
          init.push(k+": "+literal(value,type,atom,helpers));
        }
        check(initialized.size===fields.size);
        lines.push("const "+binding+" = "+id+"({ "+init.join(", ")+" });");
      }else{
        check(macro==="assert_eq"&&entries.has(args[0][0])&&args[0].slice(1).join(" ")===". to_string ( )");
        const expected=stringToken(args[1][0]);
        check(args[1].length===1&&expected!==undefined);
        lines.push("assert_eq("+args[0][0]+".to_string(), "+JSON.stringify(expected)+");");
      }
    }
    return [...test.comments,"export function "+test.name+"() {",indent([...lines,...test.footer].join("\n")),"}"].join("\n");
  });
  const spec=ctx.provide(b.owner,"display",ts);
  return [...p.header,"import { "+(name===id?id:name+" as "+id)+" } from "+JSON.stringify(spec)+";",
    "import { "+[...helpers].join(", ")+" } from "+JSON.stringify(compat)+";","",tests.join("\n\n"),...p.footer,
    "","if (import.meta.main) {",indent(p.tests.map(t=>t.name+"();").join("\n")),"}",""].join("\n");
}
