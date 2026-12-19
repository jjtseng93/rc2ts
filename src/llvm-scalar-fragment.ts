import {item,parts,top} from "./fragment";
import {groupEnd} from "./rust";
import {select} from "./projection";

export function scalarBuilder(t:string[],generic:string[],full:string[],source:string[],out:string[]){
  function project(body:string[],name:string,ts:string,...ranges:string[]){
    const f=item(body,"fn",name);
    source.push([...f.head,"{",...select(f.body,...ranges),"}"].join(" "));
    out.push(ts);
  }
  project(generic,"store",`    store(val: Immediate, ptr: Immediate, align: number): Immediate {
        let store = llvm.LLVMBuildStore(this.llbuilder(), val, ptr);
        llvm.LLVMSetAlignment(store, align);
        return store;
    }`,"unsafe{let store=llvm::LLVMBuildStore(self.llbuilder(),val,ptr);llvm::LLVMSetAlignment(store,align.bytes() as c_uint);store}");
  project(generic,"load",`    load(ty: string, ptr: Immediate, align: number): Immediate {
        let load = llvm.LLVMBuildLoad2(this.llbuilder(), ty, ptr, UNNAMED);
        llvm.LLVMSetAlignment(load, align);
        return load;
    }`,"unsafe{let load=llvm::LLVMBuildLoad2(self.llbuilder(),ty,ptr,UNNAMED);llvm::LLVMSetAlignment(load,align.bytes() as c_uint);load}");

  const at=top(full,"math_builder_methods");
  if(full[at+1]!=="!" || full[at+2]!=="{")throw SyntaxError("math_builder_methods");
  select(t,"llvm::$llvm_capi(self.llbuilder(),$($arg,)* UNNAMED)");
  const definitions=parts(full.slice(at+3,groupEnd(full,at+2)-1));
  const ops:string[]=[],active:string[]=[];
  for(const def of definitions){
    if(def[0].startsWith("unchecked_") || def[0].startsWith("exact"))continue;
    const name=def[0],builder=def.at(-1)!;
    if(!/^\w+\(\w(,\w)?\)=>LLVMBuild\w+$/.test(def.join("")) || builder.slice(9).toLowerCase()!==name)
      throw SyntaxError("unknown LLVM math operation "+def.join(" "));
    active.push(...def,",");
    ops.push(`    ${name} = math("${builder}");`);
  }
  source.push([...full.slice(at,at+3),...active,"}"].join(" "));
  out.push(ops.join("\n"));

  project(full,"checked_binop",`    checked_binop(oop: OverflowOp, ty: Layout, lhs: Immediate, rhs: Immediate): [Immediate, Immediate] {
        let self = this;
        let signedness = ty.signedness();
        let width = ty.scalar.width;
        if (signedness === Signedness.Unsigned) {
            switch (oop) {
                case OverflowOp.Sub: {
                    let sub = self.sub(lhs, rhs);
                    let cmp = self.icmp(IntPredicate.IntULT, lhs, rhs);
                    return [sub, cmp];
                }
                case OverflowOp.Add: {
                    let add = self.add(lhs, rhs);
                    let cmp = self.icmp(IntPredicate.IntULT, add, lhs);
                    return [add, cmp];
                }
                case OverflowOp.Mul: break;
            }
        }
        let oop_str = oop === OverflowOp.Add ? "add" : oop === OverflowOp.Sub ? "sub" : "mul";
        let signedness_str = signedness === Signedness.Signed ? "s" : "u";
        let name = "llvm." + signedness_str + oop_str + ".with.overflow";
        let res = self.call_intrinsic(name, width, [lhs, rhs]);
        return [self.extract_value(res, 0), self.extract_value(res, 1)];
    }`,
    "let(size,signedness)=ty.int_size_and_signedness(self.tcx);let width=size.bits();if signedness.is_unsigned(){match oop{",
    "OverflowOp::Sub=>{let sub=self.sub(lhs,rhs);let cmp=self.icmp(IntPredicate::IntULT,lhs,rhs);return(sub,cmp);}OverflowOp::Add=>{let add=self.add(lhs,rhs);let cmp=self.icmp(IntPredicate::IntULT,add,lhs);return(add,cmp);}OverflowOp::Mul=>{}}}",
    'let oop_str=match oop{OverflowOp::Add=>"add",OverflowOp::Sub=>"sub",OverflowOp::Mul=>"mul",};',
    "let signedness_str=match signedness{Signedness::Signed=>'s',Signedness::Unsigned=>'u',};",
    'let name=format!("llvm.{signedness_str}{oop_str}.with.overflow");let res=self.call_intrinsic(name,&[self.type_ix(width)],&[lhs,rhs]);(self.extract_value(res,0),self.extract_value(res,1))');
  project(full,"from_immediate",`    from_immediate(val: Immediate): Immediate {
        if (val.ty === "i1") return this.zext(val, "i8");
        return val;
    }`,"if self.cx().val_ty(val)==self.cx().type_i1(){self.zext(val,self.cx().type_i8())}else{val}");
  project(full,"to_immediate_scalar",`    to_immediate_scalar(val: Immediate, scalar: Layout): Immediate {
        if (scalar.is_bool()) return this.trunc(val, "i1");
        return val;
    }`,"if scalar.is_bool(){return self.unchecked_utrunc(val,self.cx().type_i1());}val");
  project(full,"alloca_with_ty",`    alloca_with_ty(layout: Layout): Immediate {
        let bx = SBuilder.with_cx(this.cx);
        let scalable_vector_ty = layout.llvm_type();
        let alloca = llvm.LLVMBuildAlloca(bx.llbuilder(), scalable_vector_ty, UNNAMED);
        llvm.LLVMSetAlignment(alloca, layout.align);
        return alloca;
    }`,"let mut bx=Builder::with_cx(self.cx);","let scalable_vector_ty=layout.llvm_type(self.cx);unsafe{let alloca=llvm::LLVMBuildAlloca(bx.llbuilder(),scalable_vector_ty,UNNAMED);llvm::LLVMSetAlignment(alloca,layout.align.bytes() as c_uint);alloca}");
  for(const [name,op] of [["trunc","Trunc"],["zext","ZExt"]]){
    project(full,name,`    ${name}(val: Immediate, dest_ty: string): Immediate {
        return llvm.LLVMBuild${op}(this.llbuilder(), val, dest_ty, UNNAMED);
    }`,"unsafe{llvm::LLVMBuild"+op+"(self.llbuilder(),val,dest_ty,UNNAMED)}");
  }
  for(const [name,pred,op] of [["icmp","IntPredicate","ICmp"],["fcmp","RealPredicate","FCmp"]]){
    project(full,name,`    ${name}(op: ${pred}, lhs: Immediate, rhs: Immediate): Immediate {
        return llvm.LLVMBuild${op}(this.llbuilder(), op, lhs, rhs, UNNAMED);
    }`,"unsafe{llvm::LLVMBuild"+op+"(self.llbuilder(),op as c_uint,lhs,rhs,UNNAMED)}");
  }
  project(full,"extract_value",`    extract_value(agg_val: Immediate, idx: number): Immediate {
        return llvm.LLVMBuildExtractValue(this.llbuilder(), agg_val, idx, UNNAMED);
    }`,"unsafe{llvm::LLVMBuildExtractValue(self.llbuilder(),agg_val,idx as c_uint,UNNAMED)}");
}
