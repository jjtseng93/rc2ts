// Lower finite matches on numeric discriminants. A Rust subset can contain
// holes: the enum bound alone does not prove that from_u32 accepts a value.
import type {Entry} from "./associated-impl-syntax";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {expandImports,importRules} from "./macro-imports";
import {MethodSyntax} from "./method-syntax";
import {stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import {unitEnum} from "./unit-enum";

export type Notes=(at:number)=>Row;
export function finiteEnum({d,at}:Entry,notes:Notes){
  const start=shape(d.row.slice(0,d.start+3),"#[derive(Debug,Clone,Copy,PartialEq)] pub enum @kind {");
  need(start,"expected a copyable unit enum");
  const kind=typeName(start.kind),names=new Set<string>(),lead=notes(at+d.start+3);
  let index=at+d.start+3;
  const variants=parts(d.row.slice(d.start+3,-1)).map(row=>{
    need(row.length===1,"expected a unit discriminant");
    const name=memberName(row[0]),docs=notes(index+1);
    index+=2;
    names.add(name);
    return {name,docs};
  });
  need(names.size>0&&names.size<=128,"enum exceeds mask width");
  return {kind,names,ts:[...lead,unitEnum(kind,variants,notes(at+d.row.length))].join("\n")};
}

function message(token:string,argument:string){
  const text=stringToken(token),pieces=text?.split("{}");
  need(pieces?.length===2&&!pieces.some(s=>/[{}]/.test(s)),"expected a single display field");
  return [JSON.stringify(pieces[0]),argument,...pieces[1]?[JSON.stringify(pieces[1])]:[]].join(" + ");
}

function conversion(kind:string,names:Set<string>,rule:Entry,p:MethodSyntax){
  const {d}=rule;
  need(shape(d.row.slice(0,4),"macro_rules! @id {"),"expected a conversion macro");
  const macro=typeName(d.row[2]),rules=importRules(d.row.slice(4,-1),true);
  need(rules.length===1,"invalid conversion macro");
  p.need("fn","from_u32","(");
  const val=typeName(p.take());
  p.need(":","u32",")","->",kind,"{","let");
  const variable=typeName(p.take());
  p.need("=",macro,"!");
  const match=expandImports(rules,p.group("{"));
  p.need(";",variable,"}");
  need(match&&shape(match.slice(0,3),"match @val {",{val})&&match.at(-1)==="}","expected a numeric match");
  const rows=parts(match.slice(3,-1)),fallback=rows.pop();
  need(fallback&&fallback.length===9&&shape(fallback.slice(0,5),"_ => panic!(")&&
    shape(fallback.slice(6),", @val)",{val}),"missing conversion panic");
  const seen=new Set<string>(),values=rows.map(row=>{
    const guard=shape(row,"@x if @x == @kind::@id as u32 => @kind::@id",{kind});
    need(guard&&names.has(guard.id)&&!seen.has(guard.id),"invalid conversion guard");
    seen.add(guard.id);
    return "T."+guard.id;
  });
  return `const T = ${kind};
const ${macro} = new Set([
    ${values.join(",\n    ")},
]);
function from_u32(${val}: number): ${kind} {
    if (!${macro}.has(${val})) throw Error(${message(fallback[5],val)});
    return ${val};
}`;
}

export function enumLookups(kind:string,names:Set<string>,rule:Entry,impl:Entry,
  notes:Notes,symbol:(ns:string,name:string)=>string){
  const p=new MethodSyntax(impl.d.row);
  p.need("impl",kind,"{");
  const output=[...notes(impl.at+3),conversion(kind,names,rule,p)];
  function entries(name:string,result:Row){
    p.need("pub","(","super",")","fn",name,"(","&","self",")","->",...result,"{","match","self");
    const rows=parts(p.group("{")),other=rows.pop(),seen=new Set<string>();
    need(other&&other[0]==="_"&&other[1]==="=>","expected a final wildcard");
    const cases=rows.map(row=>{
      const id=row[2];
      need(row[0]===kind&&row[1]==="::"&&names.has(id)&&row[3]==="=>"&&!seen.has(id),"invalid match arm");
      seen.add(id);
      return {id,value:row.slice(4)};
    });
    return {cases,fallback:other.slice(2)};
  }
  const kw=entries("is_keyword",["Option","<","Symbol",">"]);
  need(shape(kw.fallback,"None"),"missing symbol fallback");
  p.need("}");
  output.push(...notes(impl.at+impl.d.row.length-p.rest().length),
    `const keywords = new Map<${kind}, Option<Symbol>>([`,...kw.cases.map(({id,value})=>{
      const arm=shape(value,"Some(@ns::@name)");
      need(arm,"expected symbol constructor");
      return `    [${kind}.${id}, Some(${symbol(arm.ns,arm.name)})],`;
    }),`]);
export function is_keyword(self: ${kind}): Option<Symbol> {
    return keywords.get(self) ?? None;
}`);
  const text=entries("to_string",["String"]);
  const fallback=text.fallback.slice(),token=fallback[4];
  fallback[4]="literal";
  need(shape(fallback,"return format!(literal,self.is_keyword().unwrap())"),"unsupported formatting fallback");
  p.need(".","to_string","(",")","}","}");p.done();
  output.push(...notes(impl.at+impl.d.row.length),
    `const texts = new Map<${kind}, string>([`,...text.cases.map(({id,value})=>{
      const s=stringToken(value[0]);
      need(value.length===1&&s!==undefined,"expected string literal");
      return `    [${kind}.${id}, ${JSON.stringify(s)}],`;
    }),`]);
export function to_string(self: ${kind}): string {
    return texts.get(self) ?? (${message(token,"unwrapOption(is_keyword(self))")});
}`);
  return output.join("\n");
}
