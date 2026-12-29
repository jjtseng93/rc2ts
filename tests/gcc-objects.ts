import {CodegenCx,type NamedGlobal} from "../output/rustc_codegen_gcc/src/declare";
import {FnAttribute,FunctionType,GlobalKind,TlsModel,type Function,type Type,type Parameter,type VarAttribute,type LValue,type RValue} from "../output/rustc_codegen_gcc/src/declare.api";
import {Arch} from "../output/rustc_target/src/spec/index";

class Table<K,V>{
    private readonly data=new Map<K,V>();
    borrow(){return this;}
    borrow_mut(){return this;}
    contains_key(k:K){return this.data.has(k);}
    get(k:K){return this.data.get(k);}
    index(k:K){
        const value=this.get(k);
        if(value===undefined)throw Error("missing key");
        return value;
    }
    insert(k:K,v:V){this.data.set(k,v);}
    entry(k:K){return {or_insert_with:(create:()=>V)=>{
        if(!this.data.has(k))this.insert(k,create());
        return this.index(k);
    }};}
}
type Ty=Type<void>;
type V=RValue<void>;
type Fn=Function<void>;
type Arg=Parameter<void>;

class Kind{
    constructor(readonly id:string){}
    make_pointer():Kind{return new Kind(this.id+"*");}
    eq(other:Ty):boolean{return this.id===typeName(other);}
}
function typeName(t:Ty):string{
    if(!(t instanceof Kind))throw Error("type");
    return t.id;
}
class Value {
    constructor(readonly name:string,readonly ty:Ty){}
    get_type(){return this.ty;}
    to_rvalue(){return this;}
}
function text(v:V){
    if(!(v instanceof Value))throw Error("unknown instruction");
    return v.name;
}
class Global {
    readonly attrs:VarAttribute[]=[];
    model=TlsModel.None;
    constructor(readonly name:string,readonly ty:Ty,readonly linkage:GlobalKind){}
    get_address(){return new Value("&"+this.name,this.ty.make_pointer());}
    set_tls_model(k:TlsModel){this.model=k;}
    add_attribute(v:VarAttribute){this.attrs.push(v);}
}
class Body {
    constructor(readonly name:string,readonly lines:string[]){}
    add_eval(loc:null,v:V){this.lines.push("eval "+text(v));}
    end_with_return(loc:null,v:V){this.lines.push("ret "+text(v));}
    end_with_void_return(){this.lines.push("ret void");}
}
export class Func {
    readonly attrs:FnAttribute<void>[]=[];
    locals:Global[]=[];
    result?:LValue<void>;
    indirect=false;
    constructor(readonly name:string,readonly ret:Ty,readonly kind:FunctionType,readonly args:Arg[],readonly variadic:boolean,readonly lines:string[]){}
    add_attribute(v:FnAttribute<void>){this.attrs.push(v);}
    new_block(name:string){this.lines.push(this.name+" "+name);return new Body(name,this.lines);}
    new_local(loc:null,t:Ty,name:string){
        const local=new Global(name,t,GlobalKind.Internal);
        this.locals.push(local);return local;
    }
    set_indirect_return(){this.indirect=true;}
    set_named_return_value(result:LValue<void>){this.result=result;}
}
class Native {
    readonly vars:Global[]=[];
    readonly fns:Func[]=[];
    readonly lines:string[]=[];
    new_global(loc:null,k:GlobalKind,t:Ty,name:string){
        const g=new Global(name,t,k);
        this.vars.push(g);return g;
    }
    new_type(t:"u8"){return new Kind(t);}
    new_parameter(loc:null,t:Ty,name:string){return new Value(name+":"+typeName(t),t);}
    new_function(loc:null,k:FunctionType,ret:Ty,args:Arg[],name:string,variadic:boolean){
        const f=new Func(name,ret,k,args,variadic,this.lines);
        this.fns.push(f);return f;
    }
    new_call(loc:null,f:Fn,args:V[]){
        if(!(f instanceof Func))throw Error("unknown function");
        return new Value(f.name+"("+args.map(text).join(",")+")",f.ret);
    }
}
class Globals{
    private readonly stored=new Map<string,NamedGlobal<void>>();
    borrow(){return this;}
    borrow_mut(){return this;}
    insert(name:string,value:NamedGlobal<void>){this.stored.set(name,value);}
    get(name:string){return this.stored.get(name);}
}
class Functions{
    private readonly functions=new Map<string,Fn>();
    borrow(){return this;}
    borrow_mut(){return this;}
    contains_key(name:string){return this.functions.has(name);}
    index(name:string){
        const fn=this.functions.get(name);
        if(!(fn instanceof Func))throw Error("expected a function");
        return fn;
    }
    insert(name:string,v:Fn){this.functions.set(name,v);}
}
class StackParams{
    private readonly stored=new Map<Fn,ReadonlySet<number>>();
    borrow(){return this;}
    borrow_mut(){return this;}
    insert(fn:Fn,indices:ReadonlySet<number>){this.stored.set(fn,indices);}
    get(fn:Fn){return this.stored.get(fn);}
}
class Linkage {
    private current=FunctionType.Internal;
    get(){return this.current;}
    set(k:FunctionType){this.current=k;}
}
class Session {
    readonly sess={target:{is_like_darwin:false,is_like_windows:false,arch:Arch.X86_64 as Arch}};
    symbol_name(instance:string){return {name:instance};}
    dcx(){return this;}
    fatal(msg:string):never{throw Error(msg);}
}
export abstract class DeclarationInputs<I> extends CodegenCx<void,I>{
    readonly context=new Native();
    readonly linkage=new Linkage();
    readonly tls_model=TlsModel.LocalExec;
    readonly functions=new Functions();
    readonly globals=new Globals();
    readonly functions_with_indirect_return=new Table<Fn,LValue<void>>();
    readonly on_stack_function_params=new StackParams();
    private counter=0;
    generate_local_symbol_name(prefix:string){return prefix+this.counter++;}
    type_void(){return new Kind("void");}
    type_i32(){return new Kind("i32");}
}
export class Unit extends DeclarationInputs<string>{
    readonly tcx=new Session();
}
export class Abi {
    constructor(readonly has_indirect_return:boolean){}
    gcc_type(cx:{type_i32():Ty}){
        const on_stack_param_indices=new Set<number>(); on_stack_param_indices.add(0);
        return {return_type:cx.type_i32(),arguments_type:[cx.type_i32()],is_c_variadic:false,
            fn_attributes:[FnAttribute.Weak],has_indirect_return:this.has_indirect_return,on_stack_param_indices};
    }
    gcc_cconv():FnAttribute<void>{return {tag:"X86Stdcall"};}
}
export class Section{as_str(){return "區段🦀";}}
export function runDeclarations<I>(cx:DeclarationInputs<I>,instance:I){
    const t=cx.type_i32(),v=cx.type_void();
    const name=cx.symbol_name(instance);
    cx.declare_global(name,t,GlobalKind.Exported,true,new Section());
    const address=cx.get_declared_value(name);
    if(!address||cx.define_global(name,t,GlobalKind.Exported,false,null)!==null)throw Error("definition");
    cx.declare_global_with_linkage("external",t,GlobalKind.Imported);
    cx.declare_private_global("private",t);
    cx.declare_unnamed_global(t);
    cx.declare_entry_fn("main",v,null);
    const f=cx.declare_fn("rust_fn",new Abi(true));
    cx.declare_fn("rust_fn",new Abi(true));
    if(cx.functions_with_indirect_return.index(f)!==cx.context.fns[1].result||cx.context.fns[1].locals.length!==1)throw Error("new local");
    cx.declare_func("rust_eh_personality",v,[t,v.make_pointer()],false);
    cx.declare_func("__rust_eh_personality",t,[],true);
    return text(address)+"/"+cx.context.fns.map(fn=>fn.name).join("/")+"/"+cx.context.lines.join("/");
}
