import {inside,print,read} from "./choice-head";
import {sections} from "./expansion-bridge";
import {matchArms} from "./fragment";
import {instructionTable} from "./instruction-table";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {gccBuilder,gccHandles} from "./gcc-builder";
import {smallVectorInputs} from "./component-types";
import {signature} from "./lint-handler";
import {find,same} from "./query-contract";
import {source,requireCode} from "./jit-lanes";
import {need} from "./traversal-model";

function inputs(ctx:RecordIndex){
  const s=ctx.scope;
  const {r,lib,block}=gccHandles(s),{b,cx,src}=gccBuilder(s);
  need(s.find(["ToRValue"])?.owner===r,"gccjit::ToRValue");
  requireCode(source(lib.child("lvalue")),"impl<'ctx> ToRValue<'ctx> for LValue<'ctx>");
  const asm=source(lib.child("asm"));
  requireCode(source(block),"pub fn add_extended_asm(&self,loc:Option<Location<'ctx>>,asm_template:&str,)->ExtendedAsm<'ctx>");
  requireCode(asm,"pub fn set_volatile_flag(&self,flag:bool)");
  requireCode(asm,"pub fn add_output_operand(&self,asm_symbolic_name:Option<&str>,constraint:&str,dest:LValue<'ctx>,)");
  requireCode(asm,"pub fn add_input_operand(&self,asm_symbolic_name:Option<&str>,constraint:&str,src:RValue<'ctx>,)");
  requireCode(asm,"pub fn add_clobber(&self,victim:&str)");
  const layout=find(s,"TyAndLayout");
  signature(layout.owner,"pub type TyAndLayout<'tcx> = rustc_abi::TyAndLayout<'tcx, Ty<'tcx>>;");
  const impl=src.child("type_of");
  need(impl,"missing GCC layout implementation");
  same(impl,"TyAndLayout",layout);
  same(impl,"LayoutTypeCodegenMethods",find(s,"LayoutTypeCodegenMethods"));
  same(impl,"CodegenCx",find(b,"CodegenCx"));
  same(b,"BuilderMethods",find(s,"BuilderMethods"));
  signature(impl,"impl<'gcc,'tcx>LayoutTypeCodegenMethods<'tcx>for CodegenCx<'gcc,'tcx>{");
  signature(impl,"fn backend_type(&self,layout:TyAndLayout<'tcx>)->Type<'gcc>");
  signature(find(s,"LayoutTypeCodegenMethods").owner,"fn backend_type(&self,layout:TyAndLayout<'tcx>)->Self::Type;");
  signature(b,"impl<'a,'gcc,'tcx>BuilderMethods<'a,'tcx> for Builder<'a,'gcc,'tcx>{");
  signature(find(s,"BuilderMethods").owner,"fn llbb(&self)->Self::BasicBlock;");
  signature(cx,"pub usize_type:Type<'gcc>,");
  signature(cx,"pub isize_type:Type<'gcc>,");
  const op=find(s,"OperandRef");
  signature(op.owner,"pub struct OperandRef<'tcx,V>{");
  signature(op.owner,"pub fn immediate(self)->V");
  smallVectorInputs(s,["SmallVec"]);
  return ctx.provide(s,"api",`export { type str, type Option, Some, None } from "@rc2ts/compat";
export type SmallVec<T> = T[];
export interface RValue<T> { get_type(): T }
export interface ToRValue<V> { to_rvalue(): V }
export interface OperandRef<V> { immediate(): V }
export interface ExtendedAsm<V> {
    set_volatile_flag(flag: boolean): void;
    add_output_operand(name: string | null, constraint: string, dest: ToRValue<V>): void;
    add_input_operand(name: string | null, constraint: string, src: V): void;
    add_clobber(victim: string): void;
}
export interface Builder<V extends RValue<T>, T, F, L, TyAndLayout> {
    readonly location: L | null;
    readonly context: {
        new_cast(loc: L | null, value: V, dest_type: T): V;
        new_rvalue_zero(ty: T): V;
    };
    readonly usize_type: T;
    readonly isize_type: T;
    backend_type(layout: TyAndLayout): T;
    current_func(): F;
    new_temp(func: F, loc: L | null, typ: T): ToRValue<V>;
    llbb(): { add_extended_asm(loc: L | null, template: string): ExtendedAsm<V> };
}
`);
}

function codegen(row:string[],lookup:string){
  const a=read(row,`pub(super) fn @entry<'a,'gcc,'tcx>(
    @b:&Builder<'a,'gcc,'tcx>, @name:&str, @args:&[OperandRef<'tcx,RValue<'gcc>>],
    @layout:TyAndLayout<'tcx>,)->Option<RValue<'gcc>>{
    let TileAsm{template,operands,effect}=@lookup(@name)?;
    let @result=match effect{
      Effect::Vector=>{
        let @ty=@b.backend_type(@layout);
        Some(@b.new_temp(@b.current_func(),@b.location,@ty))
      }
      Effect::TileOnly|Effect::Memory=>None,
    };
    assert_eq!(@args.len(),operands.len(),@@error);
    let @inputs:SmallVec<[_;3]> =@args.iter().zip(operands).map(|(@arg,&@operand)|match @operand{
      Operand::Constant|Operand::Register=>@arg.immediate(),
      Operand::Stride=>{@b.context.new_cast(@b.location,@arg.immediate(),@b.usize_type)}
    }).collect();
    let @asm=@b.llbb().add_extended_asm(@b.location,template);
    @asm.set_volatile_flag(true);
    if let Some(@result)=@result{@asm.add_output_operand(None,@@constraint,@result);}
    for (@operand,@input) in operands.iter().zip(@inputs){
        @asm.add_input_operand(None,@operand.@method(),@input);
    }
    match effect{
        Effect::Memory=>{@asm.add_clobber(@@clobber);}
        Effect::TileOnly|Effect::Vector=>{}
    }
    Some(match @result{
        Some(@result)=>@result.to_rvalue(),
        None=>@b.context.new_rvalue_zero(@b.isize_type),
    })
  }`,{lookup:[lookup]});
  const split=stringToken(a.error[0])?.split("{"+a.name[0]+"}");
  need(split?.length===2&&split.every(x=>!/[{}]/.test(x)),"instruction argument count message");
  const names=["entry","b","name","args","layout","result","ty","inputs","arg","operand","asm","input","method","lookup"];
  a.args=[a.args[0]==="arguments"?"args":a.args[0]];
  const all=[...names.map(k=>typeName(a[k][0])),"template","operands","effect","data","i","None","Some","Operand","Effect","Error"];
  need(new Set(all).size===all.length,"assembly binding conflict");
  // Keep text distinct from interpolation holes, including arbitrary @ names.
  const quote=(value:string)=>JSON.stringify(value).replaceAll("@","\\u0040");
  const quoted=(value:string)=>{
    const text=stringToken(value);
    need(text!==undefined&&!text.includes("\0"),"assembly literal");
    return quote(text);
  };
  const err=quote(split[0])+" + @name + "+quote(split[1]);
  return {method:a.method[0],code:print(a,`export function @entry<V extends RValue<T>, T, F, L, TyAndLayout>(
    @b: Builder<V, T, F, L, TyAndLayout>,
    @name: str,
    @args: readonly OperandRef<V>[],
    @layout: TyAndLayout,
): Option<V> {
    const data = @lookup(@name);
    if (data === None) return None;
    const { template, operands, effect } = data;

    let @result: Option<ToRValue<V>> = None;
    if (effect === Effect.Vector) {
        const @ty = @b.backend_type(@layout);
        @result = Some(@b.new_temp(@b.current_func(), @b.location, @ty));
    }
    if (@args.length !== operands.length) throw Error(${err});
    const @inputs: SmallVec<V> = [];
    for (let i = 0; i < @args.length; i++) {
        const @arg = @args[i], @operand = operands[i];
        switch (@operand) {
            case Operand.Constant:
            case Operand.Register: @inputs.push(@arg.immediate()); break;
            case Operand.Stride: @inputs.push(@b.context.new_cast(@b.location, @arg.immediate(), @b.usize_type)); break;
        }
    }

    const @asm = @b.llbb().add_extended_asm(@b.location, template);
    @asm.set_volatile_flag(true);
    if (@result !== None) @asm.add_output_operand(None, ${quoted(a.constraint[0])}, @result);
    for (let i = 0; i < @inputs.length; i++) {
        const @operand = operands[i], @input = @inputs[i];
        @asm.add_input_operand(None, @method(@operand), @input);
    }
    if (effect === Effect.Memory) @asm.add_clobber(${quoted(a.clobber[0])});
    return Some(@result !== None ? @result.to_rvalue() : @b.context.new_rvalue_zero(@b.isize_type));
}`)};
}

export function operandAssembly(t:string[],get:()=>RecordIndex){
  if(!["add_extended_asm","SmallVec","macro_rules","set_volatile_flag"].every(x=>t.includes(x)))return;
  const m=sections(t);
  read(m.imports,`use gccjit::{RValue,ToRValue};use rustc_codegen_ssa::mir::operand::OperandRef;
    use rustc_codegen_ssa::traits::{BuilderMethods,LayoutTypeCodegenMethods};use rustc_data_structures::smallvec::SmallVec;
    use rustc_middle::ty::layout::TyAndLayout;use crate::builder::Builder;`);
  need(m.items.length===6,"asm declarations");
  const [record,op,cons,effect,table,entry]=m.items.map(x=>x.body);
  read(record,"struct TileAsm{template:&'static str,operands:&'static [Operand],effect:Effect,}");
  read(op,"#[derive(Clone,Copy)]enum Operand{Constant,Register,Stride,}");
  read(effect,"enum Effect{TileOnly,Memory,Vector,}");
  const macros=instructionTable(table),body=codegen(entry,macros.lookup);
  const c=read(cons,"impl Operand{fn @method(self)->&'static str{match self @@arms}}",{method:[body.method]});
  const tags=new Set(["Constant","Register","Stride"]);
  const cases=matchArms(inside(c.arms)).map(arm=>{
    const id=read(arm.pattern,"Operand::@id").id[0],v=stringToken(arm.value[0]);
    need(tags.delete(id)&&arm.value.length===1&&v!==undefined&&!v.includes("\0"),"asm constraint");
    return "case Operand."+id+": return "+JSON.stringify(v)+";";
  });
  need(tags.size===0,"missing asm constraint");
  const ctx=get(),s=ctx.scope;
  need(["assert_eq","concat","Some","None","Option"].every(k=>s.prelude(k)&&!s.macro([k])),"shadowed assembly macro");
  const spec=inputs(ctx);
  const at=(i:number,code:string)=>[...m.items[i].docs,...m.items[i].comments,code].join("\n");
  return [...m.header,'import type { RValue, ToRValue, OperandRef, SmallVec, Builder } from "'+spec+'";',
    'import { str, Option, None, Some } from "'+spec+'";',"",
    at(0,`interface TileAsm {
    template: str,
    operands: readonly Operand[],
    effect: Effect,
}`),"",at(1,"enum Operand { Constant, Register, Stride }"),"",
    at(2,`function ${body.method}(self: Operand): str {
    switch (self) {
${indent(indent(cases.join("\n")))}
    }
}`),"",at(3,"enum Effect { TileOnly, Memory, Vector }"),"",
    at(4,macros.code),"",at(5,body.code),...m.footer,""].join("\n");
}
