import {Global} from "./llvm-globals";
import {FunctionDeclaration} from "./llvm-declarations";
import {scalarLLVM,overflow,Immediate,Layout} from "./llvm-scalar";
export * from "./llvm-scalar";
// Textual implementation of the LLVM builder API used by the translated backend.
// Values are LLVM operands. Signatures supply their types at call sites.
export type {Option} from "./compat";
export type ll=unknown;
export type Value<L=ll>=string;
export type FunctionSignature<L=ll>={result:string,params:string[]};
export type Funclet<L=ll>={bundle():string};
export const SmallVec={new():string[]{return [];}};
export class SmallCStr{
  constructor(readonly value:string){}
  static new(name:string){if(name.includes("\0"))throw SyntaxError("NUL in block name");return new SmallCStr(name);}
  as_ptr(){return this.value;}
}
export class BasicBlock{
  readonly body:string[]=[];
  terminated=false;
  constructor(readonly parent:Value,readonly name:string){}
  emit(text:string,end=false){
    if(this.terminated)throw Error("instruction after terminator");
    this.body.push("  "+text);
    this.terminated=end;
  }
}
export class Module{
  readonly blocks:BasicBlock[]=[];
  readonly globals:string[]=[];
  readonly declarations=new Set<string>();
  readonly allocations:string[]=[];
  private named?:Map<string,Global>;
  get_named_global(name:string){return this.named?.get(name)??null;}
  define_global(name:string,size:number){
    const table=this.named??=new Map<string,Global>();
    if(table.has(name)||this.external?.has(name))return null;
    const global=new Global(this.globals,this.globals.length,name,size);
    table.set(name,global);
    return global;
  }
  private external?:Map<string,FunctionDeclaration>;
  get_declared_value(name:string){return this.external?.get(name)??null;}
  declare_fn(name:string,sig:FunctionSignature){
    if(this.named?.has(name))throw TypeError("LLVM name already used by global");
    const table=this.external??=new Map<string,FunctionDeclaration>();
    const prev=table.get(name);
    if(prev){
      if(!prev.matches(sig))throw TypeError("incompatible LLVM declaration");
      return prev;
    }
    const fn=new FunctionDeclaration(this.declarations,name,sig);
    table.set(name,fn);
    return fn;
  }
  prefix="";
  next=0;
  private formatCapacity=0;
  format_buffer(capacity=128){
    this.formatCapacity=Math.max(this.formatCapacity,capacity);
    return "%fmtbuf";
  }
  const_str(value:string){
    const bytes=Buffer.byteLength(value);
    const name="@str."+this.prefix+this.globals.length;
    // URI escaping leaves only LLVM-safe printable ASCII outside %HH.
    const text=encodeURIComponent(value).replaceAll("%","\\");
    this.globals.push(name+" = private unnamed_addr constant ["+bytes+' x i8] c"'+text+'", align 1');
    return "{ ptr "+name+", i64 "+bytes+" }";
  }
  render(fn:Value,sig:FunctionSignature={result:"void",params:[]},header=true){
    const lines=header?["%slice = type { ptr, i64 }"]:[];
    lines.push(this.globals.join("\n"));
    if(header)for(const decl of this.declarations)lines.push(decl);
    const args=sig.params.map((t,i)=>t+" %arg"+i);
    lines.push("define internal "+sig.result+" "+fn+"("+args.join(", ")+") {");
    for(const bb of this.blocks){
      if(bb.parent!==fn || !bb.terminated)throw Error("invalid LLVM block");
      lines.push(bb.name+":");
      if(bb===this.blocks[0]){
        if(this.formatCapacity)lines.push("  %fmtbuf = alloca ["+this.formatCapacity+" x i8], align 16");
        if(this.allocations.length)lines.push(this.allocations.join("\n"));
      }
      lines.push(bb.body.join("\n"));
    }
    lines.push("}");
    return lines.join("\n")+"\n";
  }
}
export class GenericCx<L=ll>{
  signatures=new Map<string,import("./scalar").Signature>();
  readonly llmod=new Module();
  readonly types={bool:"bool"};
  private readonly layouts=new Map<string,Layout>();
  layout_of(ty:string){
    let layout=this.layouts.get(ty);
    if(!layout){layout=new Layout(ty);this.layouts.set(ty,layout);}
    return layout;
  }
  immediate_backend_type(layout:Layout){return layout.immediate;}
  llcx(){return this.llmod;}
}
export class Cursor{
  block:BasicBlock|null=null;
  constructor(readonly module:Module){}
  as_ref(){return this;}
  current(){if(!this.block)throw Error("no insertion point");return this.block;}
}
export class Base{
  constructor(public llbuilder_raw:Cursor,readonly cx:GenericCx){}
  val_ty(v:Immediate){return v.ty;}
  int_width(ty:string){
    if(!ty.startsWith("i"))throw TypeError("expected integer");
    return Number(ty.slice(1));
  }
  const_int(ty:string,n:number){return new Immediate(ty,String(n));}
  const_uint(ty:string,n:number){return this.const_int(ty,n);}
  unchecked_utrunc(v:Immediate,ty:string){return scalarLLVM.LLVMBuildTrunc(this.llbuilder_raw,v,ty,"");}
  call_intrinsic(name:string,width:number,args:[Immediate,Immediate]){
    return overflow(this.llbuilder_raw,name,width,args[0],args[1]);
  }
  check_call(llty:FunctionSignature,llfn:Value,args:Value[]){
    if(!llfn.startsWith("@") || args.length!==llty.params.length)throw Error("invalid call");
    return args;
  }
}
export const llvm={
  ...scalarLLVM,
  LLVMCreateBuilderForModule(module:Module){return new Cursor(module);},
  LLVMAppendBasicBlockInContext(module:Module,llfn:Value,name:string){
    const bb=new BasicBlock(llfn,name);
    module.blocks.push(bb);
    return bb;
  },
  LLVMPositionBuilderAtEnd(b:Cursor,bb:BasicBlock){b.block=bb;},
  LLVMGetInsertBlock(b:Cursor){return b.current();},
  LLVMGetBasicBlockParent(bb:BasicBlock){return bb.parent;},
  LLVMBuildRetVoid(b:Cursor){b.current().emit("ret void",true);},
  LLVMBuildRet(b:Cursor,v:Value){b.current().emit("ret "+v,true);},
  LLVMBuildBr(b:Cursor,dest:BasicBlock){b.current().emit("br label %"+dest.name,true);},
  LLVMBuildCondBr(b:Cursor,cond:Value,then_llbb:BasicBlock,else_llbb:BasicBlock){
    b.current().emit("br i1 "+cond+", label %"+then_llbb.name+", label %"+else_llbb.name,true);
  },
  LLVMBuildUnreachable(b:Cursor){b.current().emit("unreachable",true);},
  LLVMBuildCallWithOperandBundles(b:Cursor,ty:FunctionSignature,fn:Value,args:Value[],count:number,bundles:string[],n:number,name:string){
    if(n || bundles.length || name || count!==args.length)throw Error("unsupported LLVM call");
    let operands="";
    for(let i=0;i<args.length;i++){
      if(i)operands+=", ";
      operands+=ty.params[i]+" "+args[i];
    }
    const result=ty.result==="void"?"":"%v"+b.module.next++;
    b.current().emit((result?result+" = ":"")+"call "+ty.result+" "+fn+"("+operands+")");
    return result;
  }
};
