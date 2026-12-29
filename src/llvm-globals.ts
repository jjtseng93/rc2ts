import type {Module} from "./llvm";

// Textual storage for named byte-array globals. LLVM attributes can arrive
// after the initializer, so edits keep the original slot in Module.globals.
export class Global<L=unknown>{
  private readonly id:string;
  private section="";
  private constant=false;
  private linkage="";
  private unnamed="";
  private alignment="";
  private value:string|undefined;
  constructor(private readonly slots:string[],private readonly offset:number,name:string,readonly size:number){
    if(!name||name.includes("\0")||!Number.isSafeInteger(size)||size<0)throw RangeError("invalid global");
    this.id='@"'+encodeURIComponent(name).replaceAll("%","\\")+'"';
    this.update();
  }
  operand(){return this.id;}
  private update(){
    const start=this.id+" = "+(this.value===undefined?"external ":this.linkage)+this.unnamed;
    const body=(this.constant?"constant ":"global ")+"["+this.size+" x i8]";
    this.slots.splice(this.offset,1,start+body+(this.value??"")+this.section+this.alignment);
  }
  set_section(name:string){
    if(name.includes("\0"))throw RangeError("NUL in LLVM section");
    this.section=', section "'+encodeURIComponent(name).replaceAll("%","\\")+'"';
    this.update();
  }
  set_initializer(bytes:Uint8Array){
    if(bytes.length!==this.size)throw TypeError("invalid byte array initializer");
    this.value=' c"'+Buffer.prototype.toString.call(Buffer.from(bytes),"hex").replace(/../g,"\\$&")+'"';
    this.update();
  }
  set_constant(flag:boolean){this.constant=flag;this.update();}
  set_address(kind:number){
    if(kind!==0&&kind!==1&&kind!==2)throw RangeError("LLVM unnamed address");
    this.unnamed=kind===0?"":kind===1?"local_unnamed_addr ":"unnamed_addr ";this.update();
  }
  set_linkage(kind:number){
    if(kind!==3&&kind!==0)throw RangeError("unsupported LLVM linkage");
    this.linkage=kind===3?"linkonce_odr ":"";this.update();
  }
  set_alignment(n:number){
    if(!Number.isInteger(n)||n<=0||n>2**31||(n&(n-1))!==0)throw RangeError("invalid LLVM alignment");
    this.alignment=", align "+n;this.update();
  }
}

export namespace GlobalBindings{
  export function LLVMSetLinkage(v:Global,kind:number){v.set_linkage(kind);}
  export function LLVMSetUnnamedAddress(v:Global,kind:number){v.set_address(kind);}
  export function LLVMSetSection(v:Global,name:string){v.set_section(name);}
  export function LLVMSetInitializer(v:Global,bytes:Uint8Array){v.set_initializer(bytes);}
  export function LLVMSetAlignment(v:Global,n:number){v.set_alignment(n);}
  export function LLVMSetGlobalConstant(v:Global,flag:boolean){v.set_constant(flag);}
  export function LLVMGetNamedGlobal(module:Module,name:string){return module.get_named_global(name);}
  export function LLVMGlobalGetValueType(v:Global){return v.size;}
  export function LLVMTypeOf(bytes:Uint8Array){return bytes.length;}
}

export class ByteBuffer{
  private readonly chunks:Uint8Array[]=[];
  extend_from_slice(data:string|Uint8Array){const chunks=this.chunks;const bytes=Buffer.from(data);chunks.push(bytes);}
  as_slice(){return new Uint8Array(Buffer.concat(this.chunks));}
}
