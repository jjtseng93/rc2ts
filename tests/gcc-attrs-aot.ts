import {get_fn} from "../output/rustc_codegen_gcc/src/callee";
import {from_fn_attrs} from "../output/rustc_codegen_gcc/src/attributes";
import {InlineAttr,CodegenFnAttrFlags,TerminatorKind,InstructionSetAttr,type CodegenCx,type TyCtxt,type Instance,type DefId} from "../output/rustc_codegen_gcc/src/attributes.api";
import {type Function} from "../output/rustc_codegen_gcc/src/declare.api";
import {Arch} from "../output/rustc_target/src/spec/index";
import {Linkage} from "../output/rustc_attr_ir/src/data_structures.Linkage.enum";
import {CanonAbi,InterruptKind} from "../output/rustc_abi/src/canon_abi";
import {Abi,DeclarationInputs,Func,runDeclarations} from "./gcc-objects";

class TargetFeature{constructor(readonly name:Name,readonly kind=0){}}
class Name{
    constructor(readonly value:string){}
    as_str(){return this.value;}
}
export class Metadata{
    inline:InlineAttr=InlineAttr.None;
    linkage:Linkage|null=null;
    instruction_set:InstructionSetAttr|null=null;
    bits=0;
    target_features:{name:Name}[]=[];
    get flags(){return this;}
    contains(flag:number){return (flag&this.bits)!==0;}
    add(s:string){this.target_features.push(new TargetFeature(new Name(s)));}
}
class Args{
    infer=false;escaping=false;generic=false;calls=0;
    has_infer(){return this.infer;}
    has_escaping_bound_vars(){return this.escaping;}
    non_erasable_generics(){return this;}
    next(){this.calls++;return this.generic?this:null;}
}
export class Item implements Instance<number>{
    readonly args=new Args();
    local=true;required=false;upstream:number|null=null;
    constructor(readonly id:number,readonly name:string){}
    get def(){return this;}
    def_id(){return this;}
    as_local(){return this.local?this.id:null;}
    is_local(){return this.local;}
    requires_inline(){return this.required;}
    upstream_monomorphization(){return this.upstream;}
}
class Operand{
    constructor(readonly id:Item|null){}
    const_fn_def():[Item,Args]|null{return this.id===null?null:[this.id,this.id.args];}
}
class Call {
    readonly tag=TerminatorKind.Call;
    constructor(private readonly input:Operand){}
    get func(){return this.input;}
}
class End {readonly tag=TerminatorKind.Return;}
class Blocks{
    readonly entries:ReturnType<typeof block>[]=[];
    iter(){return this.entries;}
}
function block(i:Item|null|undefined){
    const kind=i===undefined?new End():new Call(new Operand(i));
    return {terminator:{kind}};
}
class SymbolName{constructor(readonly name:string){}}
class TCX implements TyCtxt<number>{
    readonly target={is_like_darwin:false,is_like_windows:false,arch:Arch.X86_64 as Arch};
    readonly backend_target_features:string[]=[];
    readonly attrs=new Metadata();
    readonly other=new Metadata();
    readonly basic_blocks=new Blocks();
    readonly symbols:string[]=[];
    mir=true;exported=false;reachable=true;codegen=true;sharing=true;
    get sess(){return this;}
    get opts(){return this;}
    share_generics(){return this.sharing;}
    caller(id:Item|null|undefined){this.basic_blocks.entries.push(block(id));}
    codegen_fn_attrs(){return this.other;}
    codegen_instance_attrs(){return this.attrs;}
    optimized_mir(){return this;}
    is_mir_available(){return this.mir;}
    local_crate_exports_generics(){return this.exported;}
    is_codegened_item(){return this.codegen;}
    is_unreachable_local_definition(){return !this.reachable;}
    is_reachable_non_generic(){return this.reachable;}
    symbol_name(instance:Instance<number>){
        if(!(instance instanceof Item))throw Error("item");
        this.symbols.push(instance.name);return new SymbolName(instance.name);
    }
    dcx(){return this;}
    fatal(msg:string):never{throw Error(msg);}
}
class Cache{
    readonly instances=new Map<number,Func>();
    borrow(){return this;}
    borrow_mut(){return this;}
    get(i:Instance<number>){
        if(!(i instanceof Item))throw Error("instance");
        return this.instances.get(i.id);
    }
    insert(i:Instance<number>,fn:Function<void>){
        if(!(i instanceof Item)||!(fn instanceof Func))throw Error("cache");
        this.instances.set(i.id,fn);
    }
}
class Convention extends Abi{
    constructor(readonly conv:CanonAbi){super(false);}
}
export class Builder extends DeclarationInputs<Instance<number>> implements CodegenCx<void,number>{
    readonly tcx=new TCX();
    readonly abi:Convention;
    constructor(conv:CanonAbi){super();this.abi=new Convention(conv);}
    readonly function_instances=new Cache();
    queries=0;
    sess(){return this.tcx;}
    fn_abi_of_instance(i:Instance<number>,extra:readonly never[]){
        if(extra.length!==0)throw Error("variadic parameters");
        this.queries++;return this.abi;
    }
}

export function run(){
    const b=new Builder(CanonAbi.Interrupt(InterruptKind.X86)),t=b.tcx,md=t.attrs,instance=new Item(0,"資料🦀");
    t.caller(undefined);t.caller(null);t.caller(instance);
    md.inline=InlineAttr.Always;
    md.bits=CodegenFnAttrFlags.COLD|CodegenFnAttrFlags.FFI_PURE|CodegenFnAttrFlags.FFI_CONST;
    md.add("sse4.2");md.add("cmpxchg16b");md.add("x87");
    md.instruction_set=InstructionSetAttr.ArmA32;
    t.backend_target_features.push("+x","soft-float","-avx");
    b.declare_private_global("x",b.type_i32());
    instance.args.generic=true;
    const fn=get_fn(b,instance);
    if(fn!==get_fn(b,instance)||b.queries!==1)throw Error("cache hit");
    t.target.arch=Arch.AArch64;md.add("neon");md.add("rcpc");
    md.linkage=Linkage.WeakAny;
    from_fn_attrs(b,fn,instance,null);
    const declarations=runDeclarations(new Builder(CanonAbi.C),new Item(1,"\x01資料🦀"));
    const c=new Builder(CanonAbi.C);get_fn(c,new Item(1,"x"));return declarations+"/"+JSON.stringify(b.context.fns[0].attrs);
}
if(import.meta.main)console.log(run());
