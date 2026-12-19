import type {MirBody} from "./rustc";
import type {BasicBlock,SourceScope,Statement} from "./mir";
import {SourceInfo} from "./mir-cfg";
import {ByteSymbol} from "./format-bytes";
import {BinOp,UnOp,WithRetag,type AssertMessage,type Place,type Operand,type Rvalue,type TerminatorKind} from "../output/rustc_middle/src/mir/syntax.partial";
import {fmt_assert_args as assert_template} from "../output/rustc_middle/src/mir/terminator.partial";
import {Mutability,MutabilityImpl} from "../output/rustc_ast_ir/src/lib.partial";
export {OUTERMOST_SOURCE_SCOPE} from "./mir";
export type {BasicBlock,SourceScope};
export const RETURN_PLACE=0;
export type Formatter=string[];
export type PrettyPrintMirOptions={include_extra_comments:boolean};
type DebugInfo=MirBody["var_debug_info"][number];
type Location={block:BasicBlock,statement_index:number};
type Arg=string|number|DebugInfo|Location;

export function place(p:Place<unknown>){
  let name="_"+p.local;
  for(const field of p.projection)name="("+name+"."+field.index+": "+field.ty+")";
  return name;
}
function byte_string(v:ByteSymbol){
  let text='b"';
  for(const b of v.bytes){
    if(b===10)text+="\\n";
    else if(b===13)text+="\\r";
    else if(b===9)text+="\\t";
    else if(b===92 || b===34)text+="\\"+String.fromCharCode(b);
    else if(b>=32 && b<127)text+=String.fromCharCode(b);
    else text+="\\x"+b.toString(16).padStart(2,"0");
  }
  return text+'"';
}
export function operand(op:Operand<unknown>):string{
  if(op.tag!=="Constant")return (op.tag==="Move"?"move ":"copy ")+place(op.data);
  const {ty,value}=op.data.const_;
  if(value===null)return ty;
  if(value instanceof ByteSymbol)return "const "+byte_string(value);
  return "const "+(ty==="&str"?JSON.stringify(value):ty==="bool"?value:value+"_"+ty);
}

const binary=Object.values(BinOp),unary=Object.values(UnOp);
function rvalue(rv:Rvalue<unknown>):string{
  switch(rv.tag){
    case "Use":return (rv.retag===WithRetag.No?"no_retag ":"")+operand(rv.operand);
    case "Cast":return operand(rv.operand)+" as "+rv.ty+" ("+rv.kind.tag+")";
    case "UnaryOp":return unary[rv.op]+"("+operand(rv.operand)+")";
    case "BinaryOp":return binary[rv.op]+"("+operand(rv.operands[0])+", "+operand(rv.operands[1])+")";
    case "Aggregate":{
      const fields=rv.operands.raw;
      return "("+fields.map(operand).join(", ")+(fields.length===1?",":"")+")";
    }
  }
}
export function debug(statement:Statement<unknown>){
  const k=statement.kind;
  if(k.tag==="Assign")return place(k.data[0])+" = "+rvalue(k.data[1]);
  return k.tag+"(_"+k.data+")";
}

export function fmt_assert_args(msg:AssertMessage<unknown>,fmt:Formatter){
  const pattern=assert_template(msg);
  if(msg.tag!=="Overflow")write(fmt,pattern,operand(msg.data));
  else if(msg.op===BinOp.Shl || msg.op===BinOp.Shr)write(fmt,pattern,operand(msg.rhs));
  else write(fmt,pattern,operand(msg.lhs),operand(msg.rhs));
}

// Debug values for the MIR writer's named and positional format strings.
// Captures are passed in occurrence order so braces inside values stay literal.
function display(v:Arg){
  if(typeof v!=="object")return String(v);
  if("name" in v)return v.name+" => "+place(v.value);
  return "bb"+v.block+"["+v.statement_index+"]";
}
export function format(pattern:string,...args:Arg[]){
  let index=0;
  return pattern.replace(/\{\{|\}\}|\{[^{}]*\}/g,token=>{
    if(token==="{{")return "{";
    if(token==="}}")return "}";
    const text=display(args[index++]);
    if(token==="{0:1$}")return text.padEnd(Number(args[index++]));
    if(token==="{:A$}")return text.padEnd(Number(args.at(-1)));
    return text;
  });
}
export function write(w:Formatter,pattern:string,...args:Arg[]){w.push(format(pattern,...args));}
export function writeln(w:Formatter,pattern="",...args:Arg[]){w.push(format(pattern,...args),"\n");}
export function assert_eq(a:number|null,b:number){if(a!==b)throw Error("invalid MIR structure");}
export function start_location(block:number):Location{return {block,statement_index:0};}
export type TyCtxt={sess:{verbose_internals():boolean}};
export function write_mir_sig(tcx:TyCtxt,body:Body,w:Formatter){write(w,body.signature);}
export function comment(tcx:TyCtxt,info:SourceInfo){
  return "scope "+info.scope+" at bytes "+info.span.lo+".."+info.span.hi;
}
export class Writer{
  readonly tcx:TyCtxt;
  constructor(readonly options:PrettyPrintMirOptions={include_extra_comments:false}){
    this.tcx={sess:{verbose_internals:()=>options.include_extra_comments}};
  }
}

export class ScopeTree extends Map<number,number[]>{
  entry(parent:number){
    return {or_default:()=>{
      let children=this.get(parent);
      if(!children){children=[];this.set(parent,children);}
      return children;
    }};
  }
}

class MutabilityRef{
  constructor(private mode:Mutability){}
  prefix_str(){return MutabilityImpl.prefix_str(this.mode);}
}

class Blocks{
  constructor(private readonly data:MirBody["basic_blocks"]){}
  get(block:number){return this.data.get(block);}
  indices(){return this.data.raw.keys();}
  len(){return this.data.raw.length;}
}

// The compact MIR stores types, binding metadata and the source locations of
// storage/definitions separately. Join them for the lifetime of the writer.
export class Body{
  readonly source_scopes:MirBody["source_scopes"];
  readonly var_debug_info:DebugInfo[];
  readonly local_decls=new Map<number,{ty:string,mutability:MutabilityRef,source_info:SourceInfo}>();
  readonly basic_blocks:Blocks;
  readonly signature:string;
  constructor(body:MirBody){
    const args=body.signatures.get("crate::"+body.functionName)?.inputs??[];
    this.signature="fn "+body.functionName+"("+args.map((t,i)=>"_"+(i+1)+": "+t).join(", ")+") -> "+body.local_decls[0]+" ";
    this.source_scopes=body.source_scopes;
    this.var_debug_info=body.var_debug_info;
    this.basic_blocks=new Blocks(body.basic_blocks);
    const modes=new Map<number,Mutability>(),locations=new Map<number,SourceInfo>();
    for(const v of body.var_debug_info)modes.set(v.value.local,v.mode);
    for(const data of body.basic_blocks.raw){
      for(const stmt of data.statements){
        const k=stmt.kind;
        const id=k.tag==="Assign"?k.data[0].local:k.data;
        if(!locations.has(id))locations.set(id,stmt.source_info);
      }
      const {kind,source_info}=data.terminator;
      if(kind.tag==="Call" && !locations.has(kind.destination.local))locations.set(kind.destination.local,source_info);
    }
    const root=SourceInfo.outermost(body.source_scopes[0].span);
    for(const [id,ty] of body.local_decls.entries()){
      if(id===0 || id>args.length)this.local_decls.set(id,{ty,mutability:new MutabilityRef(modes.get(id)??Mutability.Mut),source_info:locations.get(id)??root});
    }
  }
}

export const UnwindAction={Continue:"Continue",Unreachable:"Unreachable",Cleanup:"Cleanup"} as const;
class Successors{
  constructor(private readonly targets:string[]){}
  count(){return this.targets.length;}
  next(){return this;}
  unwrap(){if(!this.targets.length)throw Error("missing successor");return this.targets[0];}
  enumerate(){return this.targets.entries();}
}
export class Base{
  private readonly edges:Successors;
  constructor(readonly kind:TerminatorKind<unknown>){
    const targets:string[]=[];
    switch(kind.tag){
      case "SwitchInt":for(const t of kind.targets.targets)targets.push("bb"+t);break;
      case "Call":case "Assert":case "Goto":
        if(kind.target!==null)targets.push("bb"+kind.target);
    }
    this.edges=new Successors(targets);
  }
  successors(){return this.edges;}
  unwind(){return this.kind.tag==="Call" || this.kind.tag==="Assert"?this.kind.unwind.tag:null;}
}
