// A repeated table can declare a unit enum, lookup functions and a getter
// per row. Validate the expanded Rust in addition to the invocation. A
// changed macro body must never silently keep the old lookup behavior.
import type {Entry} from "./associated-impl-syntax";
import {parts as split} from "./fragment";
import {parts,type Row} from "./item-syntax";
import {expandImports,importRules} from "./macro-imports";
import {MethodSyntax} from "./method-syntax";
import {memberName,typeName} from "./record-fields";
import {attributes,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

export type TableEntry={
  variant:string;ns:string;key:string;method:string;target:Row;requirement:Row;offset:number;
};

export function tableColumns(tokens:Row,at:number){
  const rows:TableEntry[]=[],occupied=new Set(["constructor","prototype","items","missing","reverse_items",
    "get","set","from_def_id","iter","trim_missing","name","from_name","from_u32","variant_name",
    "target","required_generics","should_render","print_attribute"]);
  function identifier(row:Row){
    need(row.length===1,"expected a table identifier");
    const name=memberName(row[0]);
    need(!occupied.has(name)&&name===row[0],"conflicting table field "+name);
    occupied.add(name);
    return name;
  }
  need(tokens.length&&tokens.at(-1)===";","missing final table separator");
  for(const entry of split(tokens,";")){
    const fields=parts(entry,true);
    need(fields.length===5&&fields[1].length===3&&fields[1][1]==="::","invalid lookup row");
    const [ns,,key]=fields[1];
    rows.push({variant:identifier(fields[0]),ns:typeName(ns),key:memberName(key),
      method:identifier(fields[2]),target:fields[3],requirement:fields[4],offset:at});
    at+=entry.length+1;
  }
  return rows;
}

function matches(c:MethodSyntax,kind:string,arity:string,rows:TableEntry[],head:string,expression:(entry:TableEntry)=>Row,reverse=false){
  c.need("pub","fn",head);
  if(reverse)c.need("(","name",":","Symbol",")","->","Option","<","Self",">","{","match","name","{");
  else {
    c.need("(");
    if(head==="required_generics")c.need("&");
    c.need("self",")","->");
    if(head==="variant_name")c.need("&","'","static","str");
    else c.need(head==="name"?"Symbol":head==="target"?"Target":arity);
    c.need("{","match","self","{");
  }
  for(const entry of rows){
    if(reverse)c.need(entry.ns,"::",entry.key);
    else c.need(kind,"::",entry.variant);
    c.need("=>",...expression(entry),",");
  }
  if(reverse)c.need("_","=>","None",",");
  c.need("}","}");
}
function doc(c:MethodSyntax){
  while(c.accept("#")){
    const attr=c.group("[");
    need(attr[0]==="doc"&&attr[1]==="=","unsupported table attribute");
  }
}

export function tableEnum(scope:RecordScope,storage:string,arity:string,definition:Entry,call:Entry){
  const d=definition.d.row,r=call.d.row;
  need(!definition.d.start&&!call.d.start&&d[1]==="!"&&d[2]===call.kind&&r[1]==="!"&&r[2]==="{",
    "missing local table definition");
  const body=r.slice(3,-1),rows=tableColumns(body,call.at+3);
  const expanded=expandImports(importRules(d.slice(4,-1),true),body);
  need(expanded,"unmatched table rule");
  const c=new MethodSyntax(expanded);
  const attrs=attributes(expanded);
  need(attrs.attrs.length===1&&shape(attrs.attrs[0],
    "derive(Debug,Copy,Clone,PartialEq,Eq,Hash,StableHash,Encodable,BlobDecodable,PrintAttribute)"),
    "unsupported table derivation");
  const kind=typeName(expanded[attrs.end+2]);
  c.need(...expanded.slice(0,attrs.end),"pub","enum",kind,"{");
  const symbol=scope.find([kind]);
  need(symbol?.owner===scope&&symbol.expandedDeclaration&&symbol.expandedDeclaration.row.join(" ")===
    expanded.slice(0,symbol.expandedDeclaration.row.length).join(" "),"stale table enum");
  for(const {variant} of rows){doc(c);c.need(variant,",");}
  c.need("}","impl",kind,"{","fn","from_u32","(","u",":","u32",")","->","Option","<",kind,">","{");
  for(const {variant} of rows)c.need("if","u","==",kind,"::",variant,"as","u32","{",
    "return","Some","(",kind,"::",variant,")","}");
  c.need("None","}");
  matches(c,kind,arity,rows,"name",r=>[r.ns,"::",r.key]);
  matches(c,kind,arity,rows,"from_name",r=>["Some","(",kind,"::",r.variant,")"],true);
  matches(c,kind,arity,rows,"variant_name",r=>["stringify","!","(",r.variant,")"]);
  matches(c,kind,arity,rows,"target",r=>r.target);
  matches(c,kind,arity,rows,"required_generics",r=>r.requirement);
  c.need("}","impl",storage,"{");
  for(const {variant,method} of rows){
    doc(c);
    c.need("pub","fn",method,"(","&","self",")","->","Option","<","DefId",">","{",
      "self",".","items","[",kind,"::",variant,"as","usize","]","}");
  }
  c.need("}");c.done();
  return {kind,rows};
}
