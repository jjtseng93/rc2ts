import {ArgumentRef,ByteSymbol} from "./format-bytes";
import {FormatTrait} from "../output/rustc_ast/src/format.partial";
import {scalarType} from "./scalar";

// The temporary sysroot has a fixed set of formatting implementations.
// Use the same selection after inference and when emitting a format call.
export function formatter(ty:string,trait:number,lo:number){
  const scalar=scalarType(ty);
  const display=trait===FormatTrait.Display || trait===FormatTrait.Debug;
  const exp=trait===FormatTrait.LowerExp || trait===FormatTrait.UpperExp;
  if(scalar.integer() && (display || trait===FormatTrait.LowerHex || trait===FormatTrait.UpperHex ||
      trait===FormatTrait.Octal || trait===FormatTrait.Binary))return "Integer";
  if(scalar.floating() && (display || exp))return "Float";
  if(ty==="bool" && display)return "Bool";
  if(ty==="&str" && trait===FormatTrait.Display)return "Str";
  // Numeric enum reverse mappings occupy the leading integer keys.
  const name=Object.values(FormatTrait).at(trait);
  if((ty==="&str" && (trait===FormatTrait.Debug || trait===FormatTrait.Pointer)) || (scalar.integer() && exp))
    throw SyntaxError("unsupported format "+name+" for "+ty+" at byte "+lo);
  throw SyntaxError("E0277: the trait "+name+" is not implemented for "+ty+" at byte "+lo);
}

// The wire format is emitted in rustc_ast_lowering/src/format.rs. All byte
// lengths count UTF-8, even for multibyte fill characters and embedded NULs.
export class Options{
  constructor(readonly flags:number,readonly width:number,readonly precision:number){}
  fill(){return String.fromCodePoint(this.flags&0x1fffff);}
  plus(){return !!(this.flags&0x20_0000);}
  alternate(){return !!(this.flags&0x80_0000);}
  zero_pad(){return !!(this.flags&0x100_0000);}
  align(){return (this.flags>>>29)&3;}
  debug_hex(){return (this.flags>>>25)&3;}
}

export class Arguments{
  private at=0;
  private position=0;
  private readonly view:DataView;
  constructor(private readonly template:ByteSymbol){
    const bytes=template.bytes;
    this.view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  }
  private u16(){
    const v=this.view.getUint16(this.at,true);
    this.at+=2;
    return v;
  }
  next(){
    const code=this.view.getUint8(this.at++);
    if(code===0 && this.at!==this.view.byteLength)throw SyntaxError("trailing format bytes");
    return code;
  }
  literal(code:number){
    const len=code===0x80?this.u16():code;
    const start=this.at;
    this.at+=len;
    if(code>0x80 || this.at>this.view.byteLength)throw SyntaxError("invalid literal length");
    const raw=this.template.bytes;
    const bytes=new Uint8Array(raw.buffer,raw.byteOffset+start,len);
    return TextDecoder.prototype.decode.call(new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}),bytes);
  }
  placeholder(code:number):[ArgumentRef,Options]{
    if(code&0x30)throw SyntaxError("dynamic format width or precision is not supported");
    let flags=0x6000_0020;
    if(code&1){
      flags=this.view.getUint32(this.at,true);
      this.at+=4;
    }
    const width=code&2?this.u16():0;
    const precision=code&4?this.u16():flags&0x1000_0000?0:-1;
    if(code&8)this.position=this.u16();
    const arg=this.template.arguments_.at(this.position++);
    if(!(arg instanceof ArgumentRef) || arg.ty===-1)throw SyntaxError("invalid format argument");
    return [arg,new Options(flags,width,precision)];
  }
}
