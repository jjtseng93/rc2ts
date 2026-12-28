import {From_Display_for_DiagArgFromDisplay,From_T_for_DiagArgFromDisplay,impl, for_number, using_display, into_diag_arg_using_display} from "../output/rustc_error_messages/src/diagnostic_impls";
import {Edition} from "../output/rustc_span/src/edition";
import {ffi} from "../src/c-bytes";
import {SmallCStr} from "../output/rustc_data_structures/src/small_c_str";
function check(ok:boolean){if(!ok)throw Error("diagnostic argument");}
class Label {
    constructor(readonly value:string){}
    to_string(){return this.value;}
    display(){return this;}
    to_ident_string(){return "r#"+this.value;}
}
export function arguments_test(){
    const s=new Label("🦀");
    const a=From_Display_for_DiagArgFromDisplay(s);
    const b=From_T_for_DiagArgFromDisplay(s);
    check(a.full_string().data==="🦀");
    check(b.full_string().data==="🦀");
    check(a.inner===s&&b.inner===s);
    check(using_display(Edition.Edition2024).data==="2024");
    check(using_display(s).data==="🦀");
    check(into_diag_arg_using_display<Label>()(s).data==="🦀");
    check(for_number(-2147483648n).data===-2147483648);
    check(for_number(-2147483649n).data==="-2147483649");
    check(for_number(1n<<100n).data===(1n<<100n).toString());
    check(impl.IntoDiagArg_for_bool(false).data==="false");
    check(impl.IntoDiagArg_for_str("🥐").data==="🥐");
    check(impl.IntoDiagArg_for_Cow("🥐").data==="🥐");
    check(impl.IntoDiagArg_for_rustc_span_Symbol(s).data==="r#🦀");
    check(impl.IntoDiagArg_for_Path(s).data==="🦀");
    check(impl.IntoDiagArg_for_PathBuf(s).data==="🦀");
    check(impl.IntoDiagArg_for_Backtrace(s).data==="🦀");
    check(impl.IntoDiagArg_for_char("🦀").data==="'🦀'");
    const chars=impl.IntoDiagArg_for_Vec_char(["🤝","\n","'",'"',"\u200d"]);
    check(chars.tag==="StrListSepByAnd"&&Bun.deepEquals(chars.data,["'🤝'","'\\n'","'\\''","'\"'","'\\u{200d}'"]));
    const small=SmallCStr.from(ffi.literal("你🦀"));
    check(impl.IntoDiagArg_for_std_ffi_CString(ffi.CString.new("hello").unwrap()).data==="hello");
    check(impl.IntoDiagArg_for_rustc_data_structures_small_c_str_SmallCStr(small).data==="你🦀");
    const lossy=SmallCStr.from(ffi.CStr.checked(new Uint8Array([255,97,0])));
    check(impl.IntoDiagArg_for_rustc_data_structures_small_c_str_SmallCStr(lossy).data==="�a");
    let copies=0;
    const borrowed={clone(){
        copies++;
        return {into_diag_arg(path:{display():{to_string():string}}|null){return impl.IntoDiagArg_for_str(path?.display().to_string()??"short");},
            full_string(){return impl.IntoDiagArg_for_str("long");}};
    }};
    check(impl.IntoDiagArg_for_ref.full_string(borrowed).data==="long");
    check(impl.IntoDiagArg_for_ref.into_diag_arg(borrowed,null).data==="short"&&copies===2);
    return chars.data;
}
if(import.meta.main)console.log(JSON.stringify(arguments_test()));
