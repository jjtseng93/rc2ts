import {write_ref_like,write_slice_like,write_struct_like} from "../output/rustc_pattern_analysis/src/rustc/print";
import {RtnModeHelper,RtnMode,Ref,Tuple,sym} from "../output/rustc_pattern_analysis/src/rustc/print.api";
import {type fmt,Ok,Err} from "../src/compat";
import {Mutability} from "../output/rustc_ast_ir/src/lib";
class Out{
    text="";
    calls=0;
    fail=0;
    write_str(piece:string):fmt.Result{
        if(++this.calls===this.fail)return Err(Error("stop"));
        this.text+=piece;
        return Ok(undefined);
    }
    expect(res:fmt.Result,expected:string){
        if(res.ok===!!this.fail||this.text!==expected)throw Error(this.text+" != "+expected);
        this.text="";this.calls=this.fail=0;
    }
}
const f=new Out();
class Field{constructor(readonly name:string){}}
class Variant{
    constructor(readonly name:string,readonly ctor:object|null,readonly fields:Field[]){}
}
const rec=new Variant("S",null,[new Field("α"),new Field("本")]);
const tuple=new Variant("V",{},[new Field("0")]);
const unit=new Variant("U",{},[]);
let union=false,id=0,record=true;
const adt={
    did(){return id;},
    variant(idx:number){return idx===0?tuple:idx===1?rec:unit;},
    non_enum_variant(){return rec;},
    is_union(){return union;},
};
let isRef=true;
const ty={ty_adt_def(){return record?adt:null;},kind(){return isRef?{tag:Ref,mutbl:Mutability.Mut} as const:{tag:Tuple} as const;},to_string(){return "T";}};
const ref=ty;
let fail=false;
const tcx={
    is_diagnostic_item(name:string,id:number){return name===sym.Option?id===1:name===sym.Result&&id===2;},
    def_path_str(id:number){
        const prev=RtnModeHelper.with(RtnMode.ForSignature);
        RtnModeHelper.drop(prev);
        if(prev[0]!== (id===3?RtnMode.ForSuggestion:RtnMode.ForDiagnostic))throw Error("mode");
        if(fail)throw Error("abort");
        return "pkg::S";
    }
};
const none={NotEnum:null},field={field:0,pattern:"🦀",is_wildcard:false},wild={field:1,pattern:"_",is_wildcard:true};
const info={Enum:{adt_def:adt,variant_index:0}};
f.expect(write_struct_like(f,tcx,ty,none,[field,wild]),"pkg::S { α: 🦀, .. }");
union=true;
f.expect(write_struct_like(f,tcx,ty,none,[field,wild]),"pkg::S { α: 🦀 }");
f.expect(write_struct_like(f,tcx,ty,none,[wild]),"pkg::S { .. }");
for(id=1;id<=2;id++)f.expect(write_struct_like(f,tcx,ref,info,[field]),"V(🦀)");
info.Enum.variant_index=2;
f.expect(write_struct_like(f,tcx,ref,info,[]),"pkg::S::U");
fail=true;
try{write_struct_like(f,tcx,ref,info,[]);throw Error("no error")}catch(e){if(String(e)!=="Error: abort")throw e}
const prev=RtnModeHelper.with(RtnMode.ForSignature);
if(prev[0]!==RtnMode.ForDiagnostic)throw Error("guard leaked");
RtnModeHelper.drop(prev);
record=isRef=false;
f.expect(write_struct_like(f,tcx,ty,none,[field]),"(🦀,)");
f.expect(write_struct_like(f,tcx,ty,none,[]),"()");
f.expect(write_slice_like(f,["α","β"],true,["本"]),"[α, β, .., 本]");
isRef=true;
f.expect(write_ref_like(f,ref,"α"),"&mut α");
f.fail=2;
f.expect(write_ref_like(f,ref,"α"),"&");
isRef=false;
try{write_ref_like(f,ty,"");throw Error("no error")}catch(e){if(!String(e).includes("T is a bad ref"))throw e}
console.log("ok");
