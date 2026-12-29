import {ptr,PhantomData} from "../output/rustc_codegen_llvm/src/llvm/ffi/branded.imports";
import {wrap_llcx,wrap_llmod,Module,Value} from "../output/rustc_codegen_llvm/src/llvm/ffi/branded";
import * as ffi from "../output/rustc_codegen_llvm/src/coverageinfo/ffi";
import * as cov from "../output/rustc_codegen_llvm/src/coverageinfo/llvm_cov";
import {llvm} from "../output/rustc_codegen_llvm/src/coverageinfo/llvm_cov.llvm";
import {LLVMRustStringWriteImpl as write,RustString} from "../output/rustc_llvm/src/lib";
import {Operand,verify} from "./ffi-brands-aot";

const raw=new ptr.Handle("Module",{});
const rawValue=new Operand();
const result=new Operand();
const hash=0xfedcba9876543210n;
const encoder=new TextEncoder();
const decoder=new TextDecoder();
function send(s:RustString,name:string){
    const b=TextEncoder.prototype.encode.call(encoder,name);
    write(s,b,b.length);
}

// A recording foreign caller. Test the Rust ABI wrappers, without claiming
// that the LLVM C++ library or its coverage file format was translated.
export class Calls extends llvm{
    variable="__llvm_coverage_mapping";
    LLVMRustCoverageWriteCovmapVarNameToString(s:RustString){
        send(s,this.variable);
    }
    LLVMRustCoverageWriteCovmapSectionNameToString<L>(m:Module<L>,s:RustString){
        if(m.llmod_raw!==raw)throw Error("covmap module");
        send(s,"__llvm_covmap");
    }
    LLVMRustCoverageWriteCovfunSectionNameToString<L>(m:Module<L>,s:RustString){
        if(m.llmod_raw!==raw)throw Error("covfun module");
        send(s,"__llvm_");
        send(s,"covfun");
    }
    LLVMRustCoverageCreatePGOFuncNameVar<L>(f:Value<L>,data:Uint8Array,len:number):Value<L>{
        if(f.llval_raw!==rawValue||len!==8||Number(data.length)!==len||TextDecoder.prototype.decode.call(decoder,data)!=="名🦀x")throw Error("mangled name");
        return {llval_raw:result,_invariant_ll:PhantomData};
    }
    LLVMRustCoverageWriteFilenamesToBuffer(names:readonly Uint8Array[],count:number,lens:readonly number[],n:number,s:RustString){
        if(count!==names.length||n!==lens.length||n!==count)throw Error("file count");
        for(let i=0;i<count;i++){
            if(names[i].length!==lens[i])throw Error("filename length");
            write(s,names[i],lens[i]);
        }
    }
    LLVMRustCoverageWriteFunctionMappingsToBuffer(ids:readonly number[],n:number,
        exprs:readonly ffi.CounterExpression[],e:number,code:readonly ffi.CodeRegion[],c:number,
        exp:readonly ffi.ExpansionRegion[],x:number,branches:readonly ffi.BranchRegion[],b:number,s:RustString){
        if(n!==ids.length||e!==exprs.length||c!==code.length||x!==exp.length||b!==branches.length)throw Error("table lengths");
        if(ids[0]!==2||exprs[0].kind!==ffi.ExprKind.Add||code[0].counter.id!==3||
            exp[0].expanded_file_id!==1||branches[0].true_counter.id!==3)throw Error("table contents");
        write(s,new Uint8Array([n,e,c,x,b,255]),6);
    }
    LLVMRustCoverageHashBytes(bytes:Uint8Array,n:number){
        if(n!==bytes.length||n!==6||bytes[5]!==255)throw Error("hash arguments");
        return hash;
    }
    LLVMRustCoverageMappingVersion(){return 6;}
}

export function run(){
    const calls=new Calls(),cx=wrap_llcx<"region">(new ptr.Handle("Context",{})),m=wrap_llmod(cx,raw);
    const f:Value<"region">={llval_raw:rawValue,_invariant_ll:PhantomData};
    if(cov.create_pgo_func_name_var(calls,f,"名🦀x").llval_raw!==result)throw Error("name pointer");
    const names=[cov.covmap_var_name(calls),cov.covmap_section_name(calls,m),cov.covfun_section_name(calls,m)];
    const regions=cov.Regions.default();
    if(!regions.has_no_regions())throw Error("nonempty default");
    const cov_span={file_id:0,start_line:1,start_col:2,end_line:3,end_col:4};
    const counter={kind:ffi.CounterKind.CounterValueReference,id:3};
    regions.code_regions.push({cov_span,counter});
    regions.expansion_regions.push({cov_span,expanded_file_id:1});
    regions.branch_regions.push({cov_span,true_counter:counter,false_counter:ffi.Counter.ZERO});
    if(regions.has_no_regions())throw Error("missing regions");
    const exprs=[{kind:ffi.ExprKind.Add,lhs:counter,rhs:ffi.Counter.ZERO}];
    const data=cov.write_function_mappings_to_buffer(calls,[2,1],exprs,regions);
    const files=cov.write_filenames_to_buffer(calls,["名\0",{as_ref(){return "🦀.rs";}}]);
    if(cov.write_filenames_to_buffer(calls,[]).length!==0)throw Error("empty table");
    const strings:string[]=[];for(const n of names)strings.push(TextDecoder.prototype.decode.call(decoder,n.as_ptr()));const text=strings.join(",");
    return [text,TextDecoder.prototype.decode.call(decoder,files),data.join(","),cov.hash_bytes(calls,data).toString(16),cov.mapping_version(calls),verify()].join("/");
}
if(import.meta.main)console.log(run());
