import {Hash64} from "../output/rustc_hashes/src/lib";
import {ALLOCATOR_METHODS} from "../output/rustc_ast/src/expand/allocator";
import {codegen} from "../output/rustc_codegen_gcc/src/allocator";
import {SymbolVisibility} from "../output/rustc_target/src/spec/index";
import type {Context, TyCtxt, FunctionType, FnAttribute, Type, ToRValue, Function as GccFn,RValue} from "../output/rustc_codegen_gcc/src/allocator.api";
import {mangle_internal_symbol} from "../output/rustc_symbol_mangling/src/v0.internal";

export class Crate implements TyCtxt {
    readonly target={pointer_width:64};
    readonly sess=this;
    visibility=SymbolVisibility.Protected;
    constructor(readonly hash:bigint){}
    default_visibility(){return this.visibility;}
    must_emit_unwind_tables(){return true;}
    lang_items(){return this;}
    sized_trait(){return this;}
    expect(message:string){return {krate:3};}
    stable_crate_id(id:number){if(id!==3)throw Error("unexpected crate");return this;}
    as_hash(){return Hash64.new(this.hash);}
}
class Kind implements Type{
    constructor(readonly name:string){}
    make_pointer(){return new Kind(this.name+"*");}
}
class Param implements ToRValue,RValue{
    constructor(readonly kind:Type){}
    get_type(){return this.kind;}
    to_rvalue(){return this;}
}
class Procedure implements GccFn {
    constructor(readonly trace:string[],readonly params:ToRValue[]){}
    add_attribute(attr:FnAttribute){
        if(attr.tag!=="Visibility")throw Error("unexpected attribute");
        this.trace.push("visibility "+attr.value);
    }
    new_block(name:string){this.trace.push(name);return this;}
    get_param(i:number){this.trace.push("arg "+i);return this.params[i];}
    add_eval(_loc:null,_value:RValue){this.trace.push("eval");}
    end_with_return(_loc:null,_value:RValue){this.trace.push("return");}
    end_with_void_return(_loc:null){this.trace.push("void");}
}
function spelling(t:Type){
    if(!(t instanceof Kind))throw Error("unknown type");
    return t.name;
}
export class Target implements Context{
    readonly trace:string[]=[];
    readonly context=this;
    new_type(t:string){this.trace.push("type "+t);return new Kind(t);}
    new_parameter(_loc:null,t:Type,name:string){
        this.trace.push(name+" "+spelling(t));
        return new Param(t);
    }
    new_function(_loc:null,k:FunctionType,t:Type,args:ToRValue[],name:string,variadic:boolean){
        this.trace.push("func "+k+" "+spelling(t)+" "+name+" "+args.length+" "+variadic);
        return new Procedure(this.trace,args);
    }
    new_call(_loc:null,_fn:GccFn,args:RValue[]){
        this.trace.push("call "+args.length);
        return new Param(new Kind("result"));
    }
}
export function run(){
    const ctx=new Crate(0xffffffffffffffffn),gcc=new Target();
    codegen(ctx,gcc,"測試",ALLOCATOR_METHODS);
    gcc.trace.push(mangle_internal_symbol(ctx,"A😺"));
    return gcc.trace.join("\n");
}
if(import.meta.main)console.log(run());
