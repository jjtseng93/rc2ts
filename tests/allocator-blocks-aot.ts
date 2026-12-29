import {Crate} from "./allocator-shims-aot";
import {ALLOCATOR_METHODS} from "../output/rustc_ast/src/expand/allocator";
import {codegen} from "../output/rustc_codegen_cranelift/src/allocator";
import {
    CallConv,Linkage,type Function as IrFunction,type Context,type Signature,type Module,
    type FunctionBuilder,type Factories,type Type,type TargetFrontendConfig,
} from "../output/rustc_codegen_cranelift/src/allocator.api";

class Result<T> {
    constructor(readonly value:T,readonly fail:boolean){}
    unwrap(){if(this.fail)throw Error("backend failure");return this.value;}
}

class Body implements IrFunction{
    get stencil(){return this;}
    signature:Signature={params:[],returns:[],call_conv:CallConv.Fast};
    readonly params:Type[]=[];
    readonly events:string[]=[];
    get dfg(){return this;}
    append_block_param(block:number,ty:Type){
        this.events.push("param "+block+" "+ty);
        this.params.push(ty);
        return this.params.length-1;
    }
}
export class Model implements Module,TargetFrontendConfig{
    readonly default_call_conv=CallConv.SystemV;
    readonly functions:Body[]=[];
    readonly symbols:string[]=[];
    readonly signatures=new Map<number,Signature>();
    readonly contextCalls:string[]=[];
    failAt=-1;
    pointer_type(){return 64;}
    target_config(){return this;}
    declare_function(name:string,k:Linkage,sig:Signature){
        this.symbols.push(k+" "+name);
        const id=this.signatures.size;
        this.signatures.set(id,sig);
        return new Result(id,id===this.failAt);
    }
    declare_func_in_func(id:number,func:IrFunction){
        if(func.stencil.signature!==this.signatures.get(id))throw Error("incompatible declaration");
        return id;
    }
    define_function(id:number,ctx:Context){
        const f=ctx.func;
        if(!(f instanceof Body)||f.signature!==this.signatures.get(id))throw Error("incompatible definition");
        this.functions.push(f);
        return new Result(undefined,this.failAt===-2);
    }
}
class Builder implements FunctionBuilder{
    constructor(readonly func:Body,readonly state:{results:number[]}){}
    create_block(){this.func.events.push("create");return 7;}
    switch_to_block(id:number){this.func.events.push("switch "+id);}
    ins(){return this;}
    call(id:number,args:readonly number[]){
        this.func.events.push("call "+id+" "+args.join(","));
        if(this.func.signature.returns.length)this.state.results.push(13);
        return 11;
    }
    inst_results(i:number){
        this.func.events.push("results "+i);
        return this.state.results;
    }
    return_(results:readonly number[]){
        if(this.state.results===results)throw Error("borrowed results");
        this.func.events.push("return "+results.join(","));
        return 12;
    }
    seal_all_blocks(){this.func.events.push("seal");}
    finalize(config:TargetFrontendConfig){this.func.events.push("finalize "+config.default_call_conv);}
}

class BuildContext{
    constructor(readonly m:Model){}
    new(){this.m.contextCalls.push("context");return {func:new Body()};}
}
class BuildParam{
    constructor(readonly m:Model){}
    new(value_type:Type){this.m.contextCalls.push("parameter");return {value_type};}
}
class BuildState{
    constructor(readonly m:Model){}
    new(){this.m.contextCalls.push("state");return {results:[] as number[]};}
}
class BuildFunction{
    constructor(readonly m:Model){}
    new(func:IrFunction,state:{results:number[]}){
        if(!(func instanceof Body))throw Error("missing function");
        this.m.contextCalls.push("builder");
        return new Builder(func,state);
    }
}
export function constructors(m:Model):Factories<{results:number[]}>{
    return {
        Context:new BuildContext(m),
        AbiParam:new BuildParam(m),
        FunctionBuilderContext:new BuildState(m),
        FunctionBuilder:new BuildFunction(m),
    };
}
export function run(){
    const m=new Model();
    codegen(new Crate(1n),m,ALLOCATOR_METHODS,constructors(m));
    return m.symbols.join("\n")+"\n"+m.functions[0].events.join("\n");
}
if(import.meta.main)console.log(run());
