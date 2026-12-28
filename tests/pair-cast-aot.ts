import {CastTy,mir_cast_kind} from "../output/rustc_middle/src/ty/cast";
import {ty} from "../output/rustc_middle/src/ty/cast.imports";
import type {Kind} from "../output/rustc_middle/src/ty/@cast";

class Input {
  constructor(readonly k:Kind<void>){}
  kind(){return this.k;}
}
const int=new Input({data:null,Adt:null,RawPtr:null,tag:ty.Int});
const fp=new Input({data:null,Adt:null,RawPtr:null,tag:ty.FnPtr});
const flt=new Input({data:null,Adt:null,RawPtr:null,tag:ty.Float});
const ptr=new Input({data:null,Adt:null,RawPtr:{v0:int,v1:1},tag:ty.RawPtr});
const adt=new Input({data:null,Adt:{v0:{is_enum(){return true;},is_payloadfree(){return true;}},v1:{}},RawPtr:null,tag:ty.Adt});
const infer=new Input({data:{tag:ty.InferTy.IntVar,data:3},Adt:null,RawPtr:null,tag:ty.Infer});
const test=(a:Input,b:Input)=>console.log(mir_cast_kind(a,b).tag);
test(int,int);test(fp,int);test(ptr,int);test(int,ptr);test(fp,ptr);test(ptr,ptr);test(flt,int);test(int,flt);test(flt,flt);test(infer,adt);
const projected=CastTy.from_ty(ptr);
if(projected&&typeof projected==="object")console.log(projected.v0.ty===int,projected.v0.mutbl);
