import {visitorSource} from "./visitor-source";
import {bind,read,inside,print,type Captures} from "./choice-head";
import {groupEnd} from "./rust";
import type {Row} from "./item-syntax";
import {memberName} from "./record-fields";
import {stringToken} from "./record-code";
import {need} from "./traversal-model";
import {clifMemory} from "./clif-memory";
import type {RecordIndex} from "./record-index";

// Match operation bodies, independently of the receiver's name, file,
// declaration order and method names. `self` holds the Rust fields so a
// field and a method can have the same name without rebinding the receiver.
const ops=[
    ["debug_base_and_offset",
    `pub(crate) fn @method(self) -> (@PointerBase,Offset32){(self.base,self.offset)}`,
    `    @method() {
        const self = this.self;
        return [self.base, self.offset] as const;
    }`],
    ["get_addr",
    `pub(crate) fn @method(self,@fx:&mut FunctionCx<'_,'_,'_>) -> Value{match self.base{
        @PointerBase::@Addr(@base_addr) =>{let offset:i64 = self.offset.into(); if offset == 0{@base_addr} else{@fx.bcx.ins().iadd_imm_s(@base_addr,offset)}}
        @PointerBase::@Stack(@stack_slot) =>{@fx.bcx.ins().stack_addr(@fx.pointer_type,@stack_slot,self.offset)}
        @PointerBase::@Dangling(@align) =>{@fx.bcx.ins().iconst(@fx.pointer_type,i64::try_from(@align.bytes()).unwrap())}}}`,
    `    @method(@fx: FunctionCx) {
        const { self } = this, { base } = self;
        if (!base.tag) {
            const {v0:@base_addr} = base;
            const offset: i64 = self.offset.into();
            if (!offset) return @base_addr;
            return @fx.bcx.ins().iadd_imm_s(@base_addr, offset);
        }
        if (base.tag === 1) {
            const @stack_slot = base.v0;
            return @fx.bcx.ins().stack_addr(@fx.pointer_type, @stack_slot, self.offset);
        }
        const {v0:@align} = base;
        return @fx.bcx.ins().iconst(@fx.pointer_type, i64.try_from(@align.bytes()).unwrap());
    }`],
    ["offset",
    `pub(crate) fn @method(self,@fx:&mut FunctionCx<'_,'_,'_>,@extra_offset:Offset32) -> Self{self.@widen(@fx,@extra_offset.into())}`,
    `    @method(@fx: FunctionCx, @extra_offset: Offset32) {
        return this.@widen(@fx, @extra_offset.into());
    }`],
    ["offset_i64",
    `pub(crate) fn @method(self,@fx:&mut FunctionCx<'_,'_,'_>,@extra_offset:i64) -> Self{if let Some(@new_offset) = self.offset.try_add_i64(@extra_offset){@Pointer{base:self.base,offset:@new_offset}} else{let @base_offset:i64 = self.offset.into(); if let Some(@new_offset) = @base_offset.checked_add(@extra_offset){let @base_addr = match self.base{
        @PointerBase::@Addr(@addr)=>@addr,
        @PointerBase::@Stack(@stack_slot) =>{@fx.bcx.ins().stack_addr(@fx.pointer_type,@stack_slot,0)}
        @PointerBase::@Dangling(@align) =>{@fx.bcx.ins().iconst(@fx.pointer_type,i64::try_from(@align.bytes()).unwrap())}}; let @addr = @fx.bcx.ins().iadd_imm_s(@base_addr,@new_offset); @Pointer{base:@PointerBase::@Addr(@addr),offset:Offset32::new(0)}} else{panic!( @@overflow,@base_offset,@extra_offset );}}}`,
    `    @method(@fx: FunctionCx, @extra_offset: i64) {
        const self = this.self;
        const @new_offset = self.offset.try_add_i64(@extra_offset);
        if (@new_offset !== null) {
            return new @Pointer({ base: self.base, offset: @new_offset });
        } else {
            const @base_offset: i64 = self.offset.into();
            const @new_offset = i64.checked_add(@base_offset, @extra_offset);
            if (@new_offset !== null) {
                const @base_addr = !self.base.tag ? self.base.v0 :
                    self.base.tag === 1 ? @fx.bcx.ins().stack_addr(@fx.pointer_type, self.base.v0, 0) :
                    @fx.bcx.ins().iconst(@fx.pointer_type, i64.try_from(self.base.v0.bytes()).unwrap());
                const @addr = @fx.bcx.ins().iadd_imm_s(@base_addr, @new_offset);
                return new @Pointer({ base: @PointerBase.@Addr(@addr), offset: Offset32.new(0) });
            } else {
                panic(%panic%, @base_offset, @extra_offset);
            }
        }
    }`],
    ["offset_value",
    `pub(crate) fn @method(self,@fx:&mut FunctionCx<'_,'_,'_>,@extra_offset:Value) -> Self{match self.base{
        @PointerBase::@Addr(@addr)=>@Pointer{base:@PointerBase::@Addr(@fx.bcx.ins().iadd(@addr,@extra_offset)),offset:self.offset,},
        @PointerBase::@Stack(@stack_slot) =>{let @base_addr = @fx.bcx.ins().stack_addr(@fx.pointer_type,@stack_slot,self.offset); @Pointer{base:@PointerBase::@Addr(@fx.bcx.ins().iadd(@base_addr,@extra_offset)),offset:Offset32::new(0),}}
        @PointerBase::@Dangling(@align) =>{let @addr = @fx.bcx.ins().iconst(@fx.pointer_type,i64::try_from(@align.bytes()).unwrap()); @Pointer{base:@PointerBase::@Addr(@fx.bcx.ins().iadd(@addr,@extra_offset)),offset:self.offset,}}}}`,
    `    @method(@fx: FunctionCx, @extra_offset: Value) {
        const { self } = this, { base } = self;
        if (!base.tag) {
            const {v0:@addr} = base;
            return new @Pointer({ base: @PointerBase.@Addr(@fx.bcx.ins().iadd(@addr, @extra_offset)), offset: self.offset });
        }
        if (base.tag === 1) {
            const @stack_slot = base.v0;
            const @base_addr = @fx.bcx.ins().stack_addr(@fx.pointer_type, @stack_slot, self.offset);
            return new @Pointer({ base: @PointerBase.@Addr(@fx.bcx.ins().iadd(@base_addr, @extra_offset)), offset: Offset32.new(0) });
        }
        const {v0:@align} = base;
        const @addr = @fx.bcx.ins().iconst(@fx.pointer_type, i64.try_from(@align.bytes()).unwrap());
        return new @Pointer({ base: @PointerBase.@Addr(@fx.bcx.ins().iadd(@addr, @extra_offset)), offset: self.offset });
    }`],
    ["load",
    `pub(crate) fn @method( self,@fx:&mut FunctionCx<'_,'_,'_>,@ty:Type,@flags:MemFlagsData,) -> Value{match self.base{
        @PointerBase::@Addr(@base_addr)=>@fx.bcx.ins().load(@ty,@flags,@base_addr,self.offset),
        @PointerBase::@Stack(@stack_slot) =>{@fx.bcx.ins().stack_load(@fx.pointer_type,@ty,@stack_slot,self.offset)}
        @PointerBase::@Dangling(_align)=>unreachable!(),}}`,
    `    @method(@fx: FunctionCx, @ty: Type, @flags: MemFlagsData) {
        const { self } = this, { base } = self;
        if (!base.tag) {
            const {v0:@base_addr} = base;
            return @fx.bcx.ins().load(@ty, @flags, @base_addr, self.offset);
        }
        if (base.tag === 1) {
            const @stack_slot = base.v0;
            return @fx.bcx.ins().stack_load(@fx.pointer_type, @ty, @stack_slot, self.offset);
        }
        unreachable();
    }`],
    ["store",
    `pub(crate) fn @method(self,@fx:&mut FunctionCx<'_,'_,'_>,@value:Value,@flags:MemFlagsData){match self.base{
        @PointerBase::@Addr(@base_addr) =>{@fx.bcx.ins().store(@flags,@value,@base_addr,self.offset);}
        @PointerBase::@Stack(@stack_slot) =>{@fx.bcx.ins().stack_store(@fx.pointer_type,@value,@stack_slot,self.offset);}
        @PointerBase::@Dangling(_align)=>unreachable!(),}}`,
    `    @method(@fx: FunctionCx, @value: Value, @flags: MemFlagsData) {
        const { self } = this, { base } = self;
        if (!base.tag) {
            const {v0:@base_addr} = base;
            @fx.bcx.ins().store(@flags, @value, @base_addr, self.offset);
        } else if (base.tag === 1) {
            const @stack_slot = base.v0;
            @fx.bcx.ins().stack_store(@fx.pointer_type, @value, @stack_slot, self.offset);
        } else unreachable();
    }`],
];

function method(row:Row,a:Captures){
    const constructor=bind(row,`pub(crate) fn @method(@value:@ty)->Self{
        @Pointer{base:@PointerBase::@tag(@value),offset:Offset32::new(0)}
    }`,a);
    if(constructor){
        const type=constructor.ty[0];
        const tag=type==="Value"?a.Addr:type==="StackSlot"?a.Stack:type==="Align"?a.Dangling:null;
        need(tag&&tag[0]===constructor.tag[0],"address constructor payload");
        return {kind:"constructor",params:constructor,code:print(constructor,`    static @method(@value: @ty) {
        return new @Pointer({ base: @PointerBase.@tag(@value), offset: Offset32.new(0) });
    }`)};
    }
    for(const [kind,pattern,result] of ops){
        const p=bind(row,pattern,a);
        if(!p)continue;
        let code=print(p,result);
        if(p.overflow){
            const msg=stringToken(p.overflow[0]);
            need(msg!==undefined&&msg.split("{}").length===3&&!/[{}]/.test(msg.replaceAll("{}","")),"unsupported overflow format");
            code=code.replace("%panic%",()=>JSON.stringify(msg));
        }
        return {kind,params:p,code};
    }
    throw SyntaxError("unknown address operation "+row.slice(0,8).join(" "));
}

export function clifAddress(tokens:Row,get:()=>RecordIndex){
    if(!["Offset32","StackSlot","Align","MemFlagsData","stack_addr"].every(k=>tokens.includes(k)))return;
    const {a,d,emit,notes}=visitorSource(tokens,row=>({a:read(row,`
        #[derive(Copy,Clone,Debug)]
        pub(crate) struct @Pointer{base:@PointerBase,offset:Offset32,}
        #[derive(Copy,Clone,Debug)]
        pub(crate) enum @PointerBase{@Addr(Value),@Stack(StackSlot),@Dangling(Align),}
        impl @Pointer @@body
    `)}));
    const wanted=new Set(["cranelift_codegen::ir::immediates::Offset32","rustc_abi::Align","crate::prelude::*"]);
    for(const u of d.uses)
        need(!u.vis&&(u.glob||u.local===u.path.at(-1))&&wanted.delete(u.path.join("::")+(u.glob?"::*":"")),"address input");
    const ctx=get(),s=ctx.scope;
    need(!wanted.size&&s.primitive("i64")&&s.prelude("Some")&&!s.macro(["unreachable"])&&!s.macro(["panic"]),"address dependencies");
    const body=inside(a.body),methods:string[]=[],names=new Set<string>(),calls:string[]=[],wide=new Set<string>();
    const start=notes(0,"use"),doc=notes(0,"struct","Pointer");
    for(let i=0;i<body.length;){
        const open=body.indexOf("{",i);
        need(open>=0,"missing address method");
        const end=groupEnd(body,open),{kind,params,code}=method(body.slice(i,end),a);
        const name=memberName(params.method[0]);
        need(name!=="constructor"&&!names.has(name),"duplicate method");
        names.add(name);
        if(params.widen)calls.push(memberName(params.widen[0]));
        if(kind==="offset_i64")wide.add(name);
        methods.push(notes(4,"fn",params.method[0])+code);
        i=end;
    }
    need(methods.length>0&&calls.every(x=>wide.has(x)),"missing wide displacement method");
    const api=clifMemory(ctx);
    return emit`${start}import { Offset32, Align, Variant, single, Value, StackSlot, Type, MemFlagsData, FunctionCx, i64, panic, unreachable } from "${api}";

${doc}interface @Pointer${"Data"} { base: @PointerBase, offset: Offset32 }
export type @PointerBase = Variant<typeof @PointerBase>;
export const @PointerBase = {
    @Addr: single(0)<Value>,
    @Stack: single(1)<StackSlot>,
    @Dangling: single(2)<Align>,
};
export class @Pointer {
    private constructor(private readonly self: @Pointer${"Data"}) {}

${methods.join("\n\n")}
}
${notes(0)}`;
}
