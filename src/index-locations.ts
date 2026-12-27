import {indexBrand} from "./index-type";
// A body exposes MIR blocks through Deref<IndexSlice>. Check that view,
// both index expansions and the key type of every vector independently.
import {implementationItems} from "./associated-impl-syntax";
import {collections} from "./collection-types";
import {growableStorage} from "./indexed-schema";
import {metadataAttribute} from "./item-attributes";
import {outside,parts,type Row} from "./item-syntax";
import {linkedSpecifier,verifyEvent} from "./linked-schema";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {members,method,type Method} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {recordFields,typeName,variants} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

function contracts(scope:RecordScope){
  const block=scope.orderedIndex?.(["BasicBlock"]),mir=scope.find(["BasicBlock"])?.owner;
  const vec=scope.find(["IndexVec"]),idx=vec?.owner.find(["Idx"]);
  need(block&&block.name==="BasicBlock"&&mir&&vec&&idx&&vec.name==="IndexVec"&&idx.name==="Idx"&&
    ["Body","Location"].every(k=>scope.find([k])?.owner===mir&&scope.find([k])?.name===k)&&
    scope.primitive("usize")&&["Iterator","assert","debug_assert","Clone","Copy","Debug"].every(n=>scope.prelude(n)),"MIR input");
  growableStorage(vec,idx);
  signature(mir,"pub basic_blocks:BasicBlocks<'tcx>,");
  signature(mir,"pub struct Location {pub block:BasicBlock,pub statement_index:usize,}");
  signature(mir,"pub statements:ThinVec<Statement<'tcx>>,");
  const blocks=mir.find(["BasicBlocks"])?.owner;
  signature(blocks,"pub struct BasicBlocks<'tcx>{basic_blocks:IndexVec<BasicBlock,BasicBlockData<'tcx>>,");
  signature(blocks,"impl<'tcx> std::ops::Deref for BasicBlocks<'tcx>{");
  signature(blocks,"fn deref(&self)->&IndexSlice<BasicBlock,BasicBlockData<'tcx>> { &self.basic_blocks }");
  need(blocks?.find(["IndexVec"])?.owner===vec.owner&&blocks.find(["BasicBlock"])?.owner===mir,"MIR storage");
  const slice=blocks.find(["IndexSlice"])?.owner;
  signature(slice,"pub fn iter(&self)->slice::Iter<'_,T>{self.raw.iter()}");
  signature(slice,"pub fn iter_enumerated(&self)->impl DoubleEndedIterator<Item=(I,&T)>+ExactSizeIterator{let _=I::new(self.len());self.raw.iter().enumerate().map(|(n,t)|(I::new(n),t))}");
  signature(slice,"self.raw.get(index.into_slice_idx())");
  signature(vec.owner,"fmt::Debug::fmt(self.as_slice(),fmt)");
  signature(vec.owner,"fn extend<J:IntoIterator<Item=T>>(&mut self,iter:J){self.raw.extend(iter);}");
  return {mir,block,idx};
}

type Info={scope:RecordScope;name:string;key:string;fields:Map<string,string>;tag?:string;tags:Row;
  methods:Map<string,Method>;ops:Map<string,Method>;imports:Set<string>;reserved:Set<string>;debug:boolean};
type Value={type:string;code:string};
function simple(code:string,type="usize"):Value{return {code,type};}
function vector(key:string,value:string){return "IndexVec<"+key+", "+value+">";}
const offsets=vector("BasicBlock","usize");
const quote=(id:string)=>JSON.stringify(id);

class Body{
  vars=new Map<string,string>();
  constructor(private info:Info,private fn:Method,private onKey:boolean){}
  private bind(name:string,type:string){
    need(!this.vars.has(name)&&!this.info.reserved.has(name)&&name!=="self","shadowed "+name);
    this.vars.set(typeName(name),type);
  }
  private value(row:Row,expected?:string):string{
    const v=this.expr(row);
    need(!expected||v.type===expected,"expected "+expected+", got "+v.type);
    return v.code;
  }
  private index(id:string){
    const type=this.vars.get(id);
    need(type==="BasicBlock"||type===this.info.key,"typed index");
    this.info.imports.add("I");
    return "I("+id+").index()";
  }
  private expr(row:Row):Value{
    const {key,fields,tag,tags}=this.info;
    const [id]=row;
    if(row.length===1){
      if(/^(0|[1-9]\d{0,8})$/.test(id))return simple(id);
      const t=this.vars.get(id);need(t,"binding "+id);
      return simple(id,t);
    }
    for(const ops of [["<"],["+","-"],["*","/"]]){
      let at=0;
      for(const op of ops)for(let i=outside(row,op);i<row.length;i=outside(row,op,i+1))at=Math.max(at,i);
      if(!at)continue;
      const left=this.value(row.slice(0,at),"usize"),right=this.value(row.slice(at+1),"usize"),op=row[at];
      const code=left+" "+op+" "+right;
      if(op==="/"){
        need(/^[1-9]\d*$/.test(right),"positive divisor");
        return simple("Math.floor("+code+")");
      }
      return simple(code,op==="<"?"bool":"usize");
    }
    if(id==="("){
      const c=new MethodSyntax(row),group=c.group("(");c.done();
      return simple("("+this.value(group,"usize")+")");
    }
    if(id==="*"){
      const max=shape(row,"*@vec.iter().max().unwrap()");
      if(max){
        need(this.vars.get(max.vec)===offsets,"offset maximum");
        return simple(max.vec+".iter().max().unwrap()");
      }
      const get=shape(row,"*self.@field.get(@block).unwrap_or(&self.@defaultValue)");
      need(get&&fields.get(get.field)===offsets&&fields.get(get.defaultValue)==="usize"&&this.vars.get(get.block)==="BasicBlock","optional lookup");
      return simple("this.self."+get.field+".get("+get.block+").unwrap_or(this.self."+get.defaultValue+")");
    }
    if(id==="Location"){
      const c=new MethodSyntax(row);c.take();
      const keys=parts(c.group("{")).map(r=>{need(r.length===1,"field shorthand");return r[0];});c.done();
      need(keys.length===2&&keys.includes("block")&&keys.includes("statement_index")&&
        this.vars.get("block")==="BasicBlock"&&this.vars.get("statement_index")==="usize","location fields");
      return simple("{ "+keys.join(", ")+" }","Location");
    }
    if(row[1]==="::"){
      const c=new MethodSyntax(row);c.need(id,"::");const member=c.take(),args=c.group("(");c.done();
      if(id===tag&&tags.includes(member))return simple('{ tag: '+quote(member)+', data: '+this.value(args,"Location")+' }',id);
      need((id===key||id==="BasicBlock")&&["new","from_usize"].includes(member),"index conversion");
      return simple(id+"."+member+"("+this.value(args,"usize")+")",id);
    }
    if(id==="self"&&!this.onKey){
      const c=new MethodSyntax(row);c.need("self",".");
      const k=c.take(),type=fields.get(k);
      if(c.peek()==="("){
        const fn=this.info.methods.get(k);
        need(fn&&fn.params.length===1&&fn.receiver==="shared","receiver call");
        const arg=this.value(c.group("("),fn.params[0].type.join(""));c.done();
        return simple("this."+k+"("+arg+")",fn.result.join(""));
      }
      need(type,"table field "+k);
      const base="this.self."+k;
      if(!c.peek())return simple(base,type);
      const reverse=type===vector(key,"BasicBlock");need(reverse||type===offsets,"index vector");
      const index=this.value(c.group("["),reverse?key:"BasicBlock");c.done();
      return simple(base+".at("+index+")",reverse?"BasicBlock":"usize");
    }
    const rem=shape(row.slice(0,7),"@id.index().is_multiple_of");
    if(rem){
      const c=new MethodSyntax(row.slice(7)),n=this.value(c.group("("),"usize");c.done();
      need(/^[1-9]\d*$/.test(n),"nonzero divisor");return simple(this.index(id)+" % "+n+" === 0","bool");
    }
    if(shape(row,"@id.index()"))return simple(this.index(id));
    const method=shape(row,"@id.@fn()");
    if(method&&this.vars.get(id)===key){
      const f=this.info.ops.get(method.fn);
      need(f&&f.params.length===0&&f.receiver==="value","index method");
      return simple(method.fn+"("+id+")",f.result.join(""));
    }
    throw SyntaxError("unverified value "+row.join(" "));
  }
  private tail(row:Row,type:string):string{
    const c=new MethodSyntax(row),{tag,tags}=this.info;
    if(c.accept("if")){
      const at=outside(row,"{"),test=this.value(row.slice(1,at),"bool"),branches=new MethodSyntax(row.slice(at));
      const yes=this.tail(branches.group("{"),type);branches.need("else");
      const no=this.tail(branches.group("{"),type);branches.done();
      return "if ("+test+") {\n"+indent(yes)+"\n} else {\n"+indent(no)+"\n}";
    }
    if(c.accept("match")){
      const at=outside(row,"{"),subject=this.value(row.slice(1,at),tag),arms=new MethodSyntax(row.slice(at)),remaining=new Set(tags);
      need(tag&&type==="Location"&&!this.vars.has("rich"),"exhaustive payload match");
      const cases=parts(arms.group("{"),true).map(r=>{
        const arm=shape(r,"@tag::@variant(@item)=>@item",{tag});
        need(arm&&remaining.delete(arm.variant),"payload arm");
        return "    case "+quote(arm.variant)+": return rich.data;";
      });
      arms.done();need(!remaining.size,"missing match arm");
      return ["let rich = "+subject+";","switch (rich.tag) {",...cases,"}"].join("\n");
    }
    if(type==="Iterator"){
      const range=shape(row,"(0..self.@count).map(@key::from_usize)",{key:this.info.key});
      need(range&&this.info.fields.get(range.count)==="usize","index range");this.info.imports.add("Range");
      return "return Range(0, this.self."+range.count+").map(n => "+range.key+".from_usize(n));";
    }
    return "return "+this.value(row,type)+";";
  }
  private storage(c:MethodSyntax,body:string){
    const {key,fields,name}=this.info;
    c.need("let","mut");const count=c.take();this.bind(count,"usize");c.need("=","0",";","let");
    const list=c.take();this.bind(list,offsets);
    const annotation=c.accept(":","IndexVec","<","BasicBlock",",","usize",">");
    c.need("=",body,".","basic_blocks",".","iter","(",")",".","map","(","|");
    const block=c.take();c.need("|","{","let");
    const saved=c.take();
    need([block,saved].every(n=>typeName(n)===n&&!this.vars.has(n)&&!this.info.reserved.has(n))&&block!==saved,"map binding");
    c.need("=",count,";",count,"+","=");
    const grouped=c.accept("(");
    c.need(block,".","statements",".","len","(",")","+","1");
    let step=block+".statements.len() + 1";
    if(grouped){
      c.need(")","*");const scale=c.take();
      need(/^[1-9]\d{0,7}$/.test(scale),"stride");
      step="("+step+") * "+scale;
    }
    c.need(";",saved,"}",")",".","collect","(",")",";");
    // A declared collection type can allocate the destination directly.
    // When the type is inferred at collect(), keep the lazy map adapter.
    const lines=["let "+count+" = 0;"];
    if(annotation)lines.push(
      "let "+list+": "+offsets+" = IndexVec.with_capacity<BasicBlock, usize>("+body+".basic_blocks.len(), BasicBlock);",
      "for (let "+block+" of "+body+".basic_blocks.values()) {"
    );
    else lines.push("let "+list+" = "+body+".basic_blocks.iter().map("+block+" => {");
    lines.push("    let "+saved+" = "+count+";","    "+count+" += "+step+";",
      annotation?"    "+list+".push("+saved+");":"    return "+saved+";",annotation?"}":"}).collect();");
    if(c.accept("let","mut")){
      const lookup=c.take();this.bind(lookup,vector(key,"BasicBlock"));
      c.need("=","IndexVec","::","with_capacity","(",count,")",";","for","(");
      const bb=c.take();c.need(",");const data=c.take();
      need([bb,data].every(n=>typeName(n)===n&&!this.vars.has(n)&&!this.info.reserved.has(n))&&bb!==data,"loop binding");
      c.need(")","in",body,".","basic_blocks",".","iter_enumerated","(",")","{",lookup,".","extend","(","(","0","..","=",data,".","statements",".","len","(",")",")",".","map","(","|","_","|",bb,")",")",";","}");
      this.info.imports.add("repeat_n");
      need(![bb,data,...this.vars.keys()].includes("i"),"index cursor collision");
      lines.push("let "+lookup+" = IndexVec.with_capacity<"+key+", BasicBlock>("+count+", "+key+");",
        "for (let i = 0; i < "+body+".basic_blocks.len(); i++) {",
        "    let "+bb+" = BasicBlock.new(i), "+data+" = "+body+".basic_blocks.at("+bb+");",
        "    "+lookup+".extend(repeat_n("+bb+", "+data+".statements.len() + 1));","}");

    }
    while(c.peek()==="debug"){
      need(this.info.debug,"debug binding");c.need("debug","!");
      const args=c.group("(");c.need(";");
      verifyEvent(this.info.scope,"debug",args);
      const fmt=stringToken(args[0]);
      need(args.length===3&&args[1]===","&&[count,list].includes(args[2])&&fmt!==undefined&&
        /^(?:[^{}]*)\{:#?\?\}(?:[^{}]*)$/.test(fmt),"debug payload");
      lines.push("debug("+quote(fmt)+")?.("+args[2]+(args[2]===list?".as_slice()":"")+");");
    }
    while(c.peek()==="debug_assert"||c.peek()==="assert")lines.push(this.assert(c));
    c.need("Self");
    const seen=new Set(fields.keys()),values=parts(c.group("{")).map(r=>{
      need(r.length===1&&seen.delete(r[0])&&fields.get(r[0])===this.vars.get(r[0]),"field "+r[0]);
      return r[0];
    });
    need(!seen.size,"missing fields");c.done();
    lines.push("return new "+name+"({ "+values.join(", ")+" });");
    return lines;
  }
  private assert(c:MethodSyntax){
    const key=c.take();c.need("!");this.info.imports.add(key);
    need(!this.info.scope.macro([key]),"shadowed macro");
    const arg=this.value(c.group("("),"bool");c.need(";");
    return key+"("+arg+");";
  }
  private binding(c:MethodSyntax){
    const row=c.rest(),i=outside(row,";");
    need(i<row.length,"binding terminator");c.need(...row.slice(0,i+1));
    const stmt=row.slice(0,i);
    const loc=shape(stmt,"Location{block,statement_index}=@name");
    if(loc){
      need(this.vars.get(loc.name)==="Location","location input");
      this.bind("block","BasicBlock");this.bind("statement_index","usize");
      return "let { block, statement_index } = "+loc.name+";";
    }
    if(row[0]==="("){
      const pattern=shape(stmt,"(@block,&@first)=self.@list.iter_enumerated().rfind(|&(_,&@v)|@v<=@n).unwrap()");
      need(pattern&&this.info.fields.get(pattern.list)===offsets&&this.vars.get(pattern.n)==="usize"&&pattern.v!==pattern.n,"reverse search");
      const {block,first,list,v,n}=pattern;
      this.bind(block,"BasicBlock");this.bind(first,"usize");typeName(v);
      this.info.imports.add("iter_enumerated");
      return "let ["+block+", "+first+"] = iter_enumerated(this.self."+list+").rfind(([_, "+v+"]) => "+v+" <= "+n+").unwrap();";
    }
    need(stmt[1]==="=","immutable binding");
    const v=this.expr(stmt.slice(2));this.bind(stmt[0],v.type);
    return "let "+stmt[0]+" = "+v.code+";";
  }
  render(){
    const f=this.fn,{key,name,tag}=this.info,c=new MethodSyntax(f.body!);
    const ctor=!f.receiver;
    if(f.receiver)this.vars.set("self",this.onKey?key:name);
    const params=f.params.map(p=>{
      const t=ctor&&shape(p.type,"&Body<'_>")?"Body":p.type.join("");
      need(ctor?t==="Body":[key,"BasicBlock","Location"].includes(t),"parameter");
      this.bind(p.name,t);return p.name+": "+t;
    });
    let result=f.result.join("");
    const lines:Row=[];
    if(ctor){
      need(!this.onKey&&result==="Self"&&f.params.length===1,"constructor");
      lines.push(...this.storage(c,f.params[0].name));result="";
    }else{
      if(shape(f.result,"impl Iterator<Item=@key>",{key}))result="Iterator";
      need([key,"usize","Location","BasicBlock","bool",tag,"Iterator"].includes(result),"result "+result);
      while(c.peek()==="let"||c.peek()==="assert"||c.peek()==="debug_assert")
        lines.push(c.accept("let")?this.binding(c):this.assert(c));
      lines.push(this.tail(c.rest(),result));
    }
    if(this.onKey)params.unshift("self: "+key);
    return (this.onKey?"function ":ctor?"static ":"")+f.name+"("+params.join(", ")+")"+
      (!result||result==="Iterator"?"":": "+(result==="bool"?"boolean":result))+" {\n"+indent(lines.join("\n"))+"\n}";
  }
}

export function locationTable(tokens:Row,r:ResolveUse){
  if(!r.recordIndex||!r.localIndex||!tokens.includes("BasicBlock")||!tokens.includes("Location")||!tokens.includes("IndexVec")||!tokens.includes("orderable"))return;
  const plan=implementationItems(tokens,["struct","impl","enum","!"]);
  need(plan,"location table");
  const ctx=r.recordIndex(),scope=ctx.scope,{mir,block,idx}=contracts(scope);
  const {items,groups,notes}=plan,{d:record}=items[0];
  const uses=groups.flat(),debug=uses.some(u=>u.local==="debug");
  const expect=new Set(["IndexVec","BasicBlock","Body","Location"]);
  if(debug)expect.add("debug");
  if(uses.some(u=>u.local==="Idx")){
    need(scope.find(["Idx"])?.owner===idx.owner,"index trait");expect.add("Idx");
  }
  need(uses.every(u=>!u.glob&&!u.selfImport&&expect.delete(u.local))&&!expect.size,"input imports");
  const macros=items.filter(e=>!["impl","struct","enum"].includes(e.kind));
  need(macros.length===1&&items[0].kind==="struct"&&record.vis==="pub"&&!record.attrs.length,"table record");
  const {row,start,attrs,vis}=macros[0].d,bang=row.indexOf("!"),args=row.slice(bang+2,-1);
  need(!vis&&!attrs.length&&bang>0&&row[bang+1]==="{"&&row.at(-1)==="}"&&start===0,"index macro");
  const local=r.localIndex(row.slice(0,bang).filter(t=>t!=="::"),args);
  const ordered=local&&scope.orderedIndex?.([local.name]);
  need(local&&ordered&&!local.constants.size&&!local.associated.size,"public ordered index");
  const {name:key,max}=ordered,name=typeName(record.row[record.start+1]);
  const fields=new Map<string,string>();
  need(record.row[record.start+2]==="{","named fields");
  for(const [id,f] of recordFields(record.row.slice(record.start+3,-1))){
    const v=shape(f.type,"IndexVec<@i,@t>"),t=v?vector(v.i,v.t):f.type.join("");
    need(!f.vis&&!f.initial&&[offsets,vector(key,"BasicBlock"),"usize"].includes(t),"table storage");
    fields.set(typeName(id),t);
  }
  const imports=new Set(["Index as Idx","Indices as IndexVec","usize","newtype_index"]);
  const info:Info={scope,name,key,fields,imports,debug,tags:[],methods:new Map(),ops:new Map(),reserved:new Set()};
  const pre=notes(items[0].at),lines:Row=[];
  const state=name+"State",ns=scope.id+"::"+key;
  for(const item of items.slice(1)){
    const {kind,d}=item,{row,start,attrs}=d;
    if(item===macros[0])continue;
    if(kind==="impl"){
      const target=row[start+1];
      need(!d.vis&&!attrs.length&&(target===name||target===key)&&row[start+2]==="{","inherent methods");
      const targetFns=target===key?info.ops:info.methods;
      need(!targetFns.size,"duplicate impl");
      for(const member of members(row,start+2)){
        const f=method(member);
        need(f?.body&&!f.generics.length&&!f.predicates.length&&member.row[member.start]==="fn"&&
          member.attrs.every(a=>metadataAttribute(a))&&!targetFns.has(f.name)&&
          (target===key?!member.vis&&f.receiver==="value":!!member.vis&&(!f.receiver||f.receiver==="shared")),"index method");
        targetFns.set(target===key?typeName(f.name):f.name,f);
      }
    }else{
      need(kind==="enum"&&!info.tag&&d.vis==="pub"&&row[start+2]==="{"&&attrs.length===1&&shape(attrs[0],"derive(Copy,Clone,Debug)"),"location variants");
      info.tag=typeName(row[start+1]);imports.add("Cases");
      for(const [id,v] of variants(row.slice(start+3,-1))){
        need(v.tuple?.length===1&&v.tuple[0].join("")==="Location","location payload");
        info.tags.push(typeName(id));
      }
    }
  }
  const names=[key,name,state,"repeat_n",...info.ops.keys(),...info.tag?[info.tag]:[],...uses.map(u=>u.local),"Math","Range","newtype_index","I","Cases","iter_enumerated","assert","debug_assert"];
  info.reserved=new Set(names);
  need(info.reserved.size===names.length&&info.methods.size,"duplicate declaration");
  for(const item of items){
    const {kind,d,at}=item;
    lines.push(...notes(at+1));
    if(kind==="struct"){
      lines.push("type "+state+" = {");
      for(const [id,type] of fields)lines.push("    "+id+": "+type+",");
      lines.push("};");
    }else if(kind==="enum"){
      lines.push("export type "+info.tag+" = Cases<{ "+info.tags.map(k=>k+": [Location]").join(", ")+" }>;");
    }else if(kind==="impl"){
      const op=d.row[d.start+1]===key,methods=op?info.ops:info.methods;
      if(!op)lines.push("export class "+name+" {","    constructor(private self: "+state+") {}");
      let offset=at+d.start+3;
      for(const f of methods.values()){
        offset+=f.decl.row.length;
        const rendered=[...notes(offset),new Body(info,f,op).render()].join("\n");
        lines.push(op?rendered:indent(rendered));
      }
      if(!op)lines.push("}");
    }else{
      lines.push(...notes(at+d.row.length),"export type "+key+" = Idx<"+quote(ns)+">;",
        "export const "+key+" = newtype_index<"+key+">("+max+");");
    }
    lines.push(...notes(at+d.row.length),"");
  }
  const spec=ctx.provide(mir,"Locations",[
    'import { IndexedRows, newtype_index } from '+quote(collections)+';',
    'export type BasicBlock = number & '+indexBrand(mir.id+"::BasicBlock")+';',
    'export const BasicBlock = newtype_index<BasicBlock>('+block.max+');',
    'export type Location = { block: BasicBlock; statement_index: number };',
    'export interface Body { basic_blocks: IndexedRows<BasicBlock, { statements: { len(): number } }> }',''
  ].join("\n"));
  return [...pre,'import { '+[...imports].join(", ")+' } from '+quote(collections)+';',
    'import { BasicBlock, Body, Location } from '+quote(spec)+';',
    ...debug?['import { debug } from '+quote(linkedSpecifier)+';']:[],"",...lines,...notes(Infinity)].join("\n").trimEnd()+"\n";
}
