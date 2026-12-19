import {FormatTrait} from "../output/rustc_ast/src/format.partial";
import type {SBuilder} from "../output/rustc_codegen_llvm/src/builder.partial";
import {OperandRef} from "./codegen-value";
import {Immediate,emitValue,IntPredicate,RealPredicate} from "./llvm-scalar";
import {Arguments,Options} from "./fmt-arguments";
import {floatRuntime} from "./fmt-float";
import {digits,padding,strPrefix} from "./fmt-runtime";

const slice="%slice";

class Output{
  constructor(private readonly bx:SBuilder,private readonly fd:string){}
  private string(text:string){
    return text===""?"zeroinitializer":this.bx.cx.llmod.const_str(text);
  }
  private put(value:string){
    if(value!=="zeroinitializer")this.bx.call({result:"void",params:["i32",slice]},"@write_slice",[this.fd,value],null);
  }
  private select(cond:Immediate,yes:string,no:string){
    return emitValue(this.bx.llbuilder(),slice,"select "+cond.typed()+", %slice "+yes+", %slice "+no).text;
  }
  private size(value:string){
    return emitValue(this.bx.llbuilder(),"i64","extractvalue %slice "+value+", 1");
  }
  private pad(fill:string,n:Immediate){
    const bx=this.bx;
    bx.cx.llmod.declarations.add(padding);
    bx.call({result:"void",params:["i32",slice,"i64"]},"@fmt.pad",[this.fd,fill,n.text],null);
  }
  private write(o:Options,numeric:boolean,prefix:string,body:string,scalarCount?:Immediate){
    if(!o.width){
      this.put(prefix);
      this.put(body);
      return;
    }
    const bx=this.bx,zero=numeric && o.zero_pad();
    const fill=this.string(zero?"0":o.fill());
    const size=scalarCount??bx.add(this.size(prefix),this.size(body));
    const width=new Immediate("i64",String(o.width));
    const delta=bx.sub(width,size),fits=bx.icmp(IntPredicate.IntULT,size,width);
    const extra=emitValue(bx.llbuilder(),"i64","select "+fits.typed()+", "+delta.typed()+", i64 0");
    const align=zero?1:o.align()===3?(numeric?1:0):o.align();
    const left=align===2?bx.lshr(extra,new Immediate("i64","1")):extra;
    if(zero)this.put(prefix);
    if(align!==0)this.pad(fill,left);
    if(!zero)this.put(prefix);
    this.put(body);
    if(align!==1)this.pad(fill,align===2?bx.sub(extra,left):extra);
  }
  private text(body:string,o:Options){
    if(!o.width && o.precision<0){
      this.put(body);
      return;
    }
    const bx=this.bx,result="{ %slice, i64 }";
    bx.cx.llmod.declarations.add(strPrefix);
    const pair=bx.call({result,params:[slice,"i64"]},"@fmt.str_prefix",[body,String(o.precision)],null);
    const value="extractvalue "+result+" "+pair;
    const prefix=emitValue(bx.llbuilder(),slice,value+", 0");
    const count=emitValue(bx.llbuilder(),"i64",value+", 1");
    this.write(o,false,"zeroinitializer",prefix.text,count);
  }
  private integer(v:OperandRef,trait:number,o:Options){
    const bx=this.bx;
    let n=v.immediate();
    const upper=trait===FormatTrait.UpperHex;
    const radix=trait===FormatTrait.Binary?2:trait===FormatTrait.Octal?8:upper || trait===FormatTrait.LowerHex?16:10;
    const base=o.alternate()?(radix===16?"0x":radix===8?"0o":radix===2?"0b":""):"";
    let prefix=this.string((o.plus()?"+":"")+base);
    if(radix===10 && v.layout.scalar.signed()){
      const neg=bx.icmp(IntPredicate.IntSLT,n,new Immediate(n.ty,"0"));
      // Plain LLVM sub wraps even for MIN. The digit loop reads the bits
      // as an unsigned magnitude of the same width.
      const abs=bx.neg(n);
      n=emitValue(bx.llbuilder(),n.ty,"select "+neg.typed()+", "+abs.typed()+", "+n.typed());
      prefix=this.select(neg,this.string("-"),prefix);
    }
    const fn=digits(n.ty,radix,upper);
    bx.cx.llmod.declarations.add(fn.ir);
    const text=bx.call({result:slice,params:["ptr",n.ty]},fn.name,[bx.cx.llmod.format_buffer(),n.text],null);
    this.write(o,true,prefix,text);
  }
  private floating(v:OperandRef,trait:number,o:Options){
    const bx=this.bx,b=bx.llbuilder();
    const n=v.immediate(),single=n.ty==="float";
    const val=single?emitValue(b,"double","fpext "+n.typed()+" to double"):n;
    // Read the sign bit directly so -0.0 keeps its minus sign.
    const bits=emitValue(b,"i64","bitcast "+val.typed()+" to i64");
    const neg=bx.icmp(IntPredicate.IntSLT,bits,new Immediate("i64","0"));
    const nan=bx.fcmp(RealPredicate.RealUNO,val,val);
    const sign=this.select(neg,this.string("-"),this.string(o.plus()?"+":""));
    const prefix=this.select(nan,"zeroinitializer",sign);
    const cap=Math.max(352,o.precision+320);
    const style=trait===FormatTrait.UpperExp?"3":trait===FormatTrait.LowerExp?"2":trait===FormatTrait.Debug?"1":"0";
    bx.cx.llmod.declarations.add(floatRuntime);
    const body=bx.call({result:slice,params:["ptr","i64","double","i1","i32","i32"]},"@fmt.float",
      [bx.cx.llmod.format_buffer(cap),String(cap),val.text,String(single),String(o.precision),style],null);
    this.write(o,true,prefix,body);
  }
  private argument(v:OperandRef,trait:number,o:Options,lo:number){
    const scalar=v.layout.scalar;
    const display=trait===FormatTrait.Display || trait===FormatTrait.Debug;
    if(scalar.integer() && (display || trait===FormatTrait.LowerHex || trait===FormatTrait.UpperHex ||
        trait===FormatTrait.Octal || trait===FormatTrait.Binary)){
      if(trait===FormatTrait.Debug && o.debug_hex())trait=o.debug_hex()===1?FormatTrait.LowerHex:FormatTrait.UpperHex;
      this.integer(v,trait,o);
      return;
    }
    if(scalar.floating() && (display || trait===FormatTrait.LowerExp || trait===FormatTrait.UpperExp)){
      this.floating(v,trait,o);
      return;
    }
    if(v.layout.is_bool() && display){
      const body=this.select(v.immediate(),this.string("true"),this.string("false"));
      this.text(body,o);
      return;
    }
    if(v.layout.ty==="&str" && trait===FormatTrait.Display){
      this.text(v.immediate().text,o);
      return;
    }
    throw SyntaxError("E0277: unsupported format for "+v.layout.ty+" at byte "+lo);
  }
  write_fmt(value:OperandRef){
    const template=value.val.template;
    if(!template)throw TypeError("expected format template");
    const args=new Arguments(template);
    for(;;){
      const code=args.next();
      if(code===0)return;
      if(code<0xc0){
        this.put(this.string(args.literal(code)));
      }else{
        const [arg,options]=args.placeholder(code);
        const field=value.val.fields.at(Number(arg.index));
        if(!(field instanceof OperandRef))throw RangeError("missing formatting argument");
        this.argument(field,arg.ty,options,arg.span?.lo??0);
      }
    }
  }
}

export function writeFormatted(bx:SBuilder,stderr:boolean,value:OperandRef){
  new Output(bx,stderr?"2":"1").write_fmt(value);
}
